#!/bin/bash
# Test of .gitea/scripts/ci-budget.sh (#1057): the wall clock budget guard of the pull request pipeline.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/.gitea/scripts/ci-budget.sh"

budget() {
	# No inherited run metadata, limit or failure policy may change a case; explicit arguments override the defaults.
	env -u GITHUB_API_URL -u GITHUB_RUN_ID -u GITHUB_REPOSITORY -u GITHUB_SERVER_URL -u GITHUB_TOKEN \
		CI_BUDGET_SECONDS=300 CI_BUDGET_FAIL=false CI_BUDGET_STARTED_AT="$1" CI_BUDGET_NOW="$2" \
		"${@:3}" bash "$SCRIPT" >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}

budget 2026-11-13T03:00:00+01:00 2026-11-13T03:04:30+01:00
assert_rc 0 "within the budget: exit 0"
assert_contains "$T_OUT" "within the budget of 5m 00s" "within the budget: reported"
budget 2026-11-13T03:00:00+01:00 2026-11-13T03:06:12+01:00
assert_rc 0 "over the budget: still exit 0"
assert_contains "$T_OUT" "::warning title=Pipeline budget exceeded::" "over the budget: warning annotation"
assert_contains "$T_OUT" "6m 12s" "over the budget: elapsed time"
budget 2026-11-13T03:00:00+01:00 2026-11-13T03:06:12+01:00 CI_BUDGET_FAIL=true
assert_rc 1 "over the budget with CI_BUDGET_FAIL=true: exit 1"
budget 2026-11-13T03:00:00+01:00 2026-11-13T03:04:30+01:00 CI_BUDGET_FAIL=true
assert_rc 0 "within the budget with CI_BUDGET_FAIL=true: exit 0"
budget 2026-11-13T03:00:00+01:00 2026-11-13T03:06:12+01:00 CI_BUDGET_SECONDS=900
assert_contains "$T_OUT" "within the budget of 15m 00s" "another budget"
budget "not a date" 2026-11-13T03:06:12+01:00
assert_rc 0 "unreadable start time: exit 0"
assert_contains "$T_OUT" "was not measured" "unreadable start time: said so"
budget '' ''
assert_rc 0 "no start time and no API: exit 0"
assert_contains "$T_OUT" "was not measured" "no start time: said so"
budget '' '' CI_BUDGET_FAIL=true
assert_rc 1 "no start time with CI_BUDGET_FAIL=true: exit 1, never a silent pass"
finish
