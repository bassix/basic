#!/bin/bash
# Job `scripts` (plan/10-foundation/14-pipeline.md, R-10-16, R-10-19): syntax of all shell scripts under Bash 3.2 and
# shell self-tests bin/tests/run.sh. Subject: bin/tests/run.sh in the repository.
# CI_SCRIPT_TESTS (CI only, set by .gitea/scripts/ci-scope.sh from the diff of a PR to develop, #1056) names the self-tests
# to run, separated by spaces; unset, empty or `all` runs every test. The syntax check always covers every script.
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/affected.sh"

if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	affected_files shell
	rc=0
	for file in ${files[@]+"${files[@]}"}; do
		/bin/bash -n "$BASIC_ROOT/$file" || rc=1
	done
	if command -v shellcheck >/dev/null 2>&1; then
		[ "${#files[@]}" -eq 0 ] || shellcheck -- "${files[@]/#/$BASIC_ROOT/}" || rc=1
	else
		echo 'NOTE scripts: shellcheck is unavailable; bash -n retained'
	fi
	exit "$rc"
fi

if [ ! -f "$BASIC_ROOT/bin/tests/run.sh" ]; then
	echo "SKIP scripts: bin/tests/run.sh is missing"
	exit 0
fi
shell=/bin/bash
[ -x "$shell" ] || shell=bash
# CI_SCRIPT_PART=<i>/<n> (CI only, #2740): the self-tests of one part (bin/tests/parts.sh); the syntax check runs in part 1.
part=${CI_SCRIPT_PART:-}
case "$part" in
'' | 1/*)
	failed=0
	count=0
	while IFS= read -r -d '' file; do
		count=$((count + 1))
		if ! "$shell" -n "$BASIC_ROOT/$file"; then
			echo "Syntax error: $file"
			failed=1
		fi
		case "$file" in bin/lib/* | bin/tests/lib.sh) continue ;; esac
		if [ ! -x "$BASIC_ROOT/$file" ]; then
			echo "not executable: $file"
			failed=1
		fi
	done < <(cd "$BASIC_ROOT" && find bin .gitea/scripts -type f \( -name '*.sh' -o -path 'bin/tests/stubs/*' \) -print0 2>/dev/null)
	echo "Syntax checked: $count files ($("$shell" -c 'echo "$BASH_VERSION"'))"
	[ "$failed" -eq 0 ] || exit 1
	;;
esac
selected=''
case "${CI_SCRIPT_TESTS:-all}" in
all) ;;
*[!a-z0-9\ ._-]* | -* | *' -'* | *..*) die "CI_SCRIPT_TESTS holds characters outside test names" ;;
*)
	echo "Self-tests selected by the diff: $CI_SCRIPT_TESTS"
	selected=$CI_SCRIPT_TESTS
	;;
esac
if [ -n "$part" ]; then
	# shellcheck disable=SC2086
	names=$("$shell" "$BASIC_ROOT/bin/tests/parts.sh" "$part" $selected) || die "the self-tests of part $part cannot be told"
	tests=()
	while IFS= read -r name; do [ -z "$name" ] || tests[${#tests[@]}]=$name; done <<<"$names"
	if [ "${#tests[@]}" -eq 0 ]; then
		echo "Part $part: nothing to do, no self-test of this run belongs to it"
		exit 0
	fi
	echo "Part $part: ${#tests[@]} self-tests"
	TEST_SHELL=$shell "$shell" "$BASIC_ROOT/bin/tests/run.sh" "${tests[@]}"
	exit $?
fi
if [ -n "$selected" ]; then
	# shellcheck disable=SC2086
	TEST_SHELL=$shell "$shell" "$BASIC_ROOT/bin/tests/run.sh" $selected
	exit $?
fi
if [ -n "${CHECK_FILES:-}" ]; then
	affected_tests || exit 0
	TEST_SHELL=$shell "$shell" "$BASIC_ROOT/bin/tests/run.sh" ${tests[@]+"${tests[@]}"}
else
	TEST_SHELL=$shell "$shell" "$BASIC_ROOT/bin/tests/run.sh"
fi
