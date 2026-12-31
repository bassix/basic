#!/bin/bash
# Merges a PR after all mandatory checks (squash into develop, merge commit into main: #272, R-14-07) (plan/10-foundation/10-tooling.md R-10-18, R-14-21;
# plan/00-way-of-working.md A-04 to A-07; design alignment #2, items 2, 9 and 11).
# Usage: bin/pr-merge.sh [--dry-run] <nr> <head-sha>
# Checks in this order, each with its own abort message (description first, then Gitea state):
#   1. PR open, target main, head SHA = <head-sha>, no conflicts
#   2. `## Evidence`: table row `| AK | Evidence | Result |` for every AK of the issue and every AK that the step
#      document named in the issue defines at the plan-state SHA (excluding "(Release)")
#   3. `## Security` with `### Threats`, `### Countermeasures` and table `| Security-R | Test | Evidence |`:
#      each row has a valid identifier and test plus evidence, or "n/a because <reason>"
#   4. Footer `AI-Log: ai-log/<file>` pointing to an existing file, issue footer `Refs #<n>` or `Closes #<n>`
#   5. Into develop: squash title per plan/00-way-of-working.md (Conventional Commits, <= 72 characters, scope required). Into main: the
#      title comes from the head branch, release/vX.Y.Z or hotfix/<issue>-<short-name>, and no other branch is merged there (#2611)
#   6. Branch protection and status checks: every required context is `success` at the head SHA; without required
#      contexts (stage 1) every reported status other than `success` blocks; if .gitea/workflows/ci.yml exists on
#      origin/main (stage 2), disabled or empty status checks and a missing approval requirement are a protection
#      deviation
#      Into main also the proof of a complete run of the same files (main_evidence below, #2611, #3068)
#   7. latest review by the model that did not author the head (#473, author detection of lib/review-authors.sh:
#      codex-bot for Claude-authored PRs, claude-bot for Codex work, either for agy work) is APPROVED, applies to
#      exactly <head-sha> and is neither dismissed nor stale. For codex-bot it names a log file `AI-Log: ai-log/<file>`
#      whose YAML carries Codex thread, PR, head SHA, APPROVED and a reviewed_at timestamp after the last commit of
#      the PR (#3, item 2a); a claude-bot review (bin/ai-claude-review.sh) has no journal trail and names the head
#      in its `Head-SHA:` line instead
#      Verified starter updates use the shared starter_update_evidence rule: only new work determines authorship,
#      including adoption and resolution commits; inherited tag history and the opener are excluded.
# Before the status checks it verifies the merge identity (#3, item 1a): GET /api/v1/user must succeed (scope
# read:user), return the login MERGE_LOGIN (default claude-bot) with is_admin false, not be an approver; no admin
# rights on the repository; GITEA_TOKEN and GITEA_TOKEN_CODEX must differ.
# Starter update evidence is reverified before the final head SHA and branch checks; no network call runs between
# that final read and the merge POST. The merge is bound to the head server-side (`head_commit_id`); a residual
# retarget race is reported urgently after the merge (docs/runbooks/agent-operations.md).
# Merge with GITEA_TOKEN (token `basic`, repository and issue only).
set -u
set -o pipefail

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"
# shellcheck source=lib/review-authors.sh
. "$(dirname "$0")/lib/review-authors.sh"
# shellcheck source=lib/release-run.sh
. "$(dirname "$0")/lib/release-run.sh"

CODEX_LOGIN=${CODEX_LOGIN:-codex-bot}
CLAUDE_LOGIN=${CLAUDE_LOGIN:-claude-bot}
SCOPES='backend|frontend|admin|design|docker|plan|starter|tooling|media'
DRY_RUN=0
WORK=''

cleanup() {
	[ -n "$WORK" ] && rm -rf "$WORK"
}
trap cleanup EXIT

if [ "${1:-}" = --dry-run ]; then
	DRY_RUN=1
	shift
fi
PR=${1:-}
EXPECTED=${2:-}
case "$PR" in '' | *[!0-9]*) die "Usage: bin/pr-merge.sh [--dry-run] <nr> <head-sha>" ;; esac
printf '%s' "$EXPECTED" | grep -qE '^[0-9a-f]{40}$' || die "Head SHA is missing or not a full SHA (40 hex characters)"
require_cmd jq curl git
WORK=$(mktemp -d "${TMPDIR:-/tmp}/basic-merge.XXXXXX")
REPO=$(gitea_repo_path)

ok() {
	printf 'ok   %s\n' "$*"
}

# section <file> <heading> prints the section up to the next heading of the same or a higher level.
section() {
	awk -v head="$2" '
		BEGIN { level = length(head) - length(substr(head, index(head, " "))) }
		$0 == head { inside = 1; next }
		inside && /^#+ / { l = index($0, " ") - 1; if (l <= level) exit }
		inside { print }
	' "$1"
}

# table_rows reads Markdown table rows from stdin and prints data rows as JSON arrays of the cells
# (header and separator rows are dropped; `\|` stays part of the cell).
table_rows() {
	{ grep -E '^[[:space:]]*\|' || true; } | jq -R -c '
		gsub("\\\\\\|"; "\u0000") | sub("^\\s*\\|"; "") | sub("\\|\\s*$"; "")
		| split("|") | map(gsub("\u0000"; "|") | gsub("^\\s+|\\s+$"; ""))' |
		awk 'NR == 1 { header = $0; print "H\t" $0; next } /^\[("[ :-]*",?)*\]$/ { next } { print "D\t" $0 }'
}

# required_aks <file> prints the AK identifiers not marked "(Release)" (also `**AK-14-09 (Release)**`).
required_aks() {
	local all release
	all=$(grep -oE 'AK-[0-9]+-[0-9]+' "$1" | sort -u || true)
	release=$(grep -oE 'AK-[0-9]+-[0-9]+[* ]{0,4}\(Release\)' "$1" | grep -oE '^AK-[0-9]+-[0-9]+' | sort -u || true)
	[ -n "$all" ] || return 0
	comm -23 <(printf '%s\n' "$all") <(printf '%s\n' "$release" | grep . || true)
}

# log_file <ai-log/file> prints the path in this checkout or, from a worktree, in the main checkout: Git ignores ai-log/, so a worktree
# of an update branch has no logs of its own (#2611).
log_file() {
	local main path
	path=$(AI_LOG_DIR="$BASIC_ROOT/ai-log" journal_path "${1#ai-log/}")
	if [ -f "$path" ]; then
		printf '%s\n' "$path"
		return 0
	fi
	main=$(git -C "$BASIC_ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
	path=$(AI_LOG_DIR="${main%/.git}/ai-log" journal_path "${1#ai-log/}")
	[ -f "$path" ] && printf '%s\n' "$path"
}

# log_refs <ai-log/file> prints the paths under which a repository may hold it: in its day folder, then at the top.
log_refs() {
	local day
	day=$(journal_day "${1#ai-log/}")
	[ -z "$day" ] || printf 'ai-log/%s/%s\n' "$day" "${1#ai-log/}"
	printf '%s\n' "$1"
}

# review_text <ai-log/file> prints the content: locally, otherwise via the API from the head or main.
review_text() {
	local ref content file path
	if file=$(log_file "$1"); then
		cat "$file"
		return 0
	fi
	for ref in "$HEAD" main; do
		for path in $(log_refs "$1"); do
			content=$(gitea_api GET "$REPO/contents/$path?ref=$ref" 2>/dev/null | jq -r '.content // empty' 2>/dev/null) || continue
			[ -n "$content" ] && printf '%s' "$content" | jq -Rr '@base64d' && return 0
		done
	done
	return 1
}

# log_exists <ai-log/file> checks locally, on the head and on main.
log_exists() {
	local ref path
	log_file "$1" >/dev/null && return 0
	for ref in "$HEAD" main; do
		for path in $(log_refs "$1"); do
			# A link in the repository is no log.
			gitea_api GET "$REPO/contents/$path?ref=$ref" 2>/dev/null | jq -e '.type != "symlink"' >/dev/null 2>&1 && return 0
		done
	done
	return 1
}

# --- 1. PR ---------------------------------------------------------------------------------------------------------
pr_json=$(gitea_api GET "$REPO/pulls/$PR") || die "PR #$PR not readable"
[ "$(printf '%s' "$pr_json" | jq -r .state)" = open ] || die "PR #$PR is not open"
[ "$(printf '%s' "$pr_json" | jq -r .merged)" != true ] || die "PR #$PR is already merged"
RELEASE=0
if release_candidate "$pr_json"; then
	RELEASE=1
	release_metadata "$pr_json" || die_with 5 'Expected same-repository release/vX.Y.Z into main with opener and head'
fi
BASE=$(printf '%s' "$pr_json" | jq -r .base.ref)
HEAD_REF=$(printf '%s' "$pr_json" | jq -r '.head.ref // empty')
# Style by target and branch (R-14-07): feature and fix PRs squash into develop; release and hotfix branches merge into
# main and back into develop with a merge commit, so the history stays traceable. Verified starter updates retain ancestry too.
case "$BASE" in
	develop)
		case "$HEAD_REF" in
		main | release/* | hotfix/* | starter/update-*)
			MERGE_DO=merge
			WANT_PARENTS=2
			;;
		*)
			MERGE_DO=squash
			WANT_PARENTS=1
			;;
		esac ;;
	main) MERGE_DO=merge; WANT_PARENTS=2 ;;
	*) die "PR #$PR targets '$BASE' instead of develop or main (Git Flow, plan/00-way-of-working.md)" ;;
esac
HEAD=$(printf '%s' "$pr_json" | jq -r .head.sha)
[ "$HEAD" = "$EXPECTED" ] || die "Head SHA differs: PR #$PR is at $HEAD, expected $EXPECTED"
[ "$(printf '%s' "$pr_json" | jq -r '.mergeable')" != false ] || die "PR #$PR has conflicts with $BASE"
TITLE=$(printf '%s' "$pr_json" | jq -r .title)
printf '%s' "$pr_json" | jq -r '.body // ""' >"$WORK/body.md"
ok "PR #$PR open, target $BASE, head $HEAD"

# --- 2. Evidence ---------------------------------------------------------------------------------------------------
ISSUE=$(grep -oE '(Closes|Refs|Fixes) #[0-9]+' "$WORK/body.md" | head -n 1 | grep -oE '[0-9]+$')
[ -n "$ISSUE" ] || die "PR description names no issue (footer Refs #<n> or Closes #<n>)"
issue_json=$(gitea_api GET "$REPO/issues/$ISSUE") || die "Issue #$ISSUE not readable"
printf '%s' "$issue_json" | jq -e --argjson n "$ISSUE" '.number == $n and (.body | type == "string")' >/dev/null ||
	die "Issue #$ISSUE: response is not an issue with a body"
printf '%s' "$issue_json" | jq -r .body >"$WORK/issue.md" || die "Issue #$ISSUE cannot be evaluated"
required_aks "$WORK/issue.md" >"$WORK/ak.txt"
# Plan details of the issue: plan state (full or short SHA, from 7 characters, resolved uniquely) and step document.
# If the issue names one without the other or the plan state cannot be resolved, that blocks; if it names neither,
# it is a helper package and only the AK of the issue apply.
plan_ref=$(grep -oE 'Plan state[^0-9a-f]{0,30}[0-9a-f]{7,40}' "$WORK/issue.md" | head -n 1 | grep -oE '[0-9a-f]{7,40}$' || true)
plan_doc=$(grep -oE 'plan/[0-9]{2}-[a-z0-9-]+/[0-9]{2}-[a-z0-9-]+\.md' "$WORK/issue.md" | head -n 1 || true)
if [ -n "$plan_ref" ] || [ -n "$plan_doc" ]; then
	[ -n "$plan_ref" ] || die "Issue #$ISSUE names the step document $plan_doc without a plan-state SHA"
	[ -n "$plan_doc" ] || die "Issue #$ISSUE names a plan state without a step document (plan/NN-…/NN-….md)"
	plan_sha=$(git -C "$BASIC_ROOT" rev-parse --verify --quiet "$plan_ref^{commit}" 2>/dev/null) ||
		die "Plan state $plan_ref from issue #$ISSUE cannot be resolved uniquely (git rev-parse)"
	git -C "$BASIC_ROOT" show "$plan_sha:$plan_doc" >"$WORK/plan.md" 2>/dev/null ||
		die "Step document $plan_doc at plan state $plan_sha not readable"
	grep -E '^- \*\*AK-[0-9]+-[0-9]+' "$WORK/plan.md" >"$WORK/plan-ak.md" || true
	[ -s "$WORK/plan-ak.md" ] || die "Step document $plan_doc at plan state ${plan_sha:0:12} defines no AK"
	required_aks "$WORK/plan-ak.md" >>"$WORK/ak.txt"
	ok "AK from $plan_doc at plan state ${plan_sha:0:12} included"
else
	info "Note: issue #$ISSUE names neither step document nor plan state (helper package); checking the AK of the issue"
fi
sort -u -o "$WORK/ak.txt" "$WORK/ak.txt"
section "$WORK/body.md" '## Evidence' >"$WORK/evidence.md"
[ -s "$WORK/evidence.md" ] || die "PR description has no section ## Evidence"
table_rows <"$WORK/evidence.md" | awk -F'\t' '$1 == "D" { print $2 }' >"$WORK/evidence.rows" ||
	die "## Evidence cannot be evaluated"
while IFS= read -r ak; do
	[ -n "$ak" ] || continue
	row=$(jq -c --arg ak "$ak" 'select((.[0] // "") | test("(^|[^0-9-])" + $ak + "([^0-9]|$)"))' "$WORK/evidence.rows") ||
		die "## Evidence cannot be evaluated"
	row=$(printf '%s\n' "$row" | head -n 1)
	[ -n "$row" ] || die "## Evidence has no row for $ak"
	printf '%s' "$row" | jq -e 'length >= 3 and (.[1] | test("^[-–—]?$") | not) and (.[2] | test("^[-–—]?$") | not)' \
		>/dev/null || die "## Evidence: row for $ak has no evidence or result"
done <"$WORK/ak.txt"
ok "## Evidence covers $(wc -l <"$WORK/ak.txt" | tr -d ' ') AK"

# --- 3. Security ---------------------------------------------------------------------------------------------------
section "$WORK/body.md" '## Security' >"$WORK/security.md"
[ -s "$WORK/security.md" ] || die "PR description has no section ## Security"
for sub in '### Threats' '### Countermeasures'; do
	[ -n "$(section "$WORK/security.md" "$sub" | tr -d '[:space:]')" ] || die "## Security has no subsection $sub"
done
table_rows <"$WORK/security.md" >"$WORK/security.rows"
header=$(awk -F'\t' '$1 == "H" { print $2; exit }' "$WORK/security.rows")
printf '%s' "${header:-[]}" | jq -e 'map(ascii_downcase) as $h | ($h | index("security-r")) != null
	and ($h | index("test")) != null and ($h | index("evidence")) != null' >/dev/null 2>&1 ||
	die "## Security has no mapping table (Security-R | Test | Evidence)"
awk -F'\t' '$1 == "D" { print $2 }' "$WORK/security.rows" >"$WORK/mapping.rows"
[ -s "$WORK/mapping.rows" ] || die "## Security: mapping table has no data row"
jq -r '
	def blank: test("^[-–—]?$");
	(.[0] // "") as $id | (.[1] // "") as $test | (.[2] // "") as $proof
	| select(($id | test("R-[0-9]+-[0-9]+[a-z]?") | not)
		or ((($test + " " + $proof) | test("n/a because \\S.{2,}") | not)
			and (($test | blank) or ($proof | blank) or ($proof | test("^n/a")))))
	| if $id == "" then "(empty)" else $id end' "$WORK/mapping.rows" >"$WORK/mapping.bad" ||
	die "## Security: mapping table cannot be evaluated"
bad=$(head -n 1 "$WORK/mapping.bad")
[ -z "$bad" ] || die "## Security: row '$bad' has no valid identifier or no test and evidence or \"n/a because …\""
ok "## Security with threats, countermeasures and $(wc -l <"$WORK/mapping.rows" | tr -d ' ') mappings"

# --- 4. Footer -----------------------------------------------------------------------------------------------------
footer=$(grep -E '^AI-Log: ' "$WORK/body.md" | tail -n 1 | sed 's/^AI-Log: //' | tr -d '[:space:]')
[ -n "$footer" ] || die "PR description has no footer AI-Log: ai-log/<file>"
printf '%s' "$footer" | grep -qE '^ai-log/[0-9]{8}-[0-9]{6}-[a-z0-9-]+\.md$' ||
	die "Footer AI-Log '$footer' is not a file ai-log/YYYYMMDD-hhmmss-<sender>-<recipient>.md"
log_exists "$footer" || die "Footer AI-Log points to missing file $footer"
ok "Footer AI-Log: $footer, Issue #$ISSUE"

# --- 5. Title of the merge ------------------------------------------------------------------------------------------------
if [ "$BASE" = main ]; then
	# The check of the next back-merge reads this title, so the description of a pull request never decides it.
	TITLE=$(main_merge_title "$HEAD_REF") ||
		die "PR #$PR into main needs a head branch release/vX.Y.Z or hotfix/<issue>-<short-name>, not '$HEAD_REF'"
	ok "Merge title: $TITLE"
else
	length=$(jq -rn --arg t "$TITLE" '$t | length')
	[ "$length" -le 72 ] || die "Squash title has $length characters (at most 72): $TITLE"
	printf '%s' "$TITLE" | grep -qE '^(feat|fix|docs|refactor|test|build|ci|chore)(\([a-z0-9-]+\))?: .+' ||
		die "Squash title is not a Conventional Commit: $TITLE"
	if printf '%s' "$TITLE" | grep -qE '^(feat|fix|refactor|test)'; then
		printf '%s' "$TITLE" | grep -qE "^(feat|fix|refactor|test)\\(($SCOPES)\\): " ||
			die "Squash title: scope required for feat|fix|refactor|test ($SCOPES)"
	fi
	ok "Squash title: $TITLE"
fi

# --- 6. Merge identity, branch protection and status checks -----------------------------------------------------------
# #3, item 1a: Claude Code merges as claude-bot. A token with admin rights on the repository (bassix) or one belonging
# to an approver from MCR_APPROVERS must not merge.
repo_json=$(gitea_api GET "$REPO") || die "Repository not readable"
[ "$(printf '%s' "$repo_json" | jq -r '.permissions.admin | if . == null then "unknown" else tostring end')" = false ] ||
	die "Merge token has admin rights on the repository (the human's identity); merge only with the claude-bot token (#3, item 1a)"
user_json=$(gitea_api GET /user 2>/dev/null) ||
	die "Merge token identity cannot be verified: GET /api/v1/user fails (scope read:user needed on the claude-bot token, #3 item 1a)"
merger=$(printf '%s' "$user_json" | jq -r '.login // empty') || die "Response of GET /api/v1/user cannot be evaluated"
[ -n "$merger" ] || die "GET /api/v1/user returns no login"
refuse_agy_actor "$merger"
[ "$merger" = "${MERGE_LOGIN:-claude-bot}" ] ||
	die "Merge token belongs to $merger instead of ${MERGE_LOGIN:-claude-bot} (#3, item 1a)"
[ "$(env_value GITEA_TOKEN)" != "$(env_value GITEA_TOKEN_CODEX)" ] ||
	die "GITEA_TOKEN and GITEA_TOKEN_CODEX have the same value; working identity and reviewer must be separate"
[ "$(printf '%s' "$user_json" | jq -r '.is_admin | if . == null then "unknown" else tostring end')" = false ] ||
	die "Merge token belongs to $merger with is_admin ≠ false; merge only as claude-bot without admin rights (#3, item 1a)"
for approver in $(env_value MCR_APPROVERS | tr ',' ' '); do
	[ "$(printf '%s' "$merger" | tr 'A-Z' 'a-z')" != "$(printf '%s' "$approver" | tr 'A-Z' 'a-z')" ] ||
		die "Merge token belongs to the approver $merger; merge only with the claude-bot token (#3, item 1a)"
done
ok "Merge identity $merger, is_admin false, no admin rights on the repository"
git -C "$BASIC_ROOT" fetch -q origin '+refs/heads/main:refs/remotes/origin/main' 2>/dev/null ||
	die 'Protection unreadable: cannot refresh origin/main'
main_tip=$(git -C "$BASIC_ROOT" rev-parse --verify refs/remotes/origin/main) || die 'Protection unreadable: missing origin/main'
STAGE=1
git -C "$BASIC_ROOT" cat-file -e "$main_tip:.gitea/workflows/ci.yml" 2>/dev/null && STAGE=2
protection=$(gitea_api GET "$REPO/branches/main") ||
	die 'Protection unreadable: GET branches/main failed (check HTTP status and repository access)'
printf '%s' "$protection" | jq -se 'length == 1 and (.[0] | .protected == false)' >/dev/null 2>&1 &&
	die 'Protection missing: main is not protected'
printf '%s' "$protection" | jq -se 'length == 1 and (.[0] |
	.protected == true and (.user_can_merge | type == "boolean") and
	(.enable_status_check | type == "boolean") and
	(.required_approvals | type == "number" and . >= 0 and . == floor) and
	(.status_check_contexts | type == "array" and all(.[]; type == "string" and test("\\S"))))' >/dev/null 2>&1 ||
	die 'Protection unreadable: incomplete or malformed branches/main response'
printf '%s' "$protection" | jq -e '.user_can_merge' >/dev/null || die 'Protection deviation: user cannot merge main'
required=$(printf '%s' "$protection" | jq -c 'if .enable_status_check then .status_check_contexts else [] end') ||
	die 'Protection unreadable: status contexts'
if [ "$STAGE" = 2 ]; then
	[ "$required" != '[]' ] || die 'Protection deviation: stage 2 needs enabled status checks with required contexts'
	printf '%s' "$protection" | jq -e '.required_approvals >= 1' >/dev/null ||
		die 'Protection deviation: stage 2 needs an approval requirement'
	expected=$(git -C "$BASIC_ROOT" show "$main_tip:.agents/codex/ci-contexts.txt" 2>/dev/null |
		jq -Rsc 'split("\n") | map(select(startswith("optional: ") | not) | ltrimstr("main: ") | select(length > 0))') ||
		die 'Protection unreadable: cannot read ci-contexts.txt from origin/main'
	jq -ne --argjson expected "$expected" --argjson required "$required" \
		'($expected | length) > 0 and ($expected - $required) == []' >/dev/null ||
		die 'Protection deviation: main must require every context in a nonempty ci-contexts.txt'
fi
if [ "$BASE" = main ] && [ "$RELEASE" = 0 ]; then
	git -C "$BASIC_ROOT" fetch -q --no-tags origin "refs/pull/$PR/head" 2>/dev/null &&
		[ "$(git -C "$BASIC_ROOT" rev-parse --verify FETCH_HEAD)" = "$HEAD" ] &&
		git -C "$BASIC_ROOT" merge-base --is-ancestor origin/main "$HEAD" ||
		die 'Cannot verify head is up to date with origin/main'
fi
statuses=$(gitea_commit_status "$HEAD") || die "Status of $HEAD not readable or cannot be evaluated"
printf '%s' "$statuses" | jq -c '.statuses' >"$WORK/statuses.json" || die "Status of $HEAD cannot be evaluated"
if [ "$(printf '%s' "$required" | jq 'length')" -gt 0 ]; then
	missing=$(jq -r --argjson req "$required" '
		. as $s | $req[] | . as $c | ($s | map(select(.context == $c)) | first | .status // "missing") as $st
		| select($st != "success") | "\($c)=\($st)"' "$WORK/statuses.json") || die "Status checks cannot be evaluated"
	missing=$(printf '%s' "$missing" | tr '\n' ' ')
	[ -z "$missing" ] || die "Status checks not green for $HEAD: $missing"
	# A context that protection does not require stops the merge too when it is red or pending; only a skipped one may stand.
	bad=$(jq -r '.[] | select(.status != "success" and .status != "skipped") | "\(.context)=\(.status)"' "$WORK/statuses.json") ||
		die "Status checks cannot be evaluated"
	bad=$(printf '%s' "$bad" | tr '\n' ' ')
	[ -z "$bad" ] || die "Reported status checks not green for $HEAD: $bad"
	ok "required status checks green ($(printf '%s' "$required" | jq -r 'join(", ")')), no other red or pending"
else
	bad=$(jq -r '.[] | select(.status != "success") | "\(.context)=\(.status)"' "$WORK/statuses.json") ||
		die "Status checks cannot be evaluated"
	bad=$(printf '%s' "$bad" | tr '\n' ' ')
	[ -z "$bad" ] || die "Reported status checks not green for $HEAD: $bad"
	ok "no required status checks (stage $STAGE), none red or pending"
fi

# --- 7. Review by the other model ----------------------------------------------------------------------------------
# Who wrote the head decides who must have approved it (#473): agy work accepts either existing route. Unreadable commits fail closed.
reviewer_list_commits="$WORK/commits.json"
if ! gitea_list "$REPO/pulls/$PR/commits" >"$reviewer_list_commits" || ! commits_valid "$reviewer_list_commits"; then
	[ "$RELEASE" = 0 ] || die_with 5 "Release commits unreadable or without author metadata"
	die "Commits of PR #$PR not readable or without author metadata; the reviewer cannot be determined"
fi
opener=$(printf '%s' "$pr_json" | jq -r '.user.login // ""')

# main_evidence <commit> <release | hotfix> <what the commit is>: a complete run has tested the files of this commit, or nothing is merged
# into main. The jobs of the pull request may have relied on a full run (#2611, .gitea/scripts/release-cover.sh), and a green status does not
# say whether its job tested anything. The evidence is the job `Release · Proof` of one run (bin/lib/release-run.sh): of the run that the
# description names, when it tested this commit or one with the same tree (#3068), otherwise of the newest run of this pull request on
# this head.
main_evidence() {
	local commit=$1 kind=$2 what=$3 dir="$WORK/evidence" named=0 id advice
	mkdir -p "$dir"
	full_run_named "$WORK/body.md" || named=$?
	case "$named" in
	0)
		gitea_api GET "$REPO/actions/runs/$FULL_RUN_ID" >"$dir/run.json" &&
			full_run_jobs "$FULL_RUN_ID" "$dir/jobs.json" full_run_api ||
			die_with 5 "Full run $FULL_RUN_ID of the $kind is not readable"
		full_run_commit "$FULL_RUN_ID" "$dir/run.json" "$dir/jobs.json" || die_with 5 "Release evidence: $FULL_RUN_REASON"
		same_tree "$FULL_RUN_COMMIT" "$commit" ||
			die_with 5 "Release evidence: run $FULL_RUN_ID tested ${FULL_RUN_COMMIT:0:12}, but $what ${commit:0:12}, and the two do not hold the same files"
		full_run_stands "$FULL_RUN_ID" "$FULL_RUN_COMMIT" "$commit" "$dir" || case $? in
		1) die_with 5 "Release evidence: $FULL_RUN_REASON. Repair the cause or name a newer green run" ;;
		*) die_with 5 "Release evidence: $FULL_RUN_REASON" ;;
		esac
		if [ "$FULL_RUN_COMMIT" = "$commit" ]; then
			ok "full run $FULL_RUN_ID is green, $what ${commit:0:12}, the commit it tested"
		else
			ok "full run $FULL_RUN_ID is green, $what ${commit:0:12}, which has the same tree as the tested ${FULL_RUN_COMMIT:0:12}"
		fi
		;;
	1)
		gitea_api GET "$REPO/actions/runs?head_sha=$HEAD&limit=50" >"$dir/runs.json" &&
			jq -c --arg path "ci.yml@refs/pull/$PR/head" '[.workflow_runs[] | select(.path == $path)] | max_by(.id) // empty' \
				"$dir/runs.json" >"$dir/run.json" || die_with 5 "The runs of the head ${HEAD:0:12} are not readable"
		advice='Name a full run of the same files, or set the label ci:full and wait until the job Release · Proof is green'
		[ -s "$dir/run.json" ] || die_with 5 "The $kind names no full run, and its head has no run of the pipeline. $advice"
		id=$(jq -r .id "$dir/run.json")
		full_run_jobs "$id" "$dir/jobs.json" full_run_api || die_with 5 "The jobs of run $id are not readable"
		full_run_commit "$id" "$dir/run.json" "$dir/jobs.json" ||
			die_with 5 "The $kind names no full run, and its own newest run is no evidence: $FULL_RUN_REASON. $advice"
		[ "$FULL_RUN_COMMIT" = "$HEAD" ] || die_with 5 "Release evidence: run $id tested ${FULL_RUN_COMMIT:0:12}, not the head ${HEAD:0:12}"
		full_run_stands "$id" "$HEAD" "$HEAD" "$dir" || die_with 5 "Release evidence: $FULL_RUN_REASON"
		ok "the $kind names no full run; run $id of this pull request tested its head completely"
		;;
	*) die_with 5 "Release evidence: $FULL_RUN_REASON" ;;
	esac
}
if [ "$RELEASE" = 1 ]; then
	release_evidence "$PR" "$pr_json" "$reviewer_list_commits" "$WORK/release" ||
		die_with 5 "PR #$PR is not a verified release"
	reviewer_list_commits="$WORK/release/authored.json"
	cut=$(cat "$WORK/release/cut")
	# bin/release-prepare.sh marks what a person has to write; a draft must not become the release
	git -C "$BASIC_ROOT" show "$HEAD:docs/qa/${HEAD_REF#release/}.md" >"$WORK/release/qa.md" 2>/dev/null || : >"$WORK/release/qa.md"
	! grep -qF 'TODO(release)' "$WORK/body.md" "$WORK/release/qa.md" ||
		die_with 5 "The release still has places marked TODO(release) in the description or in docs/qa/${HEAD_REF#release/}.md"
	main_evidence "$cut" release 'the release was cut at'
elif [ "$BASE" = main ] && [ "$STAGE" = 2 ]; then
	main_evidence "$HEAD" hotfix 'the head is'
elif starter_update_candidate "$pr_json"; then
	starter_update_evidence "$PR" "$pr_json" "$reviewer_list_commits" "$WORK/starter-update" ||
		die "PR #$PR is not a verified starter update; author check failed"
	reviewer_list_commits="$WORK/starter-update/authored.json"
	opener=''
fi
source_author=$(source_model "$reviewer_list_commits" "$opener" "$CODEX_LOGIN" "$CLAUDE_LOGIN") || die "Commits of PR #$PR not evaluable"
if [ "$RELEASE" = 1 ] && [ "$source_author" = mixed ]; then
	die_with 5 'Release has mixed authors (commits or opener)'
fi
[ "$source_author" != mixed ] || die "PR #$PR has work of both models (commits or opener). Split the work by author"
refuse_agy_actor "$CODEX_LOGIN"
refuse_agy_actor "$CLAUDE_LOGIN"
reviews=$(gitea_list "$REPO/pulls/$PR/reviews") || die "Reviews of PR #$PR not readable"
if [ "$source_author" = codex ]; then
	REVIEWER=$CLAUDE_LOGIN
	REVIEW_HINT="review the diff and post with bin/ai-claude-review.sh review-pr $PR $HEAD"
else
	REVIEWER=$CODEX_LOGIN
	REVIEW_HINT="bin/ai-codex.sh review-pr $PR"
fi
alternate=$REVIEWER
[ "$source_author" != agy ] || alternate=$CLAUDE_LOGIN
latest=$(printf '%s' "$reviews" | merge_verdict "$REVIEWER" "$alternate" "$HEAD") || die 'Review selection failed'
if [ "$source_author" = agy ]; then
	[ -n "$latest" ] || die "No current Codex or Claude review for PR #$PR"
	REVIEWER=$(printf '%s' "$latest" | jq -r .user.login)
fi
[ -n "$latest" ] || die "No review by $REVIEWER for PR #$PR ($REVIEW_HINT)"
[ "$(printf '%s' "$latest" | jq -r .state)" = APPROVED ] ||
	die "Latest review by $REVIEWER is $(printf '%s' "$latest" | jq -r .state), not an approval"
[ "$(printf '%s' "$latest" | jq -r .commit_id)" = "$HEAD" ] ||
	die "Approval by $REVIEWER applies to $(printf '%s' "$latest" | jq -r .commit_id), not to head $HEAD"
printf '%s' "$latest" | jq -e '(.dismissed // false) == false and (.stale // false) == false' >/dev/null ||
	die "Approval by $REVIEWER is dismissed or stale"
policy_review=0
if printf '%s' "$latest" | jq -e '(.body // "") | startswith("**Independent source review") and contains("\nReason: codex-session\n")' >/dev/null; then
	# Reuse the trusted publisher receipt and immutable source checks used by
	# auto-merge; the publisher login alone is no proof of this policy route.
	load_policy_flow() {
		# Keep this caller's credential lookup, including an unset switch. The
		# library's environment-only default remains scoped to this load.
		local GITEA_ENV_ONLY=${GITEA_ENV_ONLY:-0}
		# shellcheck source=lib/flow.sh
		. "$(dirname "$0")/lib/flow.sh"
	}
	load_policy_flow
	SHA=$HEAD
	printf '%s' "$pr_json" >"$WORK/pr.json"
	flow_snapshot "$WORK/pr.json" "$WORK" || die 'Immutable policy review source unavailable'
	reviews="[$latest]" flow_receipt_valid "$REVIEWER" approval || die 'Unverified Codex session policy approval'
	policy_review=1
fi
if [ "$REVIEWER" = "$CLAUDE_LOGIN" ]; then
	printf '%s' "$latest" | jq -r '.body // ""' | grep -qF "Head-SHA: \`$HEAD\`" ||
		die "Approval by $REVIEWER does not name head $HEAD (Head-SHA line of bin/ai-claude-review.sh)"
	if [ "$policy_review" = 1 ]; then
		ok "Approval via policy route #1639, native Codex session $(jq -r .session "$(flow_state_dir)/receipts/$PR-$HEAD-approval.json") for $HEAD (published by $REVIEWER)"
	else
		ok "Approval by $REVIEWER for $HEAD"
	fi
else
	review_log=$(printf '%s' "$latest" | jq -r '.body // ""' | grep -oE 'AI-Log: ai-log/[0-9]{8}-[0-9]{6}-[a-z0-9-]+\.md' |
		head -n 1 | sed 's/^AI-Log: //')
	[ -n "$review_log" ] || die "Approval by $REVIEWER names no log file (AI-Log)"

	review_text "$review_log" >"$WORK/review-log.md" || die "Review log file is missing: $review_log"
	yaml_field() {
		awk -v key="$1" 'NR > 1 && /^```$/ { exit } $0 ~ "^" key ": " { sub("^" key ": ", ""); gsub(/"/, ""); print; exit }' \
			"$WORK/review-log.md"
	}
	review_thread=$(printf '%s' "$latest" | jq -r '.body // ""' | grep -oE 'Codex thread: `[A-Za-z0-9._:-]+`' | head -n 1 |
		sed -E 's/^Codex thread: `(.*)`$/\1/')
	[ -n "$review_thread" ] && [ "$review_thread" = "$(yaml_field thread)" ] ||
		die "Review trail: Codex thread in the review and in $review_log do not match"
	[ "$(yaml_field pr)" = "$PR" ] || die "Review trail: $review_log does not name PR #$PR"
	[ "$(yaml_field head_sha)" = "$HEAD" ] || die "Review trail: $review_log does not apply to head $HEAD"
	[ "$(yaml_field verdict)" = APPROVED ] || die "Review trail: $review_log does not name APPROVED"
	reviewed=$(jq -rn --arg t "$(yaml_field reviewed_at)" '$t | fromdateiso8601' 2>/dev/null) ||
		die "Review trail: $review_log has no valid reviewed_at timestamp (UTC)"
	git -C "$BASIC_ROOT" fetch -q origin "refs/pull/$PR/head" 2>/dev/null && [ "$(git -C "$BASIC_ROOT" rev-parse FETCH_HEAD)" = "$HEAD" ] ||
		die "Head $HEAD of PR #$PR cannot be fetched (refs/pull/$PR/head)"
	committed=$(git -C "$BASIC_ROOT" show -s --format=%ct "$HEAD") || die "Commit time of $HEAD not readable"
	[ "$reviewed" -gt "$committed" ] ||
		die "Review trail: timestamp in $review_log is not after the last commit of the PR"
	ok "Approval by $REVIEWER for $HEAD, trail matches ($review_log)"
fi

# --- Merge ---------------------------------------------------------------------------------------------------------
{
	ids=$(grep -oE 'R-[0-9]+-[0-9]+[a-z]?' "$WORK/body.md" | awk '!seen[$0]++' | tr '\n' ' ' | sed 's/ $//; s/ /, /g')
	[ -n "$ids" ] && printf 'Requirements: %s\n\n' "$ids"
	grep -E '^(Closes|Refs|Fixes) #[0-9]+' "$WORK/body.md" | head -n 1
	printf 'AI-Log: %s\n' "$footer"
	grep -E '^Co-Authored-By: ' "$WORK/body.md" | awk '!seen[$0]++'
} >"$WORK/message.txt"
if [ "$DRY_RUN" = 1 ]; then
	ok "Dry run: all checks passed, no merge"
	exit 0
fi
check_merge_snapshot() {
	current_json=$(gitea_api GET "$REPO/pulls/$PR") || die "PR #$PR not readable before the merge; no merge"
	now=$(printf '%s' "$current_json" | jq -r .head.sha)
	[ "$now" = "$EXPECTED" ] || die "Head SHA changed before the merge: $now instead of $EXPECTED; no merge"
	[ "$(printf '%s' "$current_json" | jq -r .base.ref)" = "$BASE" ] ||
		die "Target branch changed before the merge; no merge"
	[ "$(printf '%s' "$current_json" | jq -r '.head.ref // empty')" = "$HEAD_REF" ] ||
		die "Source branch changed before the merge; no merge"
	if [ "$RELEASE" = 1 ]; then
		release_metadata "$current_json" &&
			printf '%s' "$current_json" | jq -e --arg u "$opener" --arg m "$main_tip" \
				'.user.login == $u and (.base.sha // $m) == $m' >/dev/null ||
			die_with 5 'Release identity changed before merge'
	fi
	if [ "$policy_review" = 1 ]; then
		printf '%s' "$current_json" >"$WORK/current.json"
		codex_session_source "$WORK/current.json" "$WORK/commits.json" &&
			jq -e --slurpfile source "$WORK/source.json" '.base.sha == $source[0].base' "$WORK/current.json" >/dev/null ||
			die 'Codex session policy source changed before the merge; no merge'
	fi
}
check_merge_snapshot
if [ "$RELEASE" = 1 ]; then
	release_evidence "$PR" "$current_json" "$WORK/commits.json" "$WORK/release" ||
		die_with 5 'Release no longer verified before merge'
elif starter_update_candidate "$pr_json"; then
	starter_update_evidence "$PR" "$current_json" "$WORK/commits.json" "$WORK/starter-update-final" ||
		die "PR #$PR is no longer a verified starter update before the merge; no merge"
fi
jq -n --arg d "$MERGE_DO" --arg t "$TITLE" --rawfile m "$WORK/message.txt" --arg h "$EXPECTED" \
	'{Do: $d, merge_title_field: $t, merge_message_field: $m, head_commit_id: $h, delete_branch_after_merge: true}' \
	>"$WORK/merge.json" || die "Cannot prepare merge request"
# Evidence verification can fetch remote refs. Keep the final PR read after it and immediately before the POST.
check_merge_snapshot
gitea_api POST "$REPO/pulls/$PR/merge" "$WORK/merge.json" >/dev/null || die "Merge of PR #$PR rejected"
merged=$(gitea_api GET "$REPO/pulls/$PR") || die "PR #$PR not readable after the merge"
[ "$(printf '%s' "$merged" | jq -r .merged)" = true ] || die "PR #$PR is not marked as merged after the merge"
commit=$(printf '%s' "$merged" | jq -r '.merge_commit_sha // empty')
merged_base=$(printf '%s' "$merged" | jq -r '.base.ref // empty')
retarget_alert="URGENT: PR #$PR merged into ${merged_base:-unknown} instead of verified target $BASE;"
retarget_alert+=" merge commit ${commit:-unknown}. Revert immediately and inspect the target branch protection."
[ "$merged_base" = "$BASE" ] || die "$retarget_alert"
if git -C "$BASIC_ROOT" fetch -q origin "$BASE" 2>/dev/null && [ -n "$commit" ]; then
	parents=$(git -C "$BASIC_ROOT" rev-list --parents -n 1 "$commit" 2>/dev/null | wc -w | tr -d ' ')
	[ "$parents" = $((WANT_PARENTS + 1)) ] || die "Merge commit $commit does not have $WANT_PARENTS parent(s): a $MERGE_DO into $BASE was expected (R-14-07)"
fi
ok "PR #$PR merged ($MERGE_DO): ${commit:-unknown}"
# The shared working copy must equal origin/<base> after every merge; a stale working copy is a defect.
"$BASIC_ROOT/bin/sync.sh" "$BASE"
synced=$?
# The last step of a merge into develop (#384), also after a failed sync. The merge stands, so a failure here is only a warning. After a
# merge into main the tag is due, and a tidy with many worktrees takes minutes (#3068). Nothing else tidies then: bin/pr-automerge.sh merges the back-merge and does not.
if [ "$BASE" = main ]; then
	info "The release waits for its tag, so nothing is tidied now. Run make tidy when the tag is set"
else
	"$BASIC_ROOT/bin/git-tidy.sh" || info "Warning: PR #$PR is merged, but the local tidy did not finish; fix the cause and run make tidy"
fi
[ "$synced" = 0 ] || die "PR #$PR is merged (${commit:-unknown}), but the working copy is not synchronized with origin/$BASE; fix the cause and run make sync"
