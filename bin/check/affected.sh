#!/bin/bash
# shellcheck shell=bash
# Local selection only; direct job invocations keep their full CI behavior (#627).
affected_collect() {
	local base target=origin/develop
	# A clone of the public repository has no develop, only main (#1997). Where develop exists, it stays the only base.
	if ! git -C "$BASIC_ROOT" rev-parse -q --verify refs/remotes/origin/develop >/dev/null && git -C "$BASIC_ROOT" rev-parse -q --verify refs/remotes/origin/main >/dev/null; then
		target=origin/main
		echo 'Changed files are compared with origin/main, because this clone has no origin/develop.' >&2
	fi
	base=$(git -C "$BASIC_ROOT" merge-base HEAD "$target") || {
		echo "RED selection: cannot compute merge-base with $target" >&2
		return 1
	}
	git -C "$BASIC_ROOT" diff --name-only --no-renames -z "$base" HEAD >"$CHECK_FILES" &&
		git -C "$BASIC_ROOT" diff --cached --name-only --no-renames -z >>"$CHECK_FILES" &&
		git -C "$BASIC_ROOT" diff --name-only --no-renames -z >>"$CHECK_FILES" &&
		git -C "$BASIC_ROOT" ls-files --others --exclude-standard -z >>"$CHECK_FILES" || {
		echo 'RED selection: cannot enumerate affected files' >&2
		return 1
	}
}

# Sets files to unique, existing paths; "all" retains deleted paths for area selection.
affected_files() {
	local kind=$1 file old duplicate match
	files=()
	while IFS= read -r -d '' file; do
		match=0
		case "$kind:$file" in
		secret-scan:* | backend:backend/* | frontend:frontend/* | frontend:design/* | frontend:backend/templates/*.html.twig | ai-log:ai-log/*) match=1 ;;
		php:backend/*.php | twig:backend/templates/*.twig | biome:frontend/*.ts | styles:frontend/*.scss | prettier:frontend/*.html | prettier:frontend/*.scss | prettier:frontend/*.json | prettier:backend/templates/*.html.twig) match=1 ;;
		biome:frontend/tools/fixtures/*.mjs) ;;
		biome:frontend/tools/*.mjs) match=1 ;;
		biome:frontend/*.mjs) [[ "${file#frontend/}" != */* ]] && match=1 ;;
		eslint:frontend/*.ts | eslint:frontend/*.html | eslint:frontend/*.mjs | related:frontend/*.ts | related:frontend/*.html | related:frontend/*.scss) match=1 ;;
		shell:*.sh | shell:bin/tests/stubs/* | scripts:*.sh | scripts:bin/ai-images | scripts:bin/ai-*.py | scripts:bin/tests/*.py | scripts:bin/lib/* | scripts:bin/tests/stubs/* | markdown:*.md | docs-lint:*.md | docs-lint:.markdownlint* | docs-lint:.lychee*) match=1 ;;
		esac
		[ "$match" = 1 ] || continue
		if [ "${2:-}" != all ]; then
			[ -f "$BASIC_ROOT/$file" ] && [ ! -L "$BASIC_ROOT/$file" ] || continue
		fi
		duplicate=0
		for old in ${files[@]+"${files[@]}"}; do
			[ "$old" != "$file" ] || duplicate=1
		done
		[ "$duplicate" = 1 ] || files[${#files[@]}]=$file
	done <"$CHECK_FILES"
}

affected_add_test() {
	local name=$1 old
	[ -f "$BASIC_ROOT/bin/tests/$name.test.sh" ] || return 0
	for old in ${tests[@]+"${tests[@]}"}; do
		[ "$old" != "$name" ] || return 0
	done
	tests[${#tests[@]}]=$name
}

# Full local shell jobs run only the self-tests associated with affected scripts.
affected_tests() {
	local file test
	tests=()
	affected_files secret-scan all
	for file in ${files[@]+"${files[@]}"}; do
		case "$file" in
		bin/lib/*) tests=(); return 0 ;;
		bin/tests/*.test.sh) test=${file##*/}; test=${test%.test.sh} ;;
		bin/tests/*.test.py) test=${file##*/}; test=${test%.test.py} ;;
		bin/ai-images | bin/ai-*.py) test=${file#bin/}; test=${test%.py} ;;
		bin/*.sh) test=${file#bin/}; test=${test%.sh} ;;
		docs/api/*) test=http-collection ;;
		*) continue ;;
		esac
		affected_add_test "$test"
	done
	# The retention of bin/backup.sh is a suite of its own (#2793).
	for test in ${tests[@]+"${tests[@]}"}; do
		if [ "$test" = backup ]; then
			affected_add_test backup-retention
			break
		fi
	done
	[ "${#tests[@]}" -gt 0 ]
}
