#!/bin/bash
# Posts the formal review of a Codex or agy PR as claude-bot (#463). The reviewing Claude agent reads the PR and writes the
# review text; this script does the bookkeeping with the same rules as `bin/ai-codex.sh review-pr` (R-10-17):
# round counting per work package (`Review round n · PR #p · <sha>` comment by claude-bot, safety net round 10, H3 on a blocker
# repeated in three consecutive rounds) and the exact-head rule (the review is posted for the head SHA the reviewer read, and
# only while the PR head is still that SHA).
# Usage: bin/ai-claude-review.sh review-pr <pr> <head-sha> <APPROVED|REQUEST_CHANGES> <body-file>
# Usage: bin/ai-claude-review.sh release-assignment <pr>
# The body file must contain a line `Blocker IDs: none` or `Blocker IDs: <id>@<path>, …` (finding IDs as in R-10-17); with
# APPROVED it must say `none`. Refuses PRs opened by claude-bot or with Claude-authored commits (lib/review-authors.sh).
# Exceptions (#743/#1452/#1995): verified back-merges and starter updates count only new work; verified releases into main also count the opener.
# Exit: 0 posted APPROVED, 3 posted REQUEST_CHANGES, 4 H3, 5 guard refusal, 1 error.
set -u
set -o pipefail

"$(dirname "$0")/factory-stop.sh" check || exit 7
# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"
# shellcheck source=lib/review-rounds.sh
. "$(dirname "$0")/lib/review-rounds.sh"
# shellcheck source=lib/review-authors.sh
. "$(dirname "$0")/lib/review-authors.sh"

REVIEWER_LOGIN=${CLAUDE_LOGIN:-claude-bot}
REVIEWER_TOKEN_VAR=GITEA_TOKEN

# Shared with ai-agy-review.sh. Only the dedicated entry point selects agy.
publish_review() {
	local reviewer=$1
	shift
	[ $# -eq 4 ] || { sed -n '7,8p' "$0" | sed 's/^# //' >&2; exit 1; }
	local pr=$1 sha=$2 verdict=$3 body_file=$4 pr_json head branch issue ids idline repeated text body file
	case "$pr" in '' | *[!0-9]*) die "PR number missing or not a number" ;; esac
	[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "Head SHA must be the full 40-character SHA the review was written for"
	case "$verdict" in APPROVED | REQUEST_CHANGES) ;; *) die "Verdict must be APPROVED or REQUEST_CHANGES" ;; esac
	[ -f "$body_file" ] || die "Body file '$body_file' does not exist"
	idline=$(grep -E '^Blocker IDs: ' "$body_file" | head -n 1)
	[ -n "$idline" ] || die "Body has no line 'Blocker IDs: none' or 'Blocker IDs: <id>@<path>, …'"
	[ "${idline#Blocker IDs: }" = "$(printf '%s' "${idline#Blocker IDs: }" | tr 'A-Z' 'a-z')" ] || die "Blocker IDs must be lowercase (<identifier>@<path>)"
	[ "$verdict" != APPROVED ] || [ "$idline" = 'Blocker IDs: none' ] || die "APPROVED needs 'Blocker IDs: none'"
	[ "$verdict" != REQUEST_CHANGES ] || [ "$idline" != 'Blocker IDs: none' ] || die "REQUEST_CHANGES needs at least one blocker ID"
	if [ "$reviewer" = agy ]; then
		reviewer_api GET /user | jq -e '.login == "agy-bot" and .is_admin == false' >/dev/null ||
			die_with 5 'Review token must belong to non-admin agy-bot'
	else
		[ -n "$(env_value GITEA_TOKEN)" ] || die "GITEA_TOKEN is empty (.env)"
		[ "$(env_value GITEA_TOKEN)" != "$(env_value GITEA_TOKEN_CODEX)" ] || die "GITEA_TOKEN and GITEA_TOKEN_CODEX have the same value"
		verify_review_identity
	fi
	RUN_WORK_PR=$(mktemp -d "${TMPDIR:-/tmp}/basic-review.XXXXXX") || exit 1
	trap 'rm -rf "$RUN_WORK_PR"' EXIT
	pr_json=$(reviewer_api GET "$(gitea_repo_path)/pulls/$pr") || die "PR #$pr not readable"
	[ "$(printf '%s' "$pr_json" | jq -r .state)" = open ] || die "PR #$pr is not open"
	head=$(printf '%s' "$pr_json" | jq -r .head.sha)
	branch=$(printf '%s' "$pr_json" | jq -r '.head.ref // ""')
	[ "$head" = "$sha" ] || die "Head of PR #$pr is $head, not the reviewed $sha; review the new head"
	issue=$(printf '%s' "$pr_json" | jq -r '.body // ""' | grep -oE '(Closes|Refs|Fixes) #[0-9]+' | head -n 1 | grep -oE '[0-9]+$')
	[ -n "$issue" ] || die "PR #$pr names no issue (footer Refs #<n> or Closes #<n>)"
	WORK_BASE=${AI_CODEX_WORK:-$BASIC_ROOT/.cache/ai-codex}
	REVIEW_LOCK="$WORK_BASE/review-$issue.lock"
	acquire_review_lock "$issue"
	trap 'rm -rf "$RUN_WORK_PR" "$REVIEW_LOCK"' EXIT
	if [ "$reviewer" = agy ]; then
		agy_check_source "$pr_json" "$sha"
	else
		refuse_authored "$pr" "$pr_json" "$REVIEWER_LOGIN" claude "bin/ai-codex.sh review-pr" "$RUN_WORK_PR/backmerge"
	fi
	review_round "$issue" "$pr" "$sha"
	text=$(cat "$body_file") && [ -n "$text" ] || die "Review text unavailable; no review posted"
	text="**$reviewer review · round $ROUND · $verdict**"$'\n\n'"$text"$'\n\n'"PR: #$pr"$'\n'"Head-SHA: \`$sha\`"
	file="$RUN_WORK_PR/review.md"
	printf '%s\n' "$text" >"$file" || die "Review text not written; no review posted"
	if [ "$reviewer" = Claude ] && [ -n "${AI_REVIEW_FALLBACK_FROM:-}" ]; then
		printf '\nfallback reviewer: claude because %s unavailable\n' "$AI_REVIEW_FALLBACK_FROM" >>"$file"
	fi
	body=$(review_payload "$file" "$verdict" "$sha") || die "Review text could not be masked or is empty; no review posted"
	pr_json=$(reviewer_api GET "$(gitea_repo_path)/pulls/$pr") || die "PR #$pr not readable; no review posted"
	head=$(printf '%s' "$pr_json" | jq -r .head.sha)
	[ "$head" = "$sha" ] || die "Head of PR #$pr changed ($head); no review posted"
	if [ "$reviewer" = agy ]; then
		printf '%s' "$pr_json" | jq -e --slurpfile before "$RUN_WORK_PR/pr.json" '
			.state == "open" and .base.ref == "develop" and .base.sha == $before[0].base.sha
			and .head.ref == $before[0].head.ref and .user.login == $before[0].user.login' >/dev/null ||
			die_with 5 'Review source changed before publication'
	fi
	case "$branch" in chore/*-backmerge-v* | starter/update-* | release/*)
		printf '%s' "$pr_json" | jq -e --arg branch "$branch" '.head.ref == $branch and .base.ref == (if ($branch | startswith("release/")) then "main" else "develop" end)' >/dev/null 2>&1 ||
			die_with 5 "Target or branch of merge PR #$pr changed; no review posted"
		refuse_authored "$pr" "$pr_json" "$REVIEWER_LOGIN" claude "bin/ai-codex.sh review-pr" "$RUN_WORK_PR/backmerge"
		;; esac
	"$(dirname "$0")/factory-stop.sh" check || exit 7
	reviewer_api POST "$(gitea_repo_path)/pulls/$pr/reviews" "$body" >/dev/null || die "Review for PR #$pr not posted"
	printf '%s PR #%s %s (round %s)\n' "$verdict" "$pr" "$sha" "$ROUND"
	[ "$verdict" = APPROVED ] && return 0
	# Only masked blocker IDs may reach the escalation arguments or output.
	ids=$(jq -ce '.body | split("\n") | map(select(startswith("Blocker IDs: "))) | first
		| ltrimstr("Blocker IDs: ") | split(", ") | unique' "$body") || die "Finding IDs not readable"
	repeated=$(non_converged "$ids") || die "Finding IDs not comparable"
	if [ -n "$repeated" ] || [ "$ROUND" -ge "$REVIEW_SAFETY_ROUNDS" ]; then
		escalate "$issue" "Non-convergence or safety net: blocker ${repeated:-none repeated}, round $ROUND (PR #$pr, $sha)"
		die_with 4 "H3 for #$issue (label type:decision): blocker $repeated in three consecutive rounds or round $ROUND without approve"
	fi
	exit 3
}

require_cmd jq git
if [ "${BASH_SOURCE[0]}" != "$0" ]; then return 0; fi
ROLE=${1:-}
[ $# -gt 0 ] && shift
case "$ROLE" in
# The reviewer reads this before writing the body. Publication repeats verification.
release-assignment)
	[ "$#" = 1 ] || die 'Usage: bin/ai-claude-review.sh release-assignment <pr>'
	case "$1" in '' | *[!0-9]*) die 'Invalid PR number' ;; esac
	verify_review_identity
	RUN_WORK_PR=$(mktemp -d "${TMPDIR:-/tmp}/basic-claude-release.XXXXXX") || exit 1
	trap 'rm -rf "$RUN_WORK_PR"' EXIT
	pr_json=$(reviewer_api GET "$(gitea_repo_path)/pulls/$1") || die 'PR unreadable'
	release_candidate "$pr_json" || die_with 5 'Expected release branch'
	refuse_authored "$1" "$pr_json" "$REVIEWER_LOGIN" claude "bin/ai-codex.sh review-pr" "$RUN_WORK_PR"
	cat "$RUN_WORK_PR/assignment" "$RUN_WORK_PR/release.diff" || exit 5
	;;
review-pr) publish_review Claude "$@" ;;
*) sed -n '7,8p' "$0" | sed 's/^# //' >&2; exit 1 ;;
esac
