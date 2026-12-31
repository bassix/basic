#!/bin/bash
# Publish a Gemini verdict. CI and the second approval are merge gates.
set +x
export GITEA_ENV_ONLY=1
# shellcheck source=ai-claude-review.sh
. "$(dirname "$0")/ai-claude-review.sh"
# shellcheck source=lib/review-snapshot.sh
. "$(dirname "$0")/lib/review-snapshot.sh"

agy_check_source() {
	local REPO
	REPO=$(gitea_repo_path) || exit 1
	printf '%s' "$1" >"$RUN_WORK_PR/pr.json" || exit 1
	flow_snapshot "$RUN_WORK_PR/pr.json" "$RUN_WORK_PR" || die_with 5 'Immutable review source unavailable'
	agy_eligible "$RUN_WORK_PR" "$2" || die_with 5 'Expected independent feature or fix work into develop'
	if ! agy_paths_clear "$RUN_WORK_PR/files.json"; then
		info 'Merge also requires Codex or Claude approval on this head'
	fi
}

[ "$#" = 5 ] && [ "$1" = review-pr ] || die 'Usage: bin/ai-agy-review.sh review-pr <pr> <head-sha> <APPROVED|REQUEST_CHANGES> <body-file>'
shift
REVIEWER_LOGIN=agy-bot
REVIEWER_TOKEN_VAR=GITEA_TOKEN_AGY
export GITEA_TOKEN_VAR=GITEA_TOKEN_AGY
publish_review agy "$@"
