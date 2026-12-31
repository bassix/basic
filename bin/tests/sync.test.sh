#!/bin/bash
# Tests for bin/sync.sh: the working copy follows origin/develop after merges (plan/00-way-of-working.md).
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/sync.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
ORIGIN="$T_DIR/origin.git"
REPO="$T_DIR/repo"
OTHER="$T_DIR/other"
git init -q --bare "$ORIGIN"
git init -q -b develop "$REPO"
git -C "$REPO" config user.name test
git -C "$REPO" config user.email test@example.invalid
printf 'a\n' >"$REPO/a.txt"
git -C "$REPO" add a.txt
git -C "$REPO" commit -q -m init
git -C "$REPO" remote add origin "$ORIGIN"
git -C "$REPO" push -q -u origin develop
git clone -q -b develop "$ORIGIN" "$OTHER"
git -C "$OTHER" config user.name test
git -C "$OTHER" config user.email test@example.invalid
# advance origin/develop by one "merge" from elsewhere
advance() {
	printf '%s\n' "$1" >"$OTHER/$1.txt"
	git -C "$OTHER" add "$1.txt"
	git -C "$OTHER" commit -q -m "$1"
	git -C "$OTHER" push -q origin develop
}

advance merge1
run env BASIC_ROOT="$REPO" "$SCRIPT"
assert_rc 0 "fast-forwards a clean working copy on develop"
assert_eq "$(git -C "$OTHER" rev-parse HEAD)" "$(git -C "$REPO" rev-parse develop)" "local develop equals origin/develop"
assert_contains "$T_ERR" "fast-forwarded" "reports the fast-forward"

run env BASIC_ROOT="$REPO" "$SCRIPT"
assert_rc 0 "is idempotent when already up to date"

advance merge2
printf 'dirty\n' >>"$REPO/a.txt"
run env BASIC_ROOT="$REPO" "$SCRIPT"
assert_rc 1 "refuses with uncommitted changes"
assert_contains "$T_ERR" "uncommitted changes" "names the reason"
git -C "$REPO" checkout -q -- a.txt

git -C "$REPO" checkout -q -b feature/x
run env BASIC_ROOT="$REPO" "$SCRIPT"
assert_rc 0 "updates the develop ref while another branch is checked out"
assert_eq "$(git -C "$OTHER" rev-parse HEAD)" "$(git -C "$REPO" rev-parse develop)" "develop ref moved without touching the checkout"
assert_eq "feature/x" "$(git -C "$REPO" symbolic-ref --short HEAD)" "checked-out branch unchanged"
git -C "$REPO" checkout -q develop

printf 'local\n' >"$REPO/local.txt"
git -C "$REPO" add local.txt
git -C "$REPO" commit -q -m "local commit"
advance merge3
run env BASIC_ROOT="$REPO" "$SCRIPT"
assert_rc 1 "refuses when local develop has diverged"
assert_contains "$T_ERR" "diverged" "names the divergence"

# local develop ahead of origin (checked out): must not report success
git -C "$REPO" fetch -q origin
git -C "$REPO" checkout -q -B develop origin/develop
printf 'ahead\n' >"$REPO/ahead.txt"
git -C "$REPO" add ahead.txt
git -C "$REPO" commit -q -m "local only"
AHEAD=$(git -C "$REPO" rev-parse HEAD)
run env BASIC_ROOT="$REPO" "$SCRIPT"
assert_rc 1 "refuses when checked-out develop is ahead of origin"
assert_contains "$T_ERR" "ahead" "names the ahead state"
assert_eq "$AHEAD" "$(git -C "$REPO" rev-parse develop)" "local-only commit kept"

# same for a develop ref that is not checked out
git -C "$REPO" checkout -q -b feature/z
run env BASIC_ROOT="$REPO" "$SCRIPT"
assert_rc 1 "refuses when the develop ref is ahead of origin"
assert_contains "$T_ERR" "ahead" "names the ahead state without checkout"
assert_eq "$AHEAD" "$(git -C "$REPO" rev-parse develop)" "local-only commit kept without checkout"
git -C "$REPO" checkout -q -B develop origin/develop
git -C "$REPO" branch -q -D feature/z

# invoked from a linked worktree while develop is checked out in the main working copy (shared working copy setup)
WT="$T_DIR/wt"
git -C "$REPO" worktree add -q -b feature/w "$WT" origin/develop
advance merge4
run env BASIC_ROOT="$WT" "$SCRIPT"
assert_rc 0 "syncs the working copy holding develop when run from a linked worktree"
assert_eq "$(git -C "$OTHER" rev-parse HEAD)" "$(git -C "$REPO" rev-parse HEAD)" "main working copy equals origin/develop"
assert_eq 0 "$(git -C "$REPO" rev-list --count develop...origin/develop)" "no difference to origin/develop"
test -f "$REPO/merge4.txt" && pass "files of the merge are in the working copy" || fail "files of the merge are in the working copy"
assert_eq "feature/w" "$(git -C "$WT" symbolic-ref --short HEAD)" "linked worktree unchanged"
advance merge5
printf 'dirty\n' >>"$REPO/a.txt"
run env BASIC_ROOT="$WT" "$SCRIPT"
assert_rc 1 "refuses a dirty working copy that holds develop (run from a linked worktree)"
assert_contains "$T_ERR" "uncommitted changes" "names the reason in the linked worktree case"
git -C "$REPO" checkout -q -- a.txt

run env BASIC_ROOT="$REPO" "$SCRIPT" nonexistent
assert_rc 1 "fails for an unknown branch"

finish
