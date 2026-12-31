#!/bin/bash
# Runs the shell self-tests bin/tests/*.test.sh under Bash 3.2 (R-10-16, job `scripts`).
# Usage: bin/tests/run.sh [name…] (all tests without names). Exit ≠ 0 if a test fails or none runs.
# Parallelism (#1057): TEST_JOBS=<n> runs up to n suites at once, TEST_JOBS=auto takes the CPU count (at most 8); unset or 1
# runs them one after the other, as before. Every suite gets its own TMPDIR and HOME and its output is buffered and printed
# in one piece when it ends, so the log of a parallel run stays readable. The suites listed in bin/tests/serial.txt need an
# exclusive resource (fixed ports, process groups, the global git or docker setup) and run first, one at a time.
set -u
dir=$(cd "$(dirname "$0")" && pwd)
. "$dir/../lib/cpu-count.sh"
shell=${TEST_SHELL:-/bin/bash}
[ -x "$shell" ] || shell=bash

# --one <name>: one suite in its own isolated environment, output buffered in $TEST_LOGDIR/<name>.log, printed under a lock.
if [ "${1:-}" = --one ]; then
	name=$2
	log="$TEST_LOGDIR/$name.log"
	scratch=$(mktemp -d "$(t=${TMPDIR:-/tmp}; printf '%s' "${t%/}")/basic-suite.XXXXXX") || exit 1
	mkdir -p "$scratch/home" "$scratch/tmp"
	start=$(date +%s)
	err="$scratch/stderr"
	{
		echo "== $name.test.sh"
		if [ ! -f "$dir/$name.test.sh" ]; then
			echo "Test missing: $dir/$name.test.sh" >&2
			false
		else
			# An inherited LC_ALL beats LC_MESSAGES: move it onto the other categories, then force English messages
			# (LANGUAGE is ignored under LC_MESSAGES=C, and unset anyway).
			env -u LC_ALL -u LANGUAGE ${LC_ALL:+LC_CTYPE="$LC_ALL" LC_COLLATE="$LC_ALL" LC_NUMERIC="$LC_ALL" LC_TIME="$LC_ALL" LC_MONETARY="$LC_ALL"} \
				LC_NUMERIC=C LC_MESSAGES=C HOME="$scratch/home" TMPDIR="$scratch/tmp" "$shell" "$dir/$name.test.sh"
		fi
	} >"$log" 2>"$err"
	rc=$?
	cat "$err" >>"$log"
	# A helper used but never defined only prints "command not found" and the script goes on (#1431; the forced C message locale keeps the English text). Commands run
	# through `run` keep their stderr in T_ERR, so a missing optional binary (guarded by `command -v`) never shows here.
	if grep -q 'command not found' "$err"; then
		echo "FAIL $name.test.sh wrote 'command not found' to stderr: a helper or command is used but not defined" >>"$log"
		[ "$rc" -ne 0 ] || rc=1
	fi
	echo "$rc" >"$TEST_LOGDIR/$name.rc"
	echo "-- $name: $(($(date +%s) - start)) s" >>"$log"
	rm -rf "$scratch"
	until mkdir "$TEST_LOGDIR/.print" 2>/dev/null; do sleep 0.05; done
	cat "$log"
	rmdir "$TEST_LOGDIR/.print"
	exit 0
fi

names=()
if [ $# -gt 0 ]; then
	for name in "$@"; do names[${#names[@]}]=${name%.test.sh}; done
else
	for test in "$dir"/*.test.sh; do
		[ -f "$test" ] || continue
		test=${test##*/}
		names[${#names[@]}]=${test%.test.sh}
	done
fi
if [ ${#names[@]} -eq 0 ]; then
	echo "No tests found" >&2
	exit 1
fi

jobs=${TEST_JOBS:-1}
if [ "$jobs" = auto ]; then
	jobs=$(cpu_count)
	[ "$jobs" -le 8 ] 2>/dev/null || jobs=8
fi
case "$jobs" in '' | *[!0-9]* | 0) jobs=1 ;; esac
jobs=$(cpu_cap_workers "$jobs")

serial=' '
if [ -f "$dir/serial.txt" ]; then
	while IFS= read -r line; do
		case "$line" in '' | '#'*) ;; *) serial="$serial$line " ;; esac
	done <"$dir/serial.txt"
fi

TEST_LOGDIR=$(mktemp -d "${TMPDIR:-/tmp}/basic-tests.XXXXXX") || exit 1
export TEST_LOGDIR TEST_SHELL="$shell"
trap 'rm -rf "$TEST_LOGDIR"' EXIT
self="$dir/run.sh"
first=() later=()
for name in "${names[@]}"; do
	case "$serial" in
	*" $name "*) first[${#first[@]}]=$name ;;
	*) later[${#later[@]}]=$name ;;
	esac
done
if [ "$jobs" -le 1 ]; then
	first=("${names[@]}")
	later=()
fi
for name in ${first[@]+"${first[@]}"}; do
	"$shell" "$self" --one "$name"
done
if [ ${#later[@]} -gt 0 ]; then
	printf '%s\n' "${later[@]}" | xargs -P "$jobs" -I{} "$shell" "$self" --one {}
fi

failed=''
for name in "${names[@]}"; do
	[ "$(cat "$TEST_LOGDIR/$name.rc" 2>/dev/null || echo 1)" = 0 ] || failed="$failed $name.test.sh"
done
if [ -n "$failed" ]; then
	echo "Failed:$failed" >&2
	exit 1
fi
echo "All ${#names[@]} test files green ($shell${jobs:+, jobs $jobs})"
