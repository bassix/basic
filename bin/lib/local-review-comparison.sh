#!/bin/bash
# Issue-only independent comparison. The hosted gate uses its existing publisher.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
. "$here/common.sh"
. "$here/flow.sh"
. "$here/review-authors.sh"
. "$here/journal.sh"

PR=${1:-}
[[ "$PR" =~ ^[1-9][0-9]*$ ]] || die 'Expected a positive PR number'
REPO=$(gitea_repo_path)
flow_bot codex
WORK=$(mktemp -d "${TMPDIR:-/tmp}/basic-local-comparison.XXXXXXXX")
trap 'rm -rf "$WORK"' EXIT
gitea_api GET "$REPO/pulls/$PR" >"$WORK/pr.json"
flow_ready "$WORK/pr.json" && jq -e '.base.ref=="develop" and (.user.login=="codex-bot" or .user.login=="claude-bot")' "$WORK/pr.json" >/dev/null ||
	die_with 5 'Expected an open hosted-author PR into develop'
SHA=$(jq -er '.head.sha | select(test("^[0-9a-f]{40}$"))' "$WORK/pr.json") || die 'Invalid PR head'
issue=$(jq -er '[.body | split("\n")[] | capture("^(?:Closes|Fixes|Refs) #(?<n>[1-9][0-9]*)\\s*$").n] | select(length==1) | .[0]' "$WORK/pr.json") || die 'Expected one linked work issue'
author="$(flow_state_dir)/authors/$PR-$SHA.json"
jq -e --arg h "$SHA" --argjson pr "$PR" '.head==$h and .pr==$pr and (.authors|type=="array" and length>0) and
	.source_provenance=={includes_delegations:true,local_ai_contributed:false}' "$author" >/dev/null ||
	die_with 5 'Expected a trusted exact-head allocation covering all delegated source work'

publisher=claude
[ "$(jq -r .user.login "$WORK/pr.json")" != claude-bot ] || publisher=codex
flow_bot "$publisher"
flow_snapshot "$WORK/pr.json" "$WORK" || die 'Immutable PR source unavailable'
for identity in "$publisher-bot" local-ai; do
	word=$publisher
	[ "$identity" != local-ai ] || word='(local[ -]?(ai|model|agent)|ollama|gpu[ -]?runner|opencode|qwen)'
	hits=$(author_hits "$WORK/commits.json" "$identity" "$word") || die_with 5 'Source author scan failed'
	[ -z "$hits" ] || die_with 5 'Comparison requires independent source authors'
done
jq -e 'all(.[]; [.commit.author.name,.commit.author.email,.commit.committer.name,.commit.committer.email,.author.login,.committer.login] |
	all(.[]; (. // "" | test("local[- _]?(ai|model|agent)|gpu[- _]?runner|ollama|opencode|qwen";"i") | not)))' "$WORK/commits.json" >/dev/null ||
	die_with 5 'Local contributor is a source author'

# Share one per-head lock across worktrees. The OS releases it on exit or crash.
common=$(git -C "$BASIC_ROOT" rev-parse --path-format=absolute --git-common-dir)
mkdir -p "$common/../.cache/local-comparison-locks"
exec 9>>"$common/../.cache/local-comparison-locks/$PR-$SHA"
python3 -c 'import fcntl; fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)' 2>/dev/null || die 'Another comparison owns this head'

marker="Local comparison (advisory only) for PR #$PR at $SHA."
reported() {
	jq -e --arg u "$publisher-bot" --arg m "$marker" 'any(.[]; .user.login==$u and (.body | startswith($m+"\n")))' "$1" >/dev/null
}
read_criteria() {
	gitea_api GET "$REPO/issues/$issue" >"$WORK/issue.json" || return 1
	jq -e --argjson n "$issue" '.number==$n and .pull_request==null' "$WORK/issue.json" >/dev/null || return 1
	gitea_list "$REPO/issues/$issue/comments" >"$WORK/comments.json" || return 1
	python3 "$here/local-review-criteria.py" "$WORK/issue.json" "$WORK/comments.json" "$PR" "$SHA"
}
before=$(read_criteria) || die 'Cannot read the issue and discussion'
if reported "$WORK/comments.json"; then info "Comparison for this head is already on #$issue"; exit 0; fi
python3 "$here/local-review-input.py" "$WORK" "$issue"
python3 "$here/local-pr-review.py" "$WORK" "$author" "$issue" "$PR"
jq -e --arg h "$SHA" --argjson pr "$PR" --argjson i "$issue" '
	.provider=="local-ai" and .head==$h and .pr==$pr and .issue==$i and .actual_model==.requested_model and
	(.actual_model|type=="string" and length>0) and (.session|test("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")) and
	(.actual_model as $model | .review_calls | type=="array" and length>=3 and .[0].role=="plan" and .[-1].role=="verify" and
		all(.[1:-1][]; .role=="slice") and all(.[]; .model==$model and (.response_id|type=="string" and length>0)) and
		length==(map(.response_id)|unique|length))' "$WORK/execution.json" >/dev/null || die 'Incomplete local execution evidence'
journal_redact_json "$WORK/answer.json" "$WORK/verdict.json"
jq -e '(.summary|type=="string" and length>0) and
	(.verdict=="APPROVED" or .verdict=="REQUEST_CHANGES" or .verdict=="ADVISORY") and
	(.blocker_ids|type=="array" and all(.[]; type=="string"))' "$WORK/verdict.json" >/dev/null || die 'Missing local assessment'
after=$(read_criteria) || die 'Cannot recheck the issue and discussion'
if reported "$WORK/comments.json"; then info "Comparison for this head is already on #$issue"; exit 0; fi
[ "$before" = "$after" ] || die_with 5 'The issue criteria changed during comparison'
gitea_api GET "$REPO/pulls/$PR" >"$WORK/current.json"
flow_ready "$WORK/current.json" && jq -e --slurpfile p "$WORK/pr.json" '
	[.head.sha,.head.ref,.base.sha,.base.ref,.body,.user.login] ==
	($p[0] | [.head.sha,.head.ref,.base.sha,.base.ref,.body,.user.login])' "$WORK/current.json" >/dev/null ||
	die_with 5 'The PR head, target or brief changed during comparison'
{
	printf '%s\nThe independent primary reviewer owns the formal Gitea verdict.\n\n' "$marker"
	jq -r '"Local assessment: " + .verdict + "\n\n" + .summary + "\n\nBlocker IDs: " +
		(if (.blocker_ids|length)==0 then "none" else (.blocker_ids|join(", ")) end)' "$WORK/verdict.json"
	jq -r '"Local model: " + .actual_model + "\nHost run: " + .session + "\nVerified review calls: " + (.review_calls|length|tostring)' "$WORK/execution.json"
	printf 'Reviewed criteria SHA-256: %s\n' "$before"
} >"$WORK/report.raw"
journal_redact "$WORK/report.raw" "$WORK/report.md"
jq -n --rawfile b "$WORK/report.md" '{body:$b}' >"$WORK/comment.json"
gitea_api POST "$REPO/issues/$issue/comments" "$WORK/comment.json" >/dev/null
info "Local comparison for PR #$PR at $SHA posted on #$issue"
