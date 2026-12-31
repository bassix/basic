#!/bin/bash
# The runner must not let an undefined helper pass silently (#1431): a suite that writes "command not found" to its
# stderr fails. Probe suites run through a copy of run.sh under Bash 3.2 (/bin/bash on macOS) and a newer bash.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/root"
mkdir -p "$root/bin/tests/fixtures" "$root/bin/lib"
cp "$T_ROOT/bin/tests/run.sh" "$T_ROOT/bin/tests/lib.sh" "$root/bin/tests/"
cp "$T_ROOT/bin/lib/cpu-count.sh" "$root/bin/lib/"
cp "$T_ROOT/bin/lib/resource-gate.sh" "$root/bin/lib/"
cp "$T_ROOT/bin/tests/fixtures/resource-probes.sh" "$root/bin/tests/fixtures/"
ln -s "$T_ROOT/bin/tests/stubs" "$root/bin/tests/stubs"
probe() { # $1: name, $2: body
  printf '#!/bin/bash\nset -u\n. "$(dirname "$0")/lib.sh"\n%s\nfinish\n' "$2" >"$root/bin/tests/$1.test.sh"
}
u=undefined_helper_1431
probe indented "if true; then
  $u a b
fi
pass 'the suite itself passes'"
probe forward "outer() { inner; }
inner() { pass 'forward reference in a function body'; }
outer"
probe nodocker "if command -v docker-1431-missing >/dev/null 2>&1; then fail 'docker-1431-missing exists'; else pass 'skipped without the binary'; fi
run docker-1431-missing ps
assert_rc 127 'a binary missing inside run stays in T_ERR'"
probe resourceenv '
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
resource_test_start() { resource_gate inherited && printf "command started\n"; }
TEST_RESOURCE_CPU="30 16" RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 run resource_test_start
assert_rc 1 "inherited emergency bypass cannot disable admission tests"
assert_eq "" "$(cat "$T_OUT")" "overloaded command stays blocked"
assert_contains "$T_ERR" "waiting for resources: load 30/16" "CI opt-in exercises waiting"
assert_contains "$T_ERR" "timed out after 2 s" "admission retains its deadline"'
shells=/bin/bash
for extra in /opt/homebrew/bin/bash /usr/local/bin/bash /usr/bin/bash; do
  [ -x "$extra" ] && "$extra" -c '[ "${BASH_VERSINFO[0]}" -ge 4 ]' && shells="$shells $extra" && break
done
for sh in $shells; do
  run env CI=true GITEA_ACTIONS=true RESOURCE_GATE_DISABLED=1 RESOURCE_GATE_IN_CI=0 TEST_SHELL="$sh" "$sh" "$root/bin/tests/run.sh" resourceenv
  assert_rc 0 "$sh: shared test setup restores admission despite inherited bypass switches"
  run env TEST_SHELL="$sh" "$sh" "$root/bin/tests/run.sh" indented
  assert_rc 1 "$sh: an undefined helper called indented inside an if fails the suite"
  assert_contains "$T_OUT" "command not found" "$sh: the failure names the cause"
  # An inherited LC_ALL or LANGUAGE must not turn the message into another language.
  run env LC_ALL=de_DE.UTF-8 LANGUAGE=de LANG=de_DE.UTF-8 TEST_SHELL="$sh" "$sh" "$root/bin/tests/run.sh" indented
  assert_rc 1 "$sh: an undefined helper still fails with LC_ALL=de_DE.UTF-8 and LANGUAGE=de"
  run env LC_ALL=de_DE.UTF-8 TEST_SHELL="$sh" "$sh" "$root/bin/tests/run.sh" forward
  assert_rc 0 "$sh: a valid suite still passes with LC_ALL=de_DE.UTF-8"
  for p in forward nodocker; do
    run env TEST_SHELL="$sh" "$sh" "$root/bin/tests/run.sh" $p
    assert_rc 0 "$sh: $p passes"
  done
done
finish
