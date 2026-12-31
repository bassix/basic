#!/bin/bash
# Test of the parallel mode of bin/tests/run.sh (#1057): TEST_JOBS, isolation per suite, buffered output, the serial list.
. "$(dirname "$0")/lib.sh"
D="$T_DIR/suites"
mkdir -p "$D"
cp "$T_ROOT/bin/tests/run.sh" "$D/run.sh"
mkdir -p "$T_DIR/lib" "$T_DIR/cgroup"
cp "$T_ROOT/bin/lib/cpu-count.sh" "$T_DIR/lib/"
export CPU_CGROUP_ROOT="$T_DIR/cgroup" CPU_PROC_CGROUP="$T_DIR/proc-cgroup"
: >"$CPU_PROC_CGROUP"
# Each fake suite records its TMPDIR and HOME, prints several lines with a pause between them and leaves a marker.
for n in one two three four; do
	cat >"$D/$n.test.sh" <<SH
#!/bin/bash
echo "$n start"; sleep 0.3; echo "$n middle"; sleep 0.3; echo "$n end"
echo "\$TMPDIR \$HOME" >"$T_DIR/env-$n"
date +%s >"$T_DIR/time-$n"
SH
done
printf '#!/bin/bash\necho bad\nexit 1\n' >"$D/bad.test.sh"
printf '# comment\ntwo\n' >"$D/serial.txt"

echo "# serial default: jobs 1, in the given order"
TEST_JOBS= run /bin/bash "$D/run.sh" one two three
assert_rc 0 "serial run passes"
assert_contains "$T_OUT" 'All 3 test files green (/bin/bash, jobs 1)' "serial summary"
assert_eq "== one.test.sh" "$(grep '^== ' "$T_OUT" | sed -n 1p)" "serial order: first"
assert_eq "== three.test.sh" "$(grep '^== ' "$T_OUT" | sed -n 3p)" "serial order: last"

echo "# parallel: isolation, buffering, summary"
TEST_JOBS=4 run /bin/bash "$D/run.sh" one three four
assert_rc 0 "parallel run passes"
assert_contains "$T_OUT" 'All 3 test files green (/bin/bash, jobs 4)' "parallel summary"
for n in one three four; do
	line=$(grep -n "^$n start" "$T_OUT" | cut -d: -f1)
	assert_eq "$((line + 1)):$n middle" "$(grep -n "^$n middle" "$T_OUT" | cut -d: -f1,2)" "$n: its lines stay together"
	assert_eq "$((line + 2)):$n end" "$(grep -n "^$n end" "$T_OUT" | cut -d: -f1,2)" "$n: its output is one block"
done
assert_eq 3 "$(cat "$T_DIR"/env-one "$T_DIR"/env-three "$T_DIR"/env-four | awk '{print $1}' | sort -u | wc -l | tr -d ' ')" "every suite has its own TMPDIR"
assert_eq 3 "$(cat "$T_DIR"/env-one "$T_DIR"/env-three "$T_DIR"/env-four | awk '{print $2}' | sort -u | wc -l | tr -d ' ')" "every suite has its own HOME"

echo "# the serial list runs first and alone"
TEST_JOBS=4 run /bin/bash "$D/run.sh" one two three
assert_rc 0 "run with a serial suite passes"
assert_eq "== two.test.sh" "$(grep '^== ' "$T_OUT" | sed -n 1p)" "the serial suite comes first"
assert_eq "true" "$([ "$(cat "$T_DIR/time-two")" -le "$(cat "$T_DIR/time-one")" ] && echo true || echo false)" "the serial suite ends before the parallel ones start their work"

echo "# a failing suite fails the run and does not hide the others"
TEST_JOBS=4 run /bin/bash "$D/run.sh" one bad three
assert_rc 1 "parallel failure: exit 1"
assert_contains "$T_ERR" 'Failed: bad.test.sh' "the failing suite is named"
assert_contains "$T_OUT" 'three end' "the other suites still ran"
TEST_JOBS= run /bin/bash "$D/run.sh" bad
assert_rc 1 "serial failure: exit 1"
TEST_JOBS=4 run /bin/bash "$D/run.sh" missing
assert_rc 1 "a missing suite fails"
assert_contains "$T_OUT" 'Test missing' "a missing suite is reported"

echo "# auto and invalid job counts"
TEST_JOBS=auto run /bin/bash "$D/run.sh" one
assert_rc 0 "auto works"
TEST_JOBS=nonsense run /bin/bash "$D/run.sh" one
assert_contains "$T_OUT" 'jobs 1' "an invalid count means serial"
printf '200000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
TEST_JOBS=auto run /bin/bash "$D/run.sh" one
assert_contains "$T_OUT" 'jobs 2' 'auto respects a two-core quota'
TEST_JOBS=12 run /bin/bash "$D/run.sh" one
assert_contains "$T_OUT" 'jobs 2' 'an explicit pool cannot exceed the quota'
finish
