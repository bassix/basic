#!/bin/bash
# Schedule or cancel Gitea's exact-head auto-merge (#715/#1452).
set -euo pipefail
# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/flow.sh
. "$(dirname "$0")/lib/flow.sh"
# shellcheck source=lib/review-authors.sh
. "$(dirname "$0")/lib/review-authors.sh"
CANCEL=0
if [ "${1:-}" = --cancel ]; then CANCEL=1; shift; fi
PR=${1:-}
case "$PR" in '' | *[!0-9]*) die 'Usage: bin/pr-automerge.sh [--cancel] <pr>' ;; esac
[ $# -eq 1 ] || die 'Expected one PR number'
require_cmd jq curl
model=codex
[ -n "${GITEA_TOKEN_CODEX:-}" ] || model=claude
flow_bot "$model"
REPO=$(gitea_repo_path)
if [ "$CANCEL" = 1 ]; then
	gitea_api DELETE "$REPO/pulls/$PR/merge" >/dev/null
	info "Auto-merge cancelled for PR #$PR"
	exit 0
fi
pr=$(gitea_api GET "$REPO/pulls/$PR")
printf '%s' "$pr" | jq -e '.state == "open" and .base.ref == "develop"
	and (.head.ref | test("^(feature|fix)/|^chore/[0-9]+-backmerge-v")) and .mergeable != false' >/dev/null || die 'Expected an open, conflict-free feature/fix or back-merge PR to develop'
SHA=$(printf '%s' "$pr" | jq -r .head.sha)
printf '%s' "$SHA" | grep -Eq '^[0-9a-f]{40}$' || die 'Invalid head SHA'
WORK=$(mktemp -d "${TMPDIR:-/tmp}/basic-automerge.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
printf '%s' "$pr" >"$WORK/pr.json"
flow_ready "$WORK/pr.json" || die 'Closed or Draft PR cannot schedule'
flow_snapshot "$WORK/pr.json" "$WORK" || die 'Immutable merge evidence unavailable'
commits_valid "$WORK/commits.json" || die 'No usable author metadata'
# The top level of the head must stay on its own allow-list (#1895); the head is already in the snapshot's object store.
if [ -x "$BASIC_ROOT/bin/check/tree-shape.sh" ]; then
	GIT_DIR="$WORK/objects.git" "$BASIC_ROOT/bin/check/tree-shape.sh" --rev "$SHA" >/dev/null || die 'The head adds a top-level entry that is not on bin/check/tree-shape.allow'
fi
flow_backmerge || die 'Back-merge evidence unavailable'
source_author=$(flow_source_model) || die 'Author check failed'
[ "$source_author" != mixed ] || die 'Mixed authors cannot auto-merge'
reviews=$(flow_reviews)
jq -e --arg s "$SHA" 'all(.[]; .commit_id != $s or .state != "PENDING" or .dismissed == true or .stale == true)' \
	"$WORK/current-reviews.json" >/dev/null || die 'An active pending review owns this head'
issue=$(jq -r '.body // ""' "$WORK/pr.json" | sed -nE 's/.*(Closes|Refs|Fixes) #([0-9]+).*/\2/p' | head -n 1)
holder=$(cat "${AI_CODEX_WORK:-$BASIC_ROOT/.cache/ai-codex}/review-$issue.lock/pid" 2>/dev/null || true)
case "$holder" in '' | *[!0-9]*) ;; *) if kill -0 "$holder" 2>/dev/null; then die 'An active independent review owns this issue'; fi ;; esac
# A verified back-merge needs no model review (#1554); Gitea still requires a mechanical approval.
# Every other PR keeps the approval rules; a standing REQUEST_CHANGES still blocks both.
if [ -f "$WORK/backmerge/authored.json" ]; then
	printf '%s' "$reviews" | jq -e 'all(.[]; .state != "REQUEST_CHANGES")' >/dev/null || die 'Changes requested on the back-merge'
	if ! printf '%s' "$reviews" | jq -e 'any(.[]; .state == "APPROVED")' >/dev/null; then
		info "Verified back-merge needs mechanical approval from the other bot: bin/ai-claude-review.sh review-pr $PR $SHA APPROVED <file> (evidence line: verified back-merge, CI only, #1554)"
	fi
else
	flow_approvals_valid || die 'Author approval or unverified independent execution cannot authorize auto-merge'
	printf '%s' "$reviews" | jq -e 'length > 0 and any(.[]; .state == "APPROVED")
		and all(.[]; .state != "REQUEST_CHANGES")' >/dev/null || die 'No current authorized approval on the exact head, or changes requested'
fi
if flow_mcr "$WORK/files.json"; then flow_mcr_approved || die 'MCR requires its separate designated independent approver'; fi
# Native protection remains final authority; do not queue a known red/pending head. A skipped context is a job that did
# not run for this PR (the E2E and Visual jobs on a PR to develop, #1056), not a failure, but only a context that develop
# does not require may be skipped: a skipped required context blocks. The required contexts are the lines of
# .agents/codex/ci-contexts.txt on origin/develop without the `main: ` and `optional: ` prefixes (the branch protection is
# not readable with this token; docs/ci.md lists the same nine and bin/tests/pr-automerge.test.sh keeps them equal). An
# unreadable or empty list allows no skipped context at all. At least one context must succeed.
git -C "$BASIC_ROOT" fetch -q origin '+refs/heads/develop:refs/remotes/origin/develop' 2>/dev/null || :
required=$(git -C "$BASIC_ROOT" show origin/develop:.agents/codex/ci-contexts.txt 2>/dev/null |
	grep -v -e '^main: ' -e '^optional: ' -e '^#' -e '^[[:space:]]*$' | jq -R -s -c 'split("\n") | map(select(length > 0))') || required='[]'
[ -n "$required" ] || required='[]'
gitea_commit_status "$SHA" >"$WORK/status.json" || die 'Exact-head CI is not readable'
jq -e --argjson required "$required" '.state == "success" and
	any(.statuses[]?; .status == "success") and
	all(.statuses[]; .status == "success" or (.status == "skipped" and ($required | length) > 0 and ((.context | tostring) as $c | $required | index($c) == null)))' "$WORK/status.json" >/dev/null || die 'Exact-head CI is not green'
gitea_api GET "$REPO/pulls/$PR" >"$WORK/current.json"
flow_ready "$WORK/current.json" || die 'PR closed or became Draft'
jq -e --arg s "$SHA" --slurpfile source "$WORK/source.json" --slurpfile before "$WORK/pr.json" '
	.head.ref == $before[0].head.ref and .user.login == $before[0].user.login and
	.head.sha == $s and .base.sha == $source[0].base and .mergeable != false and .base.ref == "develop"' "$WORK/current.json" >/dev/null || die 'Head, target or conflict state changed'
method=squash
if backmerge_candidate "$pr"; then
	jq -e --slurpfile old "$WORK/pr.json" '.head.ref == $old[0].head.ref' "$WORK/current.json" >/dev/null || die 'Source branch changed'
	backmerge_evidence "$PR" "$(cat "$WORK/current.json")" "$WORK/commits.json" "$WORK/backmerge" || die 'Back-merge tips changed'
	method=merge
fi

# Only feature/fix PRs reach the squash path. Verified back-merges use merge.
# Read issue text as JSON on stdin, never as part of the node command.
has_estimate() (
	cd "$BASIC_ROOT" || exit 1
	node --input-type=module -e '
		import { readFileSync } from "node:fs";
		import { declaredPoints } from "./mcr/server/metrics/velocity.mjs";
		const entries = JSON.parse(readFileSync(0, "utf8"));
		console.log(entries.some(entry => declaredPoints(entry.body).length) ? "yes" : "no");
	'
)

if [ "$method" = squash ] && ! jq -e 'any(.labels[]?; .name == "no-estimate")' "$WORK/current.json" >/dev/null; then
	estimate_issue=$(jq -er '(.body // "") | capture("(?:Closes|Refs|Fixes) #(?<number>[0-9]+)").number' "$WORK/current.json") ||
		die "PR #$PR needs an issue reference (Closes, Refs or Fixes #N) to check story points"
	require_cmd node
	gitea_api GET "$REPO/issues/$estimate_issue" >"$WORK/issue.json" || die "Cannot read issue #$estimate_issue"
	estimated=$(jq -ce --arg n "$estimate_issue" 'select((.number | tostring) == $n and .pull_request == null) | [.]' "$WORK/issue.json" | has_estimate) ||
		die "Cannot check story points on issue #$estimate_issue"
	if [ "$estimated" != yes ]; then
		gitea_list "$REPO/issues/$estimate_issue/comments" >"$WORK/comments.json" || die "Cannot read comments on issue #$estimate_issue"
		estimated=$(has_estimate <"$WORK/comments.json") || die "Cannot check comments on issue #$estimate_issue"
	fi
	[ "$estimated" = yes ] || die "Issue #$estimate_issue needs an estimate. Add a line 'Story points: N' to the issue body or a comment with a one-line reason."
fi
body="$WORK/merge.json"
jq -n --arg s "$SHA" --arg method "$method" --arg title "Merge branch 'main' into develop" \
	'{Do:$method, merge_when_checks_succeed:true, head_commit_id:$s}
	+ (if $method == "merge" then {merge_title_field:$title} else {} end)' >"$body"
if ! gitea_api POST "$REPO/pulls/$PR/merge" "$body" >/dev/null; then
	die "Gitea refused auto-merge scheduling for PR #$PR at $SHA; approval and status gates remain required"
fi
info "Auto-merge scheduled for PR #$PR at $SHA (checks must succeed)"
