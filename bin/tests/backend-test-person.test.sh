#!/bin/bash
# The second configuration of the identity tests: which classes are selected, the switch they run with and failure
# propagation, without Composer dependencies or a database.
set -u
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR/workspace" BACKEND_PHP_CALLS="$T_DIR/php-calls"
mkdir -p "$BASIC_ROOT/backend/vendor" "$BASIC_ROOT/backend/tests/Functional/Identity" "$BASIC_ROOT/backend/tests/Support" "$T_DIR/stubs"
printf '{}\n' >"$BASIC_ROOT/backend/composer.json"
touch "$BASIC_ROOT/backend/vendor/autoload.php"
tests="$BASIC_ROOT/backend/tests"
printf 'return new ProbeKernel();\n' >"$tests/Functional/Identity/BothTest.php"
printf 'return new ProbeKernel();\n' >"$tests/Functional/Identity/AlsoBothTest.php"
printf 'return $person ? new PersonKernel() : new ProbeKernel();\n' >"$tests/Functional/Identity/ChoosesPersonTest.php"
printf 'use ProbeKernel; return new TodayKernel();\n' >"$tests/Functional/Identity/ChoosesTodayTest.php"
printf 'return new Kernel();\n' >"$tests/Functional/Identity/DefaultKernelTest.php"
printf 'class ProbeKernel {}\n' >"$tests/Support/ProbeKernel.php"
cat >"$T_DIR/stubs/php" <<'STUB'
#!/bin/bash
printf 'model=%s db=%s %s\n' "${TEST_CUSTOMER_MODEL:-}" "${DB:-}" "$*" >>"$BACKEND_PHP_CALLS"
exit "${PHP_EXIT:-0}"
STUB
chmod +x "$T_DIR/stubs/php"
export PATH="$T_DIR/stubs:$PATH"
unset DB DATABASE_URL TEST_CUSTOMER_MODEL
script="$T_ROOT/bin/check/backend-test-person.sh"

run bash "$script" --list
assert_rc 0 'the selection can be listed'
assert_eq 'tests/Functional/Identity/AlsoBothTest.php tests/Functional/Identity/BothTest.php' "$(tr '\n' ' ' <"$T_OUT" | sed 's/ $//')" 'only classes of the probe kernel that choose no model are selected, in a stable order'
if [ -e "$BACKEND_PHP_CALLS" ]; then fail 'listing runs nothing'; else pass 'listing runs nothing'; fi

run bash "$script" --stop-on-failure
assert_rc 0 'the second configuration runs'
assert_eq 'model=person db=sqlite vendor/bin/phpunit --stop-on-failure tests/Functional/Identity/AlsoBothTest.php tests/Functional/Identity/BothTest.php' "$(tail -n 1 "$BACKEND_PHP_CALLS")" 'PHPUnit gets the switch, SQLite, the options and the classes'
run env PHP_EXIT=2 bash "$script"
assert_rc 2 'a red run stays red'
run env DB=postgres DATABASE_URL=test-placeholder bash "$script"
assert_contains "$BACKEND_PHP_CALLS" 'model=person db=postgres' 'a server database reaches PHPUnit'
run env DB=mariadb bash "$script"
assert_rc 1 'server tests require DATABASE_URL'
run env BACKEND_TEST_SUITES=Unit,Functional bash "$script" --list
assert_eq 2 "$(grep -c . "$T_OUT")" 'the classes of the named suites stay'
: >"$BACKEND_PHP_CALLS"
run env BACKEND_TEST_SUITES=Unit,Integration bash "$script"
assert_rc 0 'suites without a class of the probe kernel are green'
assert_eq '' "$(cat "$BACKEND_PHP_CALLS")" 'and start no PHPUnit'
assert_contains "$T_OUT" 'hold no class of the probe kernel' 'the log says so'
run env BACKEND_TEST_SUITES='Unit;id' bash "$script"
assert_rc 1 'suite names with shell characters are refused'
run env DB=unknown bash "$script"
assert_rc 1 'unknown engines are refused'

rm "$tests/Functional/Identity/BothTest.php" "$tests/Functional/Identity/AlsoBothTest.php"
run bash "$script"
assert_rc 1 'an empty selection fails'
assert_contains "$T_ERR" 'would test nothing' 'and says why'
finish
