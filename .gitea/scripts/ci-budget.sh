#!/bin/bash
# Budget guard of the pull request pipeline (#1057, docs/ci.md "Budget guard"): reports the wall clock of the run.
# Usage: .gitea/scripts/ci-budget.sh
# Environment: GITHUB_TOKEN, GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID (the run is read from the Gitea API);
# CI_BUDGET_SECONDS (default 300, the five minutes of #1056); CI_BUDGET_FAIL=true exits 1 when the budget is exceeded.
# Tests: CI_BUDGET_STARTED_AT (an ISO 8601 time) replaces the API call, CI_BUDGET_NOW (the same format) replaces the clock.
#
# It prints a `::warning::` annotation when the run took longer than the budget and never fails otherwise: queue time on
# the shared runners and a re-run make a hard failure unreliable. A start time that cannot be read is reported with the
# HTTP status (never the body or the token) and ignored (exit 0), but fails with CI_BUDGET_FAIL=true: never a silent pass. Needs python3 to parse the time (no GNU date on macOS).
set -u

budget=${CI_BUDGET_SECONDS:-300}
started=${CI_BUDGET_STARTED_AT:-}
if [ -z "$started" ]; then
	repo=${GITHUB_REPOSITORY:-}
	run=${GITHUB_RUN_ID:-}
	server=${GITHUB_SERVER_URL:-}
	status=none
	# GITHUB_API_URL first, then the Gitea default below the server URL; the HTTP status of each try goes to the warning.
	for api in "${GITHUB_API_URL:-}" "${server%/}/api/v1"; do
		[ -n "$api" ] && [ -n "$repo" ] && [ -n "$run" ] || continue
		body=$(mktemp) || continue
		code=$(curl --silent --max-time 20 --retry 2 -o "$body" -w '%{http_code}' -H "Authorization: token ${GITHUB_TOKEN:-}" \
			"${api%/}/repos/$repo/actions/runs/$run" 2>/dev/null) || code=curl-failed
		status="$status ${code}"
		started=$(sed -n 's/.*"started_at":"\([^"]*\)".*/\1/p' "$body" | head -n 1)
		rm -f "$body"
		[ -z "$started" ] || break
	done
fi
if [ -z "$started" ]; then
	echo "::warning title=Pipeline budget::The start of the run could not be read (HTTP status:${status:- none}); the wall clock was not measured."
	[ "${CI_BUDGET_FAIL:-}" != true ] || exit 1
	exit 0
fi
epoch() { python3 -c 'import sys; from datetime import datetime; print(int(datetime.fromisoformat(sys.argv[1].replace("Z", "+00:00")).timestamp()))' "$1" 2>/dev/null; }
begin=$(epoch "$started") || begin=''
if [ -z "$begin" ]; then
	echo "::warning title=Pipeline budget::The start time '$started' is not a date; the wall clock was not measured."
	[ "${CI_BUDGET_FAIL:-}" != true ] || exit 1
	exit 0
fi
now=${CI_BUDGET_NOW:-}
if [ -n "$now" ]; then now=$(epoch "$now"); else now=$(date +%s); fi
elapsed=$((now - begin))
text=$(printf '%dm %02ds' $((elapsed / 60)) $((elapsed % 60)))
limit=$(printf '%dm %02ds' $((budget / 60)) $((budget % 60)))
if [ "$elapsed" -le "$budget" ]; then
	echo "budget: the run took $text, within the budget of $limit"
	exit 0
fi
echo "::warning title=Pipeline budget exceeded::The PR pipeline took $text of wall clock; the budget is $limit (issue 1056). Find the slowest job and refactor it, see docs/ci.md."
[ "${CI_BUDGET_FAIL:-}" != true ] || exit 1
exit 0
