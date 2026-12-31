#!/bin/bash
# Test of the parts of `Tooling · Tests` (#2740): bin/tests/parts.sh, its use in bin/check/scripts.sh and the jobs in ci.yml.
set -u
. "$(dirname "$0")/lib.sh"
WF="$T_ROOT/.gitea/workflows/ci.yml"
job_block() { awk -v p="  $1:" '$0 == p { on = 1; print; next } /^  [A-Za-z0-9_-]+:/ { on = 0 } on { print }' "$WF"; }
IDS=$(sed -n 's/^  \(scripts-part[^:]*\):$/\1/p' "$WF")
N=$(printf '%s\n' "$IDS" | grep -c .)
job_block scripts >"$T_DIR/result.yml"
job_block scripts-part1 >"$T_DIR/part1.yml"

echo '# the jobs, the split and the result job have the same parts'
[ "$N" -gt 1 ] && pass "there are $N parts" || fail 'there are several parts'
assert_eq "$(seq 1 "$N" | sed 's/^/scripts-part/')" "$IDS" 'they are numbered without a gap'
for i in $(seq 1 "$N"); do
	job=$(job_block "scripts-part$i")
	assert_eq "    name: Tooling · Tests $i/$N" "$(printf '%s\n' "$job" | grep '^    name:')" "part $i has its name"
	assert_eq "      CI_SCRIPT_PART: '$i/$N'" "$(printf '%s\n' "$job" | grep '^      CI_SCRIPT_PART:')" "part $i takes its share of $N"
	assert_eq '    timeout-minutes: 30' "$(printf '%s\n' "$job" | grep '^    timeout-minutes:')" "part $i has a limit that only a job that hangs can reach (#3068)"
	[ "$i" = 1 ] && want='    steps: &scripts-steps' || want='    steps: *scripts-steps'
	assert_eq "$want" "$(printf '%s\n' "$job" | grep '^    steps:')" "part $i has the common steps"
done
assert_eq "    needs: [$(printf '%s\n' "$IDS" | paste -sd , - | sed 's/,/, /g')]" "$(grep '^    needs:' "$T_DIR/result.yml")" 'the result waits for each of them'
for step in 'Starter history' 'Starter guard' 'MCR sprint contracts'; do
	assert_eq 1 "$(grep -A1 "^      - name: $step" "$T_DIR/part1.yml" | grep -c "^        if: steps.scope.outputs.run != 'false' .*&& startsWith(env.CI_SCRIPT_PART, '1/')\$")" "'$step' runs in part 1 only"
done

echo '# the required context is green only when every part is green by its own name'
assert_contains "$T_DIR/result.yml" '    name: Tooling · Tests' 'the required context keeps its name'
assert_contains "$T_DIR/result.yml" '    if: ${{ always() }}' 'it reports after a red or cancelled part too'
awk '/^        run: \|$/ { on = 1; next } on { sub(/^          /, ""); print }' "$T_DIR/result.yml" >"$T_DIR/result.sh"
# gate [part=state]…: the result job as the workflow has it, all parts green but those named; like the server, an unknown job has no result
gate() {
	local results i state change
	results=$(awk '/^          RESULTS: >-$/ { on = 1; next } on && /^            / { sub(/^ */, ""); print; next } { on = 0 }' "$T_DIR/result.yml" | paste -sd ' ' -)
	for i in $(seq 1 "$N"); do
		state=success
		for change in "$@"; do [ "${change%%=*}" != "$i" ] || state=${change#*=}; done
		results=${results//"\${{ needs.scripts-part$i.result }}"/$state}
	done
	results=$(printf '%s' "$results" | sed 's/\${{[^}]*}}//g')
	RESULTS=$results run bash -e "$T_DIR/result.sh"
}
gate
assert_rc 0 "all $N parts successful: green"
for state in skipped missing cancelled failure timed_out; do
	for i in $(seq 1 "$N"); do
		[ "$state" = missing ] && gate "$i=" || gate "$i=$state"
		assert_rc 1 "$((N - 1)) successful, part $i $state: red"
	done
done
all=''
for i in $(seq 1 "$N"); do all="$all $i=skipped"; done
# shellcheck disable=SC2086
gate $all
assert_rc 1 'all parts skipped: red'

echo '# every suite of the repository is in exactly one part'
# split <directory> <n> [name…]: the suites of all parts, one line each, sorted, a suite in two parts twice
split() {
	local dir=$1 n=$2 i
	shift 2
	for i in $(seq 1 "$n"); do bash "$dir/parts.sh" "$i/$n" "$@" || echo "part $i failed"; done | LC_ALL=C sort
}
suites() { (cd "$1" && ls -- *.test.sh) | sed 's/\.test\.sh$//' | LC_ALL=C sort; }
for n in 1 2 "$N" 13; do assert_eq "$(suites "$T_ROOT/bin/tests")" "$(split "$T_ROOT/bin/tests" "$n")" "$n parts hold every suite once"; done
critical=$(grep -v -e '^#' -e '^[[:space:]]*$' "$T_ROOT/bin/tests/critical.txt" | LC_ALL=C sort)
# shellcheck disable=SC2086
assert_eq "$critical" "$(split "$T_ROOT/bin/tests" "$N" $critical)" 'a selection is in the parts once, and nothing else is'
assert_eq "$(bash "$T_ROOT/bin/tests/parts.sh" "2/$N")" "$(LC_ALL=de_DE.UTF-8 LANG=de_DE.UTF-8 bash "$T_ROOT/bin/tests/parts.sh" "2/$N" 2>/dev/null)" 'the same input gives the same part, whatever the locale'

echo '# replay the pipeline timings on two workers (#2765)'
# run.sh runs serial suites first, then gives the next suite to the first free worker.
# Charge both workers for the steps of part 1, as in parts.sh. Leave one minute for job startup.
check_times() {
	local label=$1 limit=$2 column=$3 i names seconds longest=0 slowest=0
	shift 3
	for i in $(seq 1 "$N"); do
		names=$(bash "$T_ROOT/bin/tests/parts.sh" "$i/$N" "$@") || { fail "cannot split $label"; return; }
		seconds=$(awk -v part="$i" -v column="$column" '
			/^#/ || !NF { next }
			table == "seconds" { duration[$1] = (NF >= column ? $column : $2); next }
			table == "serial" { serial[$1] = 1; next }
			{
				t = ($1 in duration) ? duration[$1] : 5
				if ($1 in serial) alone += t
				else if (a <= b) a += t
				else b += t
			}
			END { print (part == 1 ? 60 : 0) + alone + (a > b ? a : b) }
		' table=seconds "$T_ROOT/bin/tests/seconds.txt" table=serial "$T_ROOT/bin/tests/serial.txt" table=suites - <<<"$names") ||
			{ fail "cannot time $label"; return; }
		if [ "$seconds" -gt "$longest" ]; then longest=$seconds; slowest=$i; fi
	done
	[ "$longest" -le "$limit" ] && pass "$label: longest part $slowest/$N takes $longest s" ||
		fail "$label: part $slowest/$N takes $longest s, above $limit s"
}
check_times all 540 2
# shellcheck disable=SC2086
check_times critical 240 2 $critical
# One suite alone needed 654 s in run 7991. The limit of the job is far above this; the split has to stay short all the same.
check_times all-7991 750 3
# shellcheck disable=SC2086
check_times critical-7991 240 3 $critical

echo '# the job as a whole, with small suites'
B="$T_DIR/repo"
mkdir -p "$B/bin/tests" "$B/bin/lib" "$B/bin/check"
cp "$T_ROOT/bin/tests/run.sh" "$T_ROOT/bin/tests/parts.sh" "$B/bin/tests/"
cp "$T_ROOT/bin/lib/cpu-count.sh" "$B/bin/lib/"
printf 'alone\n' >"$B/bin/tests/serial.txt"
printf '# comment\n\nslow 200\nalone 60\nmiddle 100\ngone 500\n' >"$B/bin/tests/seconds.txt"
for name in slow alone middle new-one new-two; do
	printf '#!/bin/bash\necho %s >>"$RAN"\n' "$name" >"$B/bin/tests/$name.test.sh"
	chmod +x "$B/bin/tests/$name.test.sh"
done
export RAN="$T_DIR/ran"
# part <i/n> [selection]: the job step of one part
part() { BASIC_ROOT="$B" CHECK_FILES='' CI_SCRIPT_PART=$1 CI_SCRIPT_TESTS=${2:-all} run bash "$T_ROOT/bin/check/scripts.sh"; }
: >"$RAN"
for i in 1 2 3; do part "$i/3"; assert_rc 0 "part $i of 3 is green"; done
assert_eq "$(suites "$B/bin/tests")" "$(sort "$RAN")" 'every suite ran once, also the two without an entry in seconds.txt'
assert_eq 'middle | slow | alone new-one new-two' "$(for i in 1 2 3; do bash "$B/bin/tests/parts.sh" "$i/3" | paste -sd ' ' -; done | paste -sd '|' - | sed 's/|/ | /g')" 'the longest first; a serial suite counts twice, and part 1 has its other steps'
part 1/3
assert_contains "$T_OUT" 'Syntax checked:' 'part 1 checks the syntax of every script'
part 2/3
assert_not_contains "$T_OUT" 'Syntax checked:' 'the other parts do not repeat it'

: >"$RAN"
empty=0
for i in 1 2 3; do
	part "$i/3" 'slow new-one'
	assert_rc 0 "selection, part $i: green"
	! grep -q "^Part $i/3: nothing to do" "$T_OUT" || empty=$((empty + 1))
done
assert_eq 'new-one slow' "$(sort "$RAN" | paste -sd ' ' -)" 'a selection runs each of its suites once'
assert_eq 1 "$empty" 'the part without a suite says so and is green'

# Each job asks for its own selection: one may fall back to `all` when the API does not answer, the others have the list.
for fallback in 1 2 3; do
	: >"$RAN"
	for i in 1 2 3; do part "$i/3" "$([ "$i" = "$fallback" ] && echo all || echo 'middle new-one')"; done
	assert_eq 'middle new-one' "$(grep -xE 'middle|new-one' "$RAN" | sort | paste -sd ' ' -)" "part $fallback runs everything, the others a selection: no selected suite is lost"
done

echo '# what cannot be split is red, never empty'
part 1/3 'slow no-such-suite'
assert_rc 1 'a selected name without a file is red in part 1'
assert_contains "$T_OUT" 'Test missing' 'and named'
for bad in 0/3 4/3 3 a/b 1/0 '1/3 '; do
	part "$bad"
	assert_rc 1 "part '$bad' is refused"
done
mv "$B/bin/tests/seconds.txt" "$B/seconds.txt"
part 2/3
assert_rc 1 'a missing table is red'
mv "$B/seconds.txt" "$B/bin/tests/seconds.txt"
printf '#!/bin/bash\nexit 1\n' >"$B/bin/tests/slow.test.sh"
red=0
for i in 1 2 3; do part "$i/3"; [ "$T_RC" = 0 ] || red=$((red + 1)); done
assert_eq 1 "$red" 'a failing suite makes its part red'
printf 'slow 200 50\nalone 60\nmiddle 100 300\n' >"$B/bin/tests/seconds.txt"
assert_eq 'middle alone' "$(bash "$B/bin/tests/parts.sh" 2/3 | paste -sd ' ' -)" 'the peak orders suites and the complete run determines remaining capacity'
rm "$B/bin/tests"/*.test.sh
part 2/3
assert_rc 1 'without any suite no part is green'
finish
