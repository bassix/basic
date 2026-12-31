#!/bin/bash
# Job `backend-test` (plan/10-foundation/11-backend-init.md R-11-12): delegates to the Composer test scripts in
# backend/ on SQLite locally; CI selects server compatibility tests with DB and DATABASE_URL.
#
# Test tiers on SQLite (#1057, docs/ci.md "Backend test tiers"): BACKEND_TEST_TIER=full (default; every test) or
# critical (the PHPUnit group `critical` plus the not-critical tests of BACKEND_TEST_MODULES, for example "Mail Contact").
# .gitea/scripts/backend-tests-scope.sh decides the tier from the diff of a pull request to develop. Guards (#1064): in
# every SQLite run the group must list tests and name CriticalGroupTest (which compares the group with the list of
# critical classes), so an emptied or mistyped group cannot turn a tier green; there is no minimum count, time is the
# budget: the critical tier warns when it needs more than CRITICAL_BUDGET_SECONDS (default 180). With
# BACKEND_CRITICAL_REPORT=1 (the nightly run) the full tier also times the critical group once, to keep it in budget.
# BACKEND_TEST_PARALLEL=<workers>|auto (CI) runs every tier and every engine with ParaTest, one database per worker, and then the
# selected tests of the group `serial` (tests that start PHP processes or race on locks) in one process (#1057, #1955); unset runs
# `composer test`, one process per suite. `auto` is the CPU count, at most 8. On MariaDB and PostgreSQL bin/backend-test-databases.php
# creates the databases of the workers first; the group `serial` uses the database of DATABASE_URL.
# BACKEND_TEST_SUITES=<suite>[,<suite>…] (CI) limits every tier on SQLite to these suites of phpunit.dist.xml, so that two jobs can
# share the work (#1955). The guards of the critical group always look at the whole group. On MariaDB and PostgreSQL it takes
# Integration or Functional, the two suites that run there (#2869).
# Second configuration (plan/30-features/31-identity.md R-31-106): after its own tests on SQLite this script runs
# bin/check/backend-test-person.sh, the classes of the probe kernel once more with the customer area available. The full tier
# always does; the critical tier does when BACKEND_TEST_MODULES names Identity, Customers or CustomerAccount, the modules whose
# paths the customer area takes over.
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/resource-gate.sh"
. "$(dirname "$0")/../lib/cpu-count.sh"
person_script="$(cd "$(dirname "$0")" && pwd)/backend-test-person.sh"

[ -f "$BASIC_ROOT/backend/composer.json" ] || {
	echo "SKIP backend-test: backend/composer.json is missing"
	exit 0
}
[ -f "$BASIC_ROOT/backend/vendor/autoload.php" ] || die "backend/vendor is missing, backend-test cannot run (cd backend && composer install)"
require_cmd php composer
cd "$BASIC_ROOT/backend" || exit 1

critical_budget=${CRITICAL_BUDGET_SECONDS:-180}
suites=()
case "${BACKEND_TEST_SUITES:-}" in
'') ;;
*[!A-Za-z,]*) die "BACKEND_TEST_SUITES holds characters outside suite names" ;;
*) suites=(--testsuite "$BACKEND_TEST_SUITES") ;;
esac

# list_tests <phpunit option…> prints the tests the options select, one " - Class::method" per line. It lists as SQLite, also for a server
# engine, and without DATABASE_URL: the bootstrap refuses the address of another engine (#2869). A listing counts only when PHPUnit ended
# with 0, because a partial one would leave tests out: otherwise nothing is printed, the end of what PHPUnit said goes to the error output
# and the status is returned. Every caller ends the run on it.
list_tests() {
	local errors listed status=0
	errors=$(mktemp "${TMPDIR:-/tmp}/backend-test-list.XXXXXX") || return 1
	listed=$(env -u DATABASE_URL DB=sqlite php vendor/bin/phpunit "$@" --list-tests 2>"$errors") || status=$?
	if [ "$status" != 0 ]; then
		echo "backend-test: PHPUnit could not list the tests (exit $status):" >&2
		printf '%s\n' "$listed" | tail -n 10 >&2
		tail -n 10 "$errors" >&2
	fi
	rm -f "$errors"
	[ "$status" = 0 ] || return "$status"
	printf '%s\n' "$listed" | grep '^ - ' || true
}
# count_tests <phpunit option…> prints how many tests the options select; a listing that fails is not a count of 0.
count_tests() {
	local listed
	listed=$(list_tests "$@") || return $?
	printf '%s\n' "$listed" | grep -c . || true
}

# parallel_workers sets WORKERS from BACKEND_TEST_PARALLEL: 0 when the run is sequential.
parallel_workers() {
	case "${BACKEND_TEST_PARALLEL:-}" in
	'') WORKERS=0 ;;
	auto)
		WORKERS=$(cpu_count)
		[ "$WORKERS" -le 8 ] || WORKERS=8
		WORKERS=$(cpu_cap_workers "$WORKERS")
		;;
	*[!0-9]* | 0) die "BACKEND_TEST_PARALLEL must be auto or a number of workers" ;;
	*) WORKERS=$(cpu_cap_workers "$BACKEND_TEST_PARALLEL") ;;
	esac
}

# Fails when the group `critical` lists no test or not the guard class CriticalGroupTest.
guard_critical() {
	local listed
	listed=$(list_tests --group critical) || die "the PHPUnit group critical cannot be listed; its guard cannot run"
	[ -n "$listed" ] || die "the PHPUnit group critical lists no test; the tier would test nothing"
	printf '%s\n' "$listed" | grep -q 'Tests\\Architecture\\CriticalGroupTest::' || die "the PHPUnit group critical does not contain CriticalGroupTest; its guard rules would not run"
	echo "backend-test: group critical lists $(printf '%s\n' "$listed" | wc -l | tr -d ' ') tests, CriticalGroupTest included"
	CRITICAL_TESTS=$listed
}

# The workers leave the group `serial` out, so its list decides what runs alone afterwards. An unreadable list would drop those tests
# without a word, so it fails the run. With BACKEND_TEST_SUITES only the tests of these suites remain (tests/<Suite>/).
load_serial() {
	local wanted=${BACKEND_TEST_SUITES:-[A-Za-z]+}
	SERIAL_TESTS=$(list_tests --group serial) || die "the PHPUnit group serial cannot be listed; its tests would be left out"
	[ -n "$SERIAL_TESTS" ] || die "the PHPUnit group serial lists no test; its tests would be left out"
	SERIAL_TESTS=$(printf '%s\n' "$SERIAL_TESTS" | grep -E "^ - App\\\\Tests\\\\($(printf '%s' "$wanted" | tr ',' '|'))\\\\") || SERIAL_TESTS=''
}

# PHPUnit cannot select the intersection of two groups, so the classes of the tests that are critical and serial become a filter.
# Prints nothing when there is none.
critical_serial_filter() {
	local classes
	classes=$(printf '%s\n' "$SERIAL_TESTS" | grep -xFf <(printf '%s\n' "$CRITICAL_TESTS") | sed -E 's/^ - //; s/::.*//' | sort -u)
	[ -z "$classes" ] || printf '/^(%s)::/' "$(printf '%s\n' "$classes" | sed 's/\\/\\\\/g' | paste -sd '|' -)"
}

critical_parallel() {
	local filter
	load_serial
	filter=$(critical_serial_filter)
	echo "backend-test: critical group with $WORKERS parallel workers, then its serial tests"
	DB=sqlite composer test:critical:parallel -- -p "$WORKERS" ${suites[@]+"${suites[@]}"} || return $?
	[ -z "$filter" ] || DB=sqlite composer test:serial -- ${suites[@]+"${suites[@]}"} --filter "$filter"
}

# Runs the critical group and reports its runtime against the budget.
run_critical() {
	resource_gate "PHPUnit critical" || return 1
	local start=$SECONDS rc=0 secs
	if [ "$WORKERS" -gt 1 ]; then critical_parallel || rc=$?; else DB=sqlite composer test:critical ${suites[@]+-- "${suites[@]}"} || rc=$?; fi
	secs=$((SECONDS - start))
	echo "backend-test: critical group took ${secs}s (budget ${critical_budget}s)"
	[ "$secs" -le "$critical_budget" ] || echo "::warning::the critical backend tests took ${secs}s, over the budget of ${critical_budget}s; move tests out of the group or parallelise"
	return "$rc"
}

# Runs the not-critical tests of the modules named in BACKEND_TEST_MODULES (namespace App\Tests\<Suite>\<Module>).
run_modules() {
	local modules=${BACKEND_TEST_MODULES:-} alternatives filter n serial
	[ -n "$modules" ] || return 0
	case "$modules" in
	*[!A-Za-z\ ]*) die "BACKEND_TEST_MODULES holds characters outside module names" ;;
	esac
	alternatives=$(echo $modules | tr ' ' '|')
	filter="/^App\\\\Tests\\\\(Unit|Integration|Functional)\\\\($alternatives)\\\\/"
	n=$(count_tests ${suites[@]+"${suites[@]}"} --exclude-group critical --filter "$filter") || die "the tests of module(s) $modules cannot be listed"
	if [ "$n" -eq 0 ]; then
		echo "backend-test: module(s) $modules have no tests outside the group critical"
		return 0
	fi
	echo "backend-test: $n further tests of module(s) $modules"
	resource_gate "PHPUnit modules" || return 1
	if [ "$WORKERS" -le 1 ]; then
		DB=sqlite composer test:modules -- ${suites[@]+"${suites[@]}"} --filter "$filter"
		return $?
	fi
	serial=$(printf '%s\n' "$SERIAL_TESTS" | grep -vxFf <(printf '%s\n' "$CRITICAL_TESTS") | grep -cE "^ - App\\\\Tests\\\\(Unit|Integration|Functional)\\\\($alternatives)\\\\")
	[ "$serial" -ge "$n" ] || DB=sqlite composer test:modules:parallel -- -p "$WORKERS" ${suites[@]+"${suites[@]}"} --filter "$filter" || return $?
	[ "$serial" -eq 0 ] || DB=sqlite composer test:modules:serial -- ${suites[@]+"${suites[@]}"} --filter "$filter"
}

# Every test, once: sequential suite processes, or parallel workers plus the unchanged serial group.
run_full() {
	if [ "$WORKERS" = 0 ]; then
		resource_gate "PHPUnit full" && DB=sqlite composer test ${suites[@]+-- "${suites[@]}"}
		return $?
	fi
	load_serial
	echo "backend-test: $WORKERS parallel workers, then the serial group"
	resource_gate "ParaTest" || return 1
	DB=sqlite composer test:parallel -- -p "$WORKERS" ${suites[@]+"${suites[@]}"} || return $?
	if [ -z "$SERIAL_TESTS" ]; then
		echo "backend-test: the suites $BACKEND_TEST_SUITES hold no test of the serial group"
		return 0
	fi
	resource_gate "PHPUnit serial" || return 1
	DB=sqlite composer test:serial ${suites[@]+-- "${suites[@]}"}
}

# The integration and functional suites on MariaDB or PostgreSQL. The composer scripts name both, so a part leaves the other one out.
run_compat() {
	local other=() wanted=${BACKEND_TEST_SUITES:-}
	case "$wanted" in
	'' | Integration,Functional | Functional,Integration) wanted='' ;;
	Integration) other=(--exclude-testsuite Functional) ;;
	Functional) other=(--exclude-testsuite Integration) ;;
	*) die "BACKEND_TEST_SUITES on $DB takes Integration or Functional" ;;
	esac
	if [ "$WORKERS" = 0 ]; then
		resource_gate "PHPUnit compatibility" && composer test:compat ${wanted:+-- --testsuite "$wanted"}
		return $?
	fi
	# A part may hold no serial test, and PHPUnit fails on an empty run: the list is asked before.
	[ -z "$wanted" ] || load_serial
	echo "backend-test: $WORKERS parallel workers on $DB, then the serial group"
	resource_gate "ParaTest compatibility" || return 1
	php "$BASIC_ROOT/bin/backend-test-databases.php" "$WORKERS" || return 1
	composer test:compat:parallel -- -p "$WORKERS" ${other[@]+"${other[@]}"} || return $?
	if [ -n "$wanted" ] && [ -z "$SERIAL_TESTS" ]; then
		echo "backend-test: the suites $wanted hold no test of the serial group"
		return 0
	fi
	resource_gate "PHPUnit serial compatibility" || return 1
	composer test:compat:serial ${other[@]+-- "${other[@]}"}
}

# The second configuration; see the head of this file for when it runs.
run_person() {
	case "${BACKEND_TEST_TIER:-full}" in
	critical)
		case " ${BACKEND_TEST_MODULES:-} " in
		*' Identity '* | *' Customers '* | *' CustomerAccount '*) ;;
		*) return 0 ;;
		esac
		;;
	esac
	DB=sqlite bash "$person_script"
}

parallel_workers
CRITICAL_TESTS='' SERIAL_TESTS=''
case "${DB:-sqlite}" in
sqlite | '')
	case "${BACKEND_TEST_TIER:-full}" in
	full)
		guard_critical || exit 1
		run_full || exit $?
		run_person || exit $?
		[ "${BACKEND_CRITICAL_REPORT:-}" != 1 ] || run_critical
		;;
	critical)
		guard_critical || exit 1
		run_critical || exit $?
		run_modules || exit $?
		run_person
		;;
	*) die "Unknown BACKEND_TEST_TIER, expected full or critical" ;;
	esac
	;;
mariadb | postgres)
	[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is required for server database tests"
	run_compat
	;;
*) die "Unknown DB, expected sqlite, mariadb or postgres" ;;
esac
