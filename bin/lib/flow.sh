# shellcheck shell=bash
# Bot-only, environment-only API access for unattended flow automation (#715).
export GITEA_ENV_ONLY=1

flow_bot() {
	local model=${1:-codex} login
	[ -z "${GITEA_TOKEN_CLAUDE:-}" ] || export GITEA_TOKEN=$GITEA_TOKEN_CLAUDE
	case "$model" in
	codex) export GITEA_TOKEN_VAR=GITEA_TOKEN_CODEX; login=codex-bot ;;
	claude) export GITEA_TOKEN_VAR=GITEA_TOKEN; login=claude-bot ;;
	*) die "Unknown review model" ;;
	esac
	[ -n "$(printenv "$GITEA_TOKEN_VAR" 2>/dev/null)" ] || die "Bot token missing for $model"
	gitea_api GET /user | jq -e --arg u "$login" '.login == $u and .is_admin == false' >/dev/null ||
		die "Token must belong to non-admin $login (read:user required)"
}

flow_reviews() {
	gitea_list "$REPO/pulls/$PR/reviews" >"$WORK/current-reviews.json" || return 1
	flow_recover_receipts "$WORK/current-reviews.json" || return 1
	local agy=ignore
	if jq -e --arg s "$SHA" 'any(.[]; .user.login == "agy-bot" and .state == "APPROVED"
		and .commit_id == $s and .dismissed != true and .stale != true)' "$WORK/current-reviews.json" >/dev/null &&
		agy_eligible "$WORK" "$SHA" && ! flow_mcr "$WORK/files.json"; then
		agy=second
		if agy_paths_clear "$WORK/files.json"; then agy=alone; fi
	fi
	# A comment can invalidate an approval but cannot withdraw an objection.
	jq -c --arg agy "$agy" --arg s "$SHA" --arg humans "${AI_REVIEW_HUMAN_APPROVERS:-bassix}" '
		def current: .commit_id == $s and .dismissed != true and .stale != true;
		map(select(.state != "PENDING")) | group_by(.user.login)
		| map(sort_by(.id)
			| (map(select(current and (.state == "REQUEST_CHANGES" or .state == "APPROVED"))) | last) as $verdict
			| if $verdict.state == "REQUEST_CHANGES" then $verdict else last end)
		| map(select(current
			and (.state == "REQUEST_CHANGES" or (.state == "APPROVED" and
				(.user.login as $u | $u == "codex-bot" or $u == "claude-bot" or
					(if ($u | ascii_downcase) == "agy-bot" then $u == "agy-bot" and $agy == "alone"
					 else $agy != "second" and ($humans | split(",") | index($u)) end))))))' "$WORK/current-reviews.json"
}

# A crash after native publication but before saving the returned review ID must
# not lose genuine execution evidence or launch another review. Only the exact
# body/publisher/head/event of an already verified host receipt can recover it.
flow_recover_receipts() {
	local suffix pending id
	for suffix in technical approval; do
		pending="$(flow_state_dir)/receipts/$PR-$SHA-$suffix.pending.json"
		[ -f "$pending" ] || continue
		id=$(jq -r --slurpfile p "$pending" --arg s "$SHA" '[.[] | select(
			$p[0].head == $s and .commit_id == $s and .body == $p[0].body and
			.user.login == $p[0].publisher and .state == $p[0].event and
			(.dismissed != true) and (.stale != true))] | sort_by(.id) | last | .id // empty' "$1") || return 1
		[ -n "$id" ] || continue
		jq --argjson id "$id" '.review_id=$id' "$pending" >"$pending.next" || return 1
		mv "$pending.next" "${pending%.pending.json}.json" || return 1
		rm -f "$pending"
	done
}

flow_ready() {
	jq -e '.state == "open" and (.draft != true) and
		((.title // "") | test("^(WIP|Draft)[ :\\[]"; "i") | not)' "$1" >/dev/null
}

# Prepare the same graph/API evidence before routing or accepting an approval.
flow_backmerge() {
	rm -rf "$WORK/backmerge" "$WORK/starter-update" # evidence of an earlier PR in the same pass must never leak
	if starter_update_candidate "$(cat "$WORK/pr.json")"; then
		starter_update_evidence "$PR" "$(cat "$WORK/pr.json")" "$WORK/commits.json" "$WORK/starter-update"
	elif backmerge_candidate "$(cat "$WORK/pr.json")"; then
		backmerge_evidence "$PR" "$(cat "$WORK/pr.json")" "$WORK/commits.json" "$WORK/backmerge"
	else
		return 0
	fi
}

# Resolve the same author set for dispatch, independent review and auto-merge.
flow_source_model() {
	local directory opener
	for directory in starter-update backmerge; do
		if [ -f "$WORK/$directory/authored.json" ]; then
			source_model "$WORK/$directory/authored.json" ''
			return
		fi
	done
	opener=$(jq -r '.user.login // ""' "$WORK/pr.json") || return 1
	source_model "$WORK/commits.json" "$opener"
}

# An author is never an approver. The independent executor can use a bot account
# associated with the author family only with its host-created execution receipt.
flow_approvals_valid() {
	local login
	for login in $(printf '%s' "$reviews" | jq -r '.[] | select(.state == "APPROVED") | .user.login'); do
		[ -f "$WORK/backmerge/authored.json" ] || [ -f "$WORK/starter-update/authored.json" ] ||
			[ "$login" != "$(jq -r '.user.login' "$WORK/pr.json")" ] || return 1
		case "$login" in
		agy-bot) agy_eligible "$WORK" "$SHA" && agy_paths_clear "$WORK/files.json" || return 1 ;;
		codex-bot | claude-bot)
			if flow_authored "${login%-bot}" || printf '%s' "$reviews" | jq -e --arg u "$login" \
				'any(.[]; .user.login == $u and (.body // "" | startswith("**Independent source review")))' >/dev/null; then
				flow_receipt_valid "$login" approval || return 1
			fi ;;
		*) [ -z "$(author_hits "$WORK/commits.json" "$login" "$login")" ] || return 1 ;;
		esac
	done
}

flow_state_dir() { printf '%s' "${AI_REVIEW_STATE_DIR:-$BASIC_ROOT/.cache/review-dispatch}"; }

# Receipts are written by the trusted executor, never extracted from reviewer text.
flow_receipt_valid() {
	local file="$(flow_state_dir)/receipts/$PR-$SHA-$2.json"
	local policy=0
	[ -f "$file" ] || return 1
	if jq -e '.reason == "codex-session"' "$file" >/dev/null; then
		jq -e '.role == "fallback" and .policy_detail == "policy-1639" and
			all(.authors[]; (.provider | startswith("codex-")) and (.model | startswith("gpt-")))' "$file" >/dev/null || return 1
		codex_session_source "$WORK/pr.json" "$WORK/commits.json" || return 1
		policy=1
	fi
	jq -e --arg s "$SHA" --arg u "$1" --argjson policy "$policy" --argjson r "$reviews" --slurpfile merge "$WORK/source.json" '
		.head == $s and .publisher == $u and .actual_model == .requested_model and
		.source.head == $s and (.source.base | test("^[0-9a-f]{40}$")) and (.source.merge_base | test("^[0-9a-f]{40}$")) and
		.source.target == "develop" and $merge[0].target == "develop" and .source.merge_base == $merge[0].merge_base and
		.verdict == "APPROVED" and .event == "APPROVED" and (.role == "fallback" or .role == "mcr-approval") and
		(.session | test("^[0-9a-f-]{36}$")) and (.authors | type == "array") and ($policy == 1 or (.authors | length > 0)) and
		(.actual_model as $m | .session as $s | all(.authors[]; ($policy == 1 or .model != $m) and .session != $s)) and
		(. as $p | any($r[]; .id == $p.review_id and .body == $p.body and .user.login == $p.publisher))' "$file" >/dev/null
}

flow_mcr_technical_valid() {
	local file="$(flow_state_dir)/receipts/$PR-$SHA-technical.json"
	[ -f "$file" ] || return 1
	jq -e --arg s "$SHA" --slurpfile merge "$WORK/source.json" '.head == $s and .role == "mcr-technical" and .verdict == "APPROVED" and
		.source.head == $s and (.source.base | test("^[0-9a-f]{40}$")) and (.source.merge_base | test("^[0-9a-f]{40}$")) and
		.source.target == "develop" and $merge[0].target == "develop" and .source.merge_base == $merge[0].merge_base and
		.actual_model == .requested_model and (.session | test("^[0-9a-f-]{36}$")) and (.authors | length > 0) and
		(.actual_model as $m | .session as $s | all(.authors[]; .model != $m and .session != $s))' "$file" >/dev/null || return 1
	gitea_list "$REPO/pulls/$PR/reviews" | jq -e --slurpfile t "$file" 'any(.[];
		.id == $t[0].review_id and .commit_id == $t[0].head and .body == $t[0].body and
		.user.login == $t[0].publisher and .state == "COMMENT" and (.dismissed != true) and (.stale != true))' >/dev/null
}

flow_mcr_approved() {
	flow_mcr_technical_valid || return 1
	local login file="$(flow_state_dir)/receipts/$PR-$SHA-approval.json"
	local technical="$(flow_state_dir)/receipts/$PR-$SHA-technical.json"
	# A human can fill the designated role only after the independent technical
	# stage, and cannot also be that technical reviewer or the source author.
	printf '%s' "$reviews" | jq -e --arg h "${AI_REVIEW_HUMAN_APPROVERS:-bassix}" --slurpfile t "$technical" \
		'any(.[]; .state == "APPROVED" and .user.login != $t[0].publisher and
			(.user.login as $u | $h | split(",") | index($u)))' >/dev/null && return 0
	for login in codex-bot claude-bot; do
		flow_receipt_valid "$login" approval || continue
		jq -e --slurpfile t "$technical" '.role == "mcr-approval" and .technical == $t[0] and
			.technical.session != .session and .technical.actual_model != .actual_model' "$file" >/dev/null && return 0
	done
	return 1
}

# Requires validated commits and PR metadata. Verified merge evidence narrows the author set;
# ordinary PRs count both the opener and commit attribution.
flow_authored() {
	if [ -f "$WORK/starter-update/authored.json" ]; then
		[ -n "$(author_hits "$WORK/starter-update/authored.json" "$1-bot" "$1")" ]
		return
	fi
	if [ -f "$WORK/backmerge/authored.json" ]; then
		[ -n "$(author_hits "$WORK/backmerge/authored.json" "$1-bot" "$1")" ]
		return
	fi
	[ "$(jq -r '.user.login // ""' "$WORK/pr.json")" = "$1-bot" ] ||
		[ -n "$(author_hits "$WORK/commits.json" "$1-bot" "$1")" ]
}

flow_mcr() {
	jq -e 'length > 0 and all(.[]; (.filename | startswith("mcr/"))
		and ((.previous_filename // "mcr/") | startswith("mcr/")))' "$1" >/dev/null
}

. "$(dirname "${BASH_SOURCE[0]}")/reviewer-availability.sh"

. "$(dirname "${BASH_SOURCE[0]}")/review-snapshot.sh"
