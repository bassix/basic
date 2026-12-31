#!/bin/bash
# Database dispatch and failure propagation without Composer dependencies or running database servers.
set -u
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR/workspace" BACKEND_CALLS="$T_DIR/calls"
mkdir -p "$BASIC_ROOT/backend/vendor" "$T_DIR/stubs" "$BASIC_ROOT/backend/tests/Functional/Identity"
printf '{}\n' >"$BASIC_ROOT/backend/composer.json"
# One class of the probe kernel, for the second configuration (bin/check/backend-test-person.sh).
printf 'return new ProbeKernel();\n' >"$BASIC_ROOT/backend/tests/Functional/Identity/BothTest.php"
touch "$BASIC_ROOT/backend/vendor/autoload.php"
cat >"$T_DIR/stubs/composer" <<'STUB'
#!/bin/bash
printf '%s\n' "$PWD" "DB=$DB" "$@" >"$BACKEND_CALLS"
printf '%s\n' "$*" >>"$BACKEND_CALLS.all"
[ -z "${COMPOSER_FAIL_ON:-}" ] || [ "$1" = "$COMPOSER_FAIL_ON" ] || exit 0
exit "${COMPOSER_EXIT:-0}"
STUB
# php stub: `phpunit … --list-tests` lists $LISTED tests (default 2000), or $LISTED_FILTERED for a --filter call. The group serial
# holds one critical class and one that is not, and $LISTED_SERIAL tests of the module Mail; $NO_SERIAL empties its list.
# The second configuration calls `phpunit tests/…` with TEST_CUSTOMER_MODEL=person and ends with $PERSON_EXIT.
cat >"$T_DIR/stubs/php" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >>"$BACKEND_PHP_CALLS"
case "$*" in
*backend-test-databases.php*) exit "${DATABASES_EXIT:-0}" ;;
vendor/bin/phpunit\ tests/*) [ "${TEST_CUSTOMER_MODEL:-}" = person ] && exit "${PERSON_EXIT:-0}" || exit 9 ;;
esac
# A listing is refused as by the real bootstrap when DATABASE_URL names another engine than DB; $LIST_BROKEN stands for any other failure.
case "$*" in
*--list-tests*)
  case "${DB:-}:${DATABASE_URL-unset}" in
  sqlite:unset | sqlite:sqlite:*) ;;
  sqlite:*) echo 'DATABASE_URL does not match DB=sqlite'; exit 2 ;;
  esac
  # $LIST_PARTIAL names the call (critical, serial or filter) that prints one test and then ends with 2.
  case "${LIST_PARTIAL:-}:$*" in
  critical:*--filter*) ;;
  critical:*--group\ critical*) echo ' - App\Tests\Architecture\CriticalGroupTest::testOne'; echo 'the reason of PHPUnit' >&2; exit 2 ;;
  serial:*--group\ serial* | filter:*--filter*) echo ' - App\Tests\Integration\Fake\RaceTest::testOne'; echo 'the reason of PHPUnit' >&2; exit 2 ;;
  esac
  [ -z "${LIST_BROKEN:-}" ] || { echo 'Error in bootstrap script: the reason of PHPUnit' >&2; exit 2; }
  ;;
esac
case "$*" in
*--group\ serial*--list-tests*)
  [ -z "${NO_SERIAL:-}" ] || exit 0
  i=0
  while [ "$i" -lt "${LISTED_SERIAL:-0}" ]; do echo " - App\Tests\Integration\Mail\RaceTest::test$i"; i=$((i + 1)); done
  echo ' - App\Tests\Unit\Fake::test1'
  echo ' - App\Tests\Integration\Fake\RaceTest::testNotCritical'
  ;;
*--list-tests*)
  n=${LISTED:-2000}
  case "$*" in *--filter*) n=${LISTED_FILTERED:-5} ;; esac
  echo 'Available tests:'
  i=0
  while [ "$i" -lt "$n" ]; do echo " - App\Tests\Unit\Fake::test$i"; i=$((i + 1)); done
  [ -n "${NO_GUARD_CLASS:-}" ] || case "$*" in *--filter*) ;; *) echo ' - App\Tests\Architecture\CriticalGroupTest::testEveryUnitTestClassIsCritical' ;; esac
  ;;
esac
exit 0
STUB
export BACKEND_PHP_CALLS="$T_DIR/php-calls"
chmod +x "$T_DIR/stubs/composer" "$T_DIR/stubs/php"
export PATH="$T_DIR/stubs:$PATH"
unset DB DATABASE_URL
run bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'unset DB keeps the local test script'
assert_contains "$BACKEND_CALLS" 'DB=sqlite' 'local tests select SQLite'
assert_contains "$BACKEND_CALLS" "$(cd "$BASIC_ROOT/backend" && pwd)" 'Composer runs in backend'
assert_eq test "$(tail -n 1 "$BACKEND_CALLS")" 'local Composer script'
for db in sqlite mariadb postgres; do
  run env DB="$db" DATABASE_URL=test-placeholder bash "$T_ROOT/bin/check/backend-test.sh"
  assert_rc 0 "$db is accepted"
  assert_contains "$BACKEND_CALLS" "DB=$db" "$db reaches Composer"
  script=test:compat
  [ "$db" != sqlite ] || script=test
  assert_eq "$script" "$(tail -n 1 "$BACKEND_CALLS")" "$db selects the correct suite"
done
run env DB=mariadb bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'server tests require DATABASE_URL'
run env DB=unknown bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'unknown engines are refused'
run env DB=postgres DATABASE_URL=test-placeholder COMPOSER_EXIT=7 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 7 'a failed compatibility suite stays red'

echo '# test tiers (#1057)'
run env BACKEND_TEST_TIER=critical bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'the critical tier runs'
assert_eq test:critical "$(tail -n 1 "$BACKEND_CALLS")" 'the critical tier runs the critical group only'
run env BACKEND_TEST_TIER=critical LISTED=0 NO_GUARD_CLASS=1 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'an empty critical group fails the tier'
assert_contains "$T_ERR" 'lists no test' 'the failure says the group is empty'
run env BACKEND_TEST_TIER=full LISTED=0 NO_GUARD_CLASS=1 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'an empty critical group fails the full tier too'
run env BACKEND_TEST_TIER=critical LISTED=5 NO_GUARD_CLASS=1 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'a critical group without CriticalGroupTest fails the tier'
assert_contains "$T_ERR" 'does not contain CriticalGroupTest' 'the failure names the guard class'
run env BACKEND_TEST_TIER=critical LISTED=1 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'there is no minimum count: a small group with the guard class passes'
run env BACKEND_TEST_TIER=critical BACKEND_TEST_MODULES='Mail Contact' bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'the critical tier with modules runs'
assert_eq 'test:modules -- --filter /^App\\Tests\\(Unit|Integration|Functional)\\(Mail|Contact)\\/' "$(tail -n 4 "$BACKEND_CALLS" | tr '\n' ' ' | sed 's/ $//')" 'the modules become one namespace filter'
run env BACKEND_TEST_TIER=critical BACKEND_TEST_MODULES='Mail' LISTED_FILTERED=0 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'a module without further tests is not an error'
assert_eq test:critical "$(tail -n 1 "$BACKEND_CALLS")" 'and runs nothing beyond the critical group'
run env BACKEND_TEST_TIER=critical BACKEND_TEST_MODULES='Mail;id' bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'module names with shell characters are refused'
run env BACKEND_TEST_TIER=everything bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'an unknown tier is refused'
run env BACKEND_TEST_TIER=full BACKEND_CRITICAL_REPORT=1 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'the nightly full run also times the critical group'
assert_eq test:critical "$(tail -n 1 "$BACKEND_CALLS")" 'the critical timing runs last'
assert_contains "$T_OUT" 'critical group took' 'the runtime is reported'
run env BACKEND_TEST_TIER=full COMPOSER_EXIT=2 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 2 'a red sequential full run stays red'
run env BACKEND_TEST_TIER=full BACKEND_CRITICAL_REPORT=1 COMPOSER_EXIT=2 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 2 'the nightly report never hides a failed full run'
assert_eq test "$(tail -n 1 "$BACKEND_CALLS")" 'the report keeps the existing stop-after-full-failure behavior'
run env BACKEND_TEST_TIER=critical BACKEND_TEST_MODULES=Mail COMPOSER_EXIT=2 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 2 'a red critical group stays red with modules selected'
assert_eq test:critical "$(tail -n 1 "$BACKEND_CALLS")" 'module selection cannot overwrite a failed critical group'
run env BACKEND_TEST_PARALLEL=3 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'the parallel full run works'
assert_eq test:serial "$(tail -n 1 "$BACKEND_CALLS")" 'the serial group runs after the parallel workers'
run env BACKEND_TEST_PARALLEL=3 COMPOSER_EXIT=5 bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 5 'a red parallel run stays red'
export CPU_CGROUP_ROOT="$T_DIR/cgroup" CPU_PROC_CGROUP="$T_DIR/proc-cgroup"
mkdir -p "$CPU_CGROUP_ROOT"
: >"$CPU_PROC_CGROUP"
printf '200000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
run env BACKEND_TEST_PARALLEL=auto bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 0 'auto picks the worker count'
assert_contains "$T_OUT" '2 parallel workers' 'ParaTest auto respects the container quota'
run env BACKEND_TEST_PARALLEL=12 bash "$T_ROOT/bin/check/backend-test.sh"
assert_contains "$T_OUT" '2 parallel workers' 'an explicit ParaTest pool is capped too'
run env BACKEND_TEST_PARALLEL='3;id' bash "$T_ROOT/bin/check/backend-test.sh"
assert_rc 1 'a malformed worker count is refused'

echo '# workers on every tier and engine (#1955)'
printf '400000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
calls() { # calls <env…>: the Composer calls of one run, one per line
	: >"$BACKEND_CALLS.all"
	: >"$BACKEND_PHP_CALLS"
	run env "$@" bash "$T_ROOT/bin/check/backend-test.sh"
}
for db in mariadb postgres; do
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto
	assert_rc 0 "$db runs with workers"
	assert_eq $'test:compat:parallel -- -p 4\ntest:compat:serial' "$(cat "$BACKEND_CALLS.all")" "$db: the workers, then the serial group"
	assert_eq "$BASIC_ROOT/bin/backend-test-databases.php 4" "$(cat "$BACKEND_PHP_CALLS")" "$db: one database per worker is created first"
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto DATABASES_EXIT=1
	assert_rc 1 "$db: without the databases of the workers the run fails"
	assert_eq '' "$(cat "$BACKEND_CALLS.all")" "$db: and no test starts"
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto COMPOSER_EXIT=2 COMPOSER_FAIL_ON=test:compat:parallel
	assert_rc 2 "$db: red workers stay red"
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto COMPOSER_EXIT=2 COMPOSER_FAIL_ON=test:compat:serial
	assert_rc 2 "$db: a red serial group stays red"
	calls DB=$db DATABASE_URL=test-placeholder
	assert_eq test:compat "$(cat "$BACKEND_CALLS.all")" "$db: without workers one process per suite, as before"
	assert_eq '' "$(cat "$BACKEND_PHP_CALLS")" "$db: and no database is created"
done
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto
assert_rc 0 'the critical tier runs with workers'
assert_eq 'test:critical:parallel -- -p 4
test:serial -- --filter /^(App\\Tests\\Unit\\Fake)::/' "$(cat "$BACKEND_CALLS.all")" 'the workers leave the serial group out; its critical classes follow alone, the others do not run'
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto LISTED=1
assert_eq 'test:critical:parallel -- -p 4' "$(cat "$BACKEND_CALLS.all")" 'no critical test is serial: no second process'
for fail in test:critical:parallel test:serial; do
	calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto COMPOSER_EXIT=2 COMPOSER_FAIL_ON=$fail
	assert_rc 2 "critical tier: a red $fail stays red"
	assert_contains "$T_OUT" 'critical group took' "critical tier: the time is reported although $fail is red"
done
filter='/^App\\Tests\\(Unit|Integration|Functional)\\(Mail)\\/'
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto LISTED=1 BACKEND_TEST_MODULES=Mail LISTED_FILTERED=9 LISTED_SERIAL=3
assert_eq "test:critical:parallel -- -p 4
test:modules:parallel -- -p 4 --filter $filter
test:modules:serial -- --filter $filter" "$(cat "$BACKEND_CALLS.all")" 'the tests of a module: workers, then its serial ones'
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto LISTED=1 BACKEND_TEST_MODULES=Mail LISTED_FILTERED=9
assert_not_contains "$BACKEND_CALLS.all" 'test:modules:serial' 'a module without serial tests starts no second process'
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto LISTED=1 BACKEND_TEST_MODULES=Mail LISTED_FILTERED=3 LISTED_SERIAL=3
assert_not_contains "$BACKEND_CALLS.all" 'test:modules:parallel' 'a module with serial tests only starts no workers, which would find nothing and fail'
for fail in test:modules:parallel test:modules:serial; do
	calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto LISTED=1 BACKEND_TEST_MODULES=Mail LISTED_FILTERED=9 LISTED_SERIAL=3 COMPOSER_EXIT=2 COMPOSER_FAIL_ON=$fail
	assert_rc 2 "a red $fail stays red"
done

calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto NO_SERIAL=1
assert_rc 1 'an empty group serial fails the run instead of dropping its tests'
assert_contains "$T_ERR" 'group serial lists no test' 'and the reason is named'

echo '# a worker does not live for the whole run (#2511)'
commands=$(grep -c 'vendor/bin/paratest ' "$T_ROOT/backend/composer.json")
assert_eq 4 "$commands" 'four commands start ParaTest'
assert_eq "$commands" "$(grep -c 'vendor/bin/paratest --max-batch-size=40 ' "$T_ROOT/backend/composer.json")" 'each starts its workers anew before their memory is used up, also with two workers'

echo '# some suites only: two jobs share the work (#1955)'
calls BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Unit,Integration
assert_eq 'test:parallel -- -p 4 --testsuite Unit,Integration
test:serial -- --testsuite Unit,Integration' "$(cat "$BACKEND_CALLS.all")" 'the full tier keeps to the suites, in the workers and in the serial group'
assert_eq 'vendor/bin/phpunit --group critical --list-tests
vendor/bin/phpunit --group serial --list-tests' "$(cat "$BACKEND_PHP_CALLS")" 'both groups are listed as a whole'
calls BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Functional
assert_rc 0 'suites without a serial test are green'
assert_eq 'test:parallel -- -p 4 --testsuite Functional' "$(cat "$BACKEND_CALLS.all")" 'and start no second process, which would find nothing and fail'
assert_contains "$T_OUT" 'the suites Functional hold no test of the serial group' 'the log says so'
calls BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Functional NO_SERIAL=1
assert_rc 1 'an empty group serial also fails the full tier'
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Unit,Integration BACKEND_TEST_MODULES=Mail LISTED_FILTERED=9 LISTED_SERIAL=3
assert_eq "test:critical:parallel -- -p 4 --testsuite Unit,Integration
test:serial -- --testsuite Unit,Integration --filter /^(App\\\\Tests\\\\Unit\\\\Fake)::/
test:modules:parallel -- -p 4 --testsuite Unit,Integration --filter $filter
test:modules:serial -- --testsuite Unit,Integration --filter $filter" "$(cat "$BACKEND_CALLS.all")" 'the critical tier and its modules keep to the suites'
assert_eq 3 "$(grep -c -- '--list-tests' "$BACKEND_PHP_CALLS")" 'three listings: critical, serial and the tests of the module'
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Functional BACKEND_TEST_MODULES=Mail LISTED_FILTERED=9 LISTED_SERIAL=3
assert_eq "test:critical:parallel -- -p 4 --testsuite Functional
test:modules:parallel -- -p 4 --testsuite Functional --filter $filter" "$(cat "$BACKEND_CALLS.all")" 'serial tests of other suites stay with the other job'
calls BACKEND_TEST_SUITES=Functional
assert_eq 'test -- --testsuite Functional' "$(cat "$BACKEND_CALLS.all")" 'without workers the suites are passed on as well'
calls BACKEND_TEST_SUITES='Unit;id'
assert_rc 1 'suite names with shell characters are refused'

echo '# a server engine in two parts (#2869): the suite Functional, and the suite Integration'
for db in mariadb postgres; do
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Integration
	assert_rc 0 "$db: the part Integration"
	assert_eq $'test:compat:parallel -- -p 4 --exclude-testsuite Functional\ntest:compat:serial -- --exclude-testsuite Functional' "$(cat "$BACKEND_CALLS.all")" "$db: its workers, then its serial tests"
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Functional
	assert_rc 0 "$db: the part Functional"
	assert_eq 'test:compat:parallel -- -p 4 --exclude-testsuite Integration' "$(cat "$BACKEND_CALLS.all")" "$db: a part without a serial test starts no second process, which would find nothing and fail"
	assert_contains "$T_OUT" 'the suites Functional hold no test of the serial group' "$db: the log says so"
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Functional NO_SERIAL=1
	assert_rc 1 "$db: an unreadable group serial fails the part"
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_SUITES=Functional
	assert_eq 'test:compat -- --testsuite Functional' "$(cat "$BACKEND_CALLS.all")" "$db: without workers the suite is passed on"
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Unit,Integration
	assert_rc 1 "$db: a suite that does not run on a server engine is refused"
	assert_eq '' "$(cat "$BACKEND_CALLS.all")" "$db: and no test starts"
done

for db in sqlite mariadb; do
	calls DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_PARALLEL=auto BACKEND_TEST_SUITES=Integration LIST_BROKEN=1
	assert_rc 1 "$db: a listing that PHPUnit cannot make fails the run"
	assert_contains "$T_ERR" 'the reason of PHPUnit' "$db: and what PHPUnit said is not lost"
done

echo '# a listing counts only when PHPUnit ended with 0 (#2869)'
partial() { # partial <caller> <label> <env…>: its listing prints one test and ends with 2
	local caller=$1 label=$2
	shift 2
	calls "$@" BACKEND_TEST_PARALLEL=auto LIST_PARTIAL="$caller"
	assert_rc 1 "$label: a partial listing fails the run"
	assert_contains "$T_ERR" 'the reason of PHPUnit' "$label: and what PHPUnit said is printed"
	assert_contains "$T_ERR" 'cannot be listed' "$label: and the caller ends the run"
	assert_eq '' "$(cat "$BACKEND_CALLS.all")" "$label: and no test starts"
}
for db in mariadb postgres; do
	for suite in Functional Integration; do
		partial serial "$db $suite, serial group" DB=$db DATABASE_URL=test-placeholder BACKEND_TEST_SUITES=$suite
	done
done
partial serial 'sqlite full, serial group' DB=sqlite
partial serial 'sqlite critical, serial group' BACKEND_TEST_TIER=critical
partial critical 'the guard of the critical group' BACKEND_TEST_TIER=full
calls BACKEND_TEST_TIER=critical BACKEND_TEST_PARALLEL=auto BACKEND_TEST_MODULES=Mail LIST_PARTIAL=filter
assert_rc 1 'count of the module tests: a partial listing fails the run'
assert_contains "$T_ERR" 'cannot be listed' 'count of the module tests: and the caller ends the run'
assert_not_contains "$BACKEND_CALLS.all" 'test:modules' 'count of the module tests: and no module test starts'

echo '# the second configuration: the classes of the probe kernel with the customer area available (R-31-106)'
person='vendor/bin/phpunit tests/Functional/Identity/BothTest.php'
calls
assert_rc 0 'the full tier is green with its second configuration'
assert_eq "$person" "$(tail -n 1 "$BACKEND_PHP_CALLS")" 'the full tier runs the second configuration after its own tests'
calls PERSON_EXIT=3
assert_rc 3 'a red second configuration stays red'
calls COMPOSER_EXIT=2
assert_not_contains "$BACKEND_PHP_CALLS" "$person" 'red tests of the first configuration end the run before the second'
calls BACKEND_TEST_TIER=critical
assert_not_contains "$BACKEND_PHP_CALLS" "$person" 'the critical tier leaves the second configuration out'
for module in Identity Customers CustomerAccount; do
	calls BACKEND_TEST_TIER=critical BACKEND_TEST_MODULES="Mail $module" LISTED_FILTERED=9
	assert_eq "$person" "$(tail -n 1 "$BACKEND_PHP_CALLS")" "the critical tier runs it for a change in $module"
done
calls BACKEND_TEST_TIER=critical BACKEND_TEST_MODULES=Identity LISTED_FILTERED=9 PERSON_EXIT=3
assert_rc 3 'and a red one stays red there too'
calls BACKEND_TEST_TIER=critical BACKEND_TEST_MODULES=Identity LISTED_FILTERED=9 COMPOSER_EXIT=2 COMPOSER_FAIL_ON=test:modules
assert_rc 2 'red tests of a module are not hidden by a green second configuration'
calls BACKEND_TEST_SUITES=Functional
assert_eq "$person" "$(tail -n 1 "$BACKEND_PHP_CALLS")" 'the job of the suite Functional runs the classes of that suite'
calls BACKEND_TEST_SUITES=Unit,Integration
assert_rc 0 'the job of the other suites is green without a class of the probe kernel'
assert_not_contains "$BACKEND_PHP_CALLS" "$person" 'and runs none of the other job'
assert_contains "$T_OUT" 'hold no class of the probe kernel' 'the log says so'
for db in mariadb postgres; do
	calls DB=$db DATABASE_URL=test-placeholder
	assert_not_contains "$BACKEND_PHP_CALLS" "$person" "$db: the second configuration runs on SQLite only"
done

echo '# the databases of the workers: statements only, no server'
real_php=$(PATH=${PATH#*:} command -v php) || real_php=''
if [ -n "$real_php" ]; then
	statements() { run env "$@" "$real_php" "$T_ROOT/bin/backend-test-databases.php" 2 --print; }
	statements DB=mariadb DATABASE_URL='mysql://basic:geheim-canary@10.0.0.7:3306/basic_test?charset=utf8mb4' CI=true
	assert_rc 0 'MariaDB: statements'
	assert_eq "-- mysql:host=10.0.0.7;port=3306;dbname=basic_test as basic
DROP DATABASE IF EXISTS \`basic_test_1\`
CREATE DATABASE \`basic_test_1\`
DROP DATABASE IF EXISTS \`basic_test_2\`
CREATE DATABASE \`basic_test_2\`" "$(cat "$T_OUT")" 'MariaDB: two databases, with the account of the address and without a grant'
	assert_contains "$T_ROOT/bin/backend-test-databases.php" "new PDO(\$dsn, \$server['user'], \$server['password']" 'the connection uses the server and the account that --print shows'
	assert_not_contains "$T_ROOT/bin/backend-test-databases.php" "'root'" 'no other account is used'
	assert_not_contains "$T_OUT" 'GLOBAL' 'MariaDB: no server-wide statement, even with CI=true'
	statements DB=postgres DATABASE_URL='postgresql://basic:geheim-canary@10.0.0.7:5432/basic_test' CI=true
	assert_contains "$T_OUT" 'CREATE DATABASE "basic_test_2"' 'PostgreSQL: the databases'
	assert_eq 0 "$(grep -cvE '^(-- pgsql:host=10\.0\.0\.7;port=5432;dbname=basic_test as basic|(DROP DATABASE IF EXISTS|CREATE DATABASE) "basic_test_[12]")$' "$T_OUT")" 'PostgreSQL: no server-wide statement, even with CI=true'
	for url in 'mysql://basic:geheim-canary@db:3306/basic' 'mysql://basic:geheim-canary@db:3306/basic_test_1' 'mysql://basic:geheim-canary@db:3306/x`;_test' 'mysql://ba`sic:geheim-canary@db:3306/basic_test' 'sqlite:///var/test.db' 'postgresql://basic:geheim-canary@db:5432/basic_test' \
		'mysql://basic:geheim-canary@db:3306//basic_test' 'mysql://basic:geheim-canary@db:3306/basic_test/' 'mysql://basic:geheim-canary@db:3306/basic_test#x' \
		'mysql://basic:geheim-canary@localhost:13306/basic_test' 'mysql://basic:geheim-canary@db:0/basic_test' 'mysql://basic:geheim-canary@db:65536/basic_test' 'mysql://basic:geheim-canary@db:99999/basic_test' \
		'mysql://basic:geheim-canary@db:3306/basic_test?dbname=other' 'mysql://basic:geheim-canary@db:3306/basic_test?charset=utf8mb4&host=other' 'mysql://basic:geheim-canary@db:3306/basic_test?%64bname=other' \
		$'mysql://basic:geheim-canary@db:3306/basic\t_test' $'mysql://basic:geheim-canary@db:3306/basic_test\n' $'mysql://basic:geheim-canary@db:3306/basic_test?charset=\x01'; do
		statements DB=mariadb DATABASE_URL="$url"
		assert_rc 1 "refused: $(printf '%q' "${url#*@}")"
		assert_eq '' "$(cat "$T_OUT")" 'a refused address gives no statement, so no DROP'
		assert_not_contains "$T_ERR" 'geheim-canary' 'the password is not printed'
	done
	statements DB=mariadb DATABASE_URL='mysql://basic:geheim-canary@db:65535/basic_test'
	assert_rc 0 'the highest port is accepted'
	# a mistyped option ends before any connection: without --print the script drops databases
	for arguments in '2 --dry-run' '2 --prnt' '2 --print --force' '2 --print --print' '2 3' '--print 2' '--print' ''; do
		# shellcheck disable=SC2086 # the words of the case are the arguments
		run env DB=mariadb DATABASE_URL='mysql://basic:geheim-canary@db:3306/basic_test' "$real_php" "$T_ROOT/bin/backend-test-databases.php" $arguments
		assert_rc 64 "refused arguments: '$arguments'"
		assert_eq '' "$(cat "$T_OUT")" 'refused arguments give no statement'
	done
	# every generated name, the number of the worker included, stays within the limit of the engine: nothing is dropped otherwise
	for case in mariadb:mysql:64 postgres:postgresql:63; do
		IFS=: read -r db scheme limit <<<"$case"
		for workers in 2 10; do
			# "_<workers>" is appended to the database of the URL, which ends in "_test"
			length=$((limit - ${#workers} - 1))
			base=$(printf '%*s' "$((length - 5))" '' | tr ' ' a)_test
			run env DB="$db" DATABASE_URL="$scheme://basic:geheim-canary@db:3306/$base" "$real_php" "$T_ROOT/bin/backend-test-databases.php" "$workers" --print
			assert_rc 0 "$db, $workers workers: a longest name of $limit is accepted"
			assert_contains "$T_OUT" "${base}_$workers" "$db, $workers workers: the longest name is used in full"
			run env DB="$db" DATABASE_URL="$scheme://basic:geheim-canary@db:3306/a$base" "$real_php" "$T_ROOT/bin/backend-test-databases.php" "$workers" --print
			assert_rc 1 "$db, $workers workers: a longest name of $((limit + 1)) is refused"
			assert_eq '' "$(cat "$T_OUT")" "$db, $workers workers: no statement, so no DROP"
			assert_contains "$T_ERR" "allows $limit" "$db, $workers workers: the message names the limit"
		done
	done
fi
assert_contains "$T_ROOT/.gitea/workflows/ci.yml" 'POSTGRES_INITDB_ARGS: -c fsync=off -c synchronous_commit=off -c full_page_writes=off' 'the workflow switches durability off for the PostgreSQL it starts'
assert_contains "$T_ROOT/.gitea/workflows/ci.yml" "if: steps.scope.outputs.run != 'false' && env.DB == 'mariadb'" 'and for its own MariaDB in a step of that job'
run env DB=postgres DATABASE_URL=test-placeholder BACKEND_TEST_TIER=critical bash "$T_ROOT/bin/check/backend-test.sh"
assert_eq test:compat "$(tail -n 1 "$BACKEND_CALLS")" 'server databases ignore the tier'
finish
