#!/bin/bash
# Regression test for #15: inherited GIT_* variables (as Git exports them to scripts it runs from a linked worktree)
# must not let the shell tests touch another repository. A canary repository stands for the real one.
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

CANARY="$T_DIR/canary"
git init -q "$CANARY"
git -C "$CANARY" config user.name "Canary Owner"
git -C "$CANARY" config user.email canary@example.invalid
git -C "$CANARY" remote add origin https://canary.example.invalid/repo.git
git -C "$CANARY" commit -q --allow-empty -m canary
state() {
	{
		cat "$CANARY/.git/config"
		git -C "$CANARY" for-each-ref --format='%(refname) %(objectname)'
		git -C "$CANARY" rev-parse HEAD
	} 2>&1
}
before=$(state)

echo "# Git-heavy tests with GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE pointing at the canary"
GIT_DIR="$CANARY/.git" GIT_WORK_TREE="$CANARY" GIT_INDEX_FILE="$CANARY/.git/index" \
	run /bin/bash "$T_ROOT/bin/tests/run.sh" pr-merge release check
# The nested run's output is otherwise discarded; a red CI run must name the assertion that failed (#93, run 1136).
if [ "$T_RC" != 0 ]; then
	{ grep -E 'FAIL|Failed|expected' "$T_OUT" | head -20; cat "$T_ERR"; } >&2 || true
fi
assert_rc 0 "tests stay green with inherited Git variables"
assert_eq "$before" "$(state)" "canary configuration, refs and HEAD unchanged"

finish
