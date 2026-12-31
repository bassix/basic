# shellcheck shell=bash
# Round counting of the formal PR reviews (R-10-17), shared by bin/ai-codex.sh (codex-bot) and bin/ai-claude-review.sh
# (claude-bot). The caller sets REVIEWER_LOGIN and REVIEWER_TOKEN_VAR and RUN_WORK_PR (directory for request bodies);
# requires common.sh. Counter comments and reviews are only read and written as the reviewer of the caller.
REVIEW_SAFETY_ROUNDS=${REVIEW_SAFETY_ROUNDS:-10}

reviewer_api() {
	GITEA_TOKEN_VAR=$REVIEWER_TOKEN_VAR gitea_api "$@"
}

reviewer_list() {
	GITEA_TOKEN_VAR=$REVIEWER_TOKEN_VAR gitea_list "$@"
}

json_file() {
	local file
	file=$(mktemp "$RUN_WORK_PR/body.XXXXXX")
	cat >"$file"
	printf '%s' "$file"
}

# Both reviewers must have a nonblank masked body before sending a verdict.
review_payload() {
	local file=$1 verdict=$2 sha=$3
	journal_redact "$file" "$file.red" || return 1
	jq -en --arg e "$verdict" --rawfile b "$file.red" --arg c "$sha" '
		$b | sub("\n+$"; "") | select(test("\\S")) | {event: $e, body: ., commit_id: $c}
	' >"$file.json" && [ -s "$file.json" ] || return 1
	printf '%s' "$file.json"
}

# review_round <issue> <pr> <sha> sets ROUND (number of this round) and PREV_BLOCKERS (finding IDs of the blockers of the
# last two posted rounds, one JSON array per line or null for a round without IDs). Only completed rounds are
# counted: counter comments by the reviewer (PR, SHA) for which a formal review by the reviewer exists
# (matched per PR against the reviews). A counter comment without a review belongs to an aborted run; for
# the same PR and SHA it is reused, on a different head it does not count. From REVIEW_SAFETY_ROUNDS
# completed rounds on, no further one runs (safety net, H3). Merged PRs have concluded and are excluded.
review_round() {
	local issue=$1 pr=$2 sha=$3 comments marks prs reviewed p metadata list completed pending body
	comments=$(reviewer_list "$(gitea_repo_path)/issues/$issue/comments") || die "Comments of #$issue not readable"
	marks=$(printf '%s' "$comments" | jq -c --arg u "$REVIEWER_LOGIN" '
		[.[] | select(.user.login == $u) | .body
			| capture("^Review round (?<n>[0-9]+)(/3)? · PR #(?<p>[0-9]+) · (?<s>[0-9a-f]{40})")]') ||
		die "Round counter of #$issue not evaluable"
	prs=$(printf '%s' "$marks" | jq -r '[.[].p] + ["'"$pr"'"] | unique | .[]') || die "Round counter of #$issue not evaluable"
	reviewed='[]'
	for p in $prs; do
		case "$p" in *[!0-9]*) continue ;; esac
		metadata=$(reviewer_api GET "$(gitea_repo_path)/pulls/$p") || die "PR #$p not readable"
		if printf '%s' "$metadata" | jq -e '.merged == true' >/dev/null; then continue; fi
		list=$(reviewer_list "$(gitea_repo_path)/pulls/$p/reviews") || die "Reviews of PR #$p not readable"
		reviewed=$(printf '%s\n%s' "$reviewed" "$(printf '%s' "$list" | jq -c --arg u "$REVIEWER_LOGIN" --arg p "$p" '
			[.[] | select(.user.login == $u and (.state == "APPROVED" or .state == "REQUEST_CHANGES"))
				| {p: $p, s: .commit_id, at: (.submitted_at // ""), ids: ([(.body // "") | split("\n")[]
					| select(startswith("Blocker IDs: ")) | ltrimstr("Blocker IDs: ")
					| if . == "none" then [] else split(", ") end] | first)}]')" | jq -s -c 'add') ||
			die "Reviews of PR #$p not evaluable"
	done
	# completed: per (PR, SHA) at most as many rounds as posted reviews; pending: counter without a review at the current head
	completed=$(jq -n -r --argjson m "$marks" --argjson r "$reviewed" '
		[$m | group_by([.p, .s])[] | .[0] as $k | [length, ([$r[] | select(.p == $k.p and .s == $k.s)] | length)] | min]
		| add // 0') || die "Round counter of #$issue not evaluable"
	pending=$(jq -n -r --argjson m "$marks" --argjson r "$reviewed" --arg p "$pr" --arg s "$sha" '
		([$m[] | select(.p == $p and .s == $s)] | length) > ([$r[] | select(.p == $p and .s == $s)] | length)') ||
		die "Round counter of #$issue not evaluable"
	case "$completed" in '' | *[!0-9]*) die "Round counter of #$issue not evaluable" ;; esac
	# The last two posted reviews in chronological order across the issue's unmerged PRs
	PREV_BLOCKERS=$(jq -n -c --argjson r "$reviewed" '$r | sort_by(.at) | .[-2:] | map(.ids)') ||
		die "Reviews of #$issue not evaluable"
	if [ "$completed" -ge "$REVIEW_SAFETY_ROUNDS" ]; then
		escalate "$issue" "Safety net: $completed posted review rounds without conclusion; no further round"
		die_with 4 "Safety net: $completed review rounds for #$issue; no further round (H3, label type:decision)"
	fi
	ROUND=$((completed + 1))
	if [ "$pending" = true ]; then
		info "Round $ROUND for PR #$pr and $sha is repeated (aborted run, no new counter)"
		return 0
	fi
	body=$(jq -n --arg b "Review round $ROUND · PR #$pr · $sha" '{body: $b}' | json_file)
	reviewer_api POST "$(gitea_repo_path)/issues/$issue/comments" "$body" >/dev/null ||
		die "Round counter for #$issue not written"
}

# non_converged <current-ids> prints the finding IDs that appear as blockers in this and the two previous posted rounds
# (non-convergence, R-10-17). If the IDs of one of the two rounds are missing (old round before the finding ID, or fewer than
# two rounds), the repetition cannot be checked and the output is empty; the safety net still applies.
non_converged() {
	jq -n -r --argjson cur "$1" --argjson prev "$PREV_BLOCKERS" '
		if ($prev | length) < 2 or any($prev[]; . == null) then empty
		else [$cur[] | select(. as $id | all($prev[]; any(.[]; . == $id)))] | unique | join(", ") end'
}

# escalate <issue> <reason> sets type:decision and states the reason in the issue (H3, plan/00-way-of-working.md).
escalate() {
	local body
	add_decision_label "$1"
	body=$(jq -n --arg b "H3 · Review loop · $2" '{body: $b}' | json_file)
	reviewer_api POST "$(gitea_repo_path)/issues/$1/comments" "$body" >/dev/null || die "Reason for the escalation not written to #$1"
}

add_decision_label() {
	local issue=$1 id body
	id=$(reviewer_list "$(gitea_repo_path)/labels" | jq -r '.[] | select(.name == "type:decision") | .id' | head -n 1)
	[ -n "$id" ] || die "Label type:decision missing (bin/gitea-bootstrap.sh)"
	body=$(jq -n --argjson id "$id" '{labels: [$id]}' | json_file)
	reviewer_api POST "$(gitea_repo_path)/issues/$issue/labels" "$body" >/dev/null || die "Label type:decision not set"
}

# acquire_review_lock <issue> takes the lock of the work package (directory with PID). If a still running process holds
# it, the run aborts; the lock of a terminated process is taken over.
acquire_review_lock() {
	local holder
	mkdir -p "$WORK_BASE"
	if ! mkdir "$REVIEW_LOCK" 2>/dev/null; then
		holder=$(cat "$REVIEW_LOCK/pid" 2>/dev/null || true)
		case "$holder" in '' | *[!0-9]*) holder='' ;; esac
		if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
			die "A review is already running for #$1 (PID $holder); no second run in parallel"
		fi
		info "Took over the lock of #$1 from a terminated run"
		rm -rf "$REVIEW_LOCK"
		mkdir "$REVIEW_LOCK" 2>/dev/null || die "Lock for #$1 not obtainable"
	fi
	printf '%s\n' "$$" >"$REVIEW_LOCK/pid"
}
