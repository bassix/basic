#!/bin/bash
# Guard (#1895): the tracked top level of the repository is an allow-list (bin/check/tree-shape.allow). An entry that is
# not on the list fails with its name, so that a test directory that landed in the root cannot be committed unnoticed.
# Usage: bin/check/tree-shape.sh                  the index of the repository (BASIC_ROOT), also what is staged
#        bin/check/tree-shape.sh --rev <commit>   the tree of a commit in $GIT_DIR (the merge gate reads the PR head)
# The list is read from the repository under test; none there (a fixture repository) means SKIP. A build-out (R-41-01)
# keeps its own entries in the optional bin/check/tree-shape.project.allow, which the starter does not ship and an update
# therefore never overwrites. TREE_SHAPE_ALLOW overrides the starter list (tests).
# Fails closed: no temporary file and no here-string (Bash 3.2 opens both through TMPDIR), every failed step fails the
# script, and "ok" needs at least one entry that was really compared.
set -u
set -o pipefail
. "$(dirname "$0")/../lib/common.sh"
fail() { echo "FAIL tree-shape: $1" >&2; exit 1; }
list="${TREE_SHAPE_ALLOW:-$BASIC_ROOT/bin/check/tree-shape.allow}"
if [ "${1:-}" = --rev ]; then
	rev=${2:?'Usage: tree-shape.sh --rev <commit>'}
	names=$(git ls-tree --name-only "$rev" | sort -u) || fail "cannot list the tree of $rev"
	if [ -n "${TREE_SHAPE_ALLOW:-}" ]; then
		patterns=$(cat "$list") || fail "cannot read $list"
	elif git cat-file -e "$rev:bin/check/tree-shape.allow" 2>/dev/null; then
		patterns=$(git show "$rev:bin/check/tree-shape.allow") || fail "cannot read the allow-list of $rev"
		if git cat-file -e "$rev:bin/check/tree-shape.project.allow" 2>/dev/null; then
			more=$(git show "$rev:bin/check/tree-shape.project.allow") || fail "cannot read the project list of $rev"
			patterns=$patterns$'\n'$more
		fi
	else
		echo "SKIP tree-shape: $rev has no bin/check/tree-shape.allow"
		exit 0
	fi
else
	[ -e "$BASIC_ROOT/.git" ] || { echo "SKIP tree-shape: not a Git repository"; exit 0; }
	[ -f "$list" ] || { echo "SKIP tree-shape: no allow-list"; exit 0; }
	names=$(git -C "$BASIC_ROOT" ls-files | cut -d/ -f1 | sort -u) || fail "cannot list the tracked files"
	patterns=$(cat "$list") || fail "cannot read $list"
	project="$BASIC_ROOT/bin/check/tree-shape.project.allow"
	if [ -f "$project" ] && [ -z "${TREE_SHAPE_ALLOW:-}" ]; then
		more=$(cat "$project") || fail "cannot read $project"
		patterns=$patterns$'\n'$more
	fi
fi
patterns=$(printf '%s\n' "$patterns" | grep -vE '^[[:space:]]*(#|$)') || fail "the allow-list holds no entry"
[ -n "$names" ] || fail "the repository has no tracked entry to compare"
# One result line per entry ("B name" refused, "N" compared), read back below; a failed loop or pipe fails the script.
result=$(printf '%s\n' "$names" | {
	set -f
	IFS=$'\n'
	patterns=$patterns
	while read -r name; do
		[ -n "$name" ] || continue
		ok=0
		for pattern in $patterns; do
			# shellcheck disable=SC2053
			if [[ $name == $pattern ]]; then ok=1; break; fi
		done
		if [ "$ok" = 1 ]; then echo N; else echo "B $name"; fi
	done
}) || fail "the comparison failed"
compared=$(printf '%s\n' "$result" | grep -c '^[NB]') || compared=0
[ "$compared" -gt 0 ] || fail "no entry was compared"
bad=$(printf '%s\n' "$result" | sed -n 's/^B //p')
if [ -n "$bad" ]; then
	set -f
	printf 'Unexpected top-level entry: %s\n' $bad >&2
	echo "FAIL tree-shape: not on the allow-list ${list#"$BASIC_ROOT"/}. Remove it (temporary test directories never belong in Git) or add a deliberate line for it to the list." >&2
	echo "Allowed:" >&2
	printf '  %s\n' $patterns >&2
	exit 1
fi
echo "tree-shape: ok ($compared entries)"
