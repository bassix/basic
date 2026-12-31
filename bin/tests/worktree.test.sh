#!/bin/bash
# Tests for bin/worktree.sh and the Graphify index after scripted checkouts (#517): worktree and sync call the wrapper
# of the script copy with --root <checkout>. A stub wrapper records the calls; no Graphify tool is installed.
. "$(dirname "$0")/lib.sh"

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
SCRIPTS="$T_DIR/scripts/bin"
mkdir -p "$SCRIPTS/lib"
cp "$T_ROOT/bin/worktree.sh" "$T_ROOT/bin/sync.sh" "$SCRIPTS/"
cp "$T_ROOT/bin/lib/common.sh" "$T_ROOT/bin/lib/resource-gate.sh" "$SCRIPTS/lib/"
CALLS="$T_DIR/graphify-calls"
cat >"$SCRIPTS/graphify.sh" <<'SH'
#!/bin/bash
printf '%s\n' "$*" >>"$GRAPHIFY_CALLS"
exit "${GRAPHIFY_RC:-0}"
SH
chmod +x "$SCRIPTS/graphify.sh"
export GRAPHIFY_CALLS="$CALLS"

ORIGIN="$T_DIR/origin.git"
REPO="$(cd "$T_DIR" && pwd -P)/repo"
git init -q --bare "$ORIGIN"
git init -q -b main "$REPO"
git -C "$REPO" config user.name test
git -C "$REPO" config user.email test@example.invalid
mkdir -p "$REPO/bin/lib"
printf '.cache/\n.env\n' >"$REPO/.gitignore"
printf '# placeholder: the stub wrapper only needs the file\n' >"$REPO/bin/lib/graphify.py"
cat >"$REPO/bin/agent-setup.sh" <<'SH'
#!/bin/bash
printf 'BASIC_GRAPHIFY=%s\n' "${BASIC_GRAPHIFY:-unset}" >"$(dirname "$0")/../agent-setup.ran"
SH
chmod +x "$REPO/bin/agent-setup.sh"
git -C "$REPO" add -A
git -C "$REPO" commit -q -m init
git -C "$REPO" remote add origin "$ORIGIN"
git -C "$REPO" push -q origin main
git -C "$REPO" checkout -q -b develop
printf 'develop\n' >"$REPO/develop.txt"
git -C "$REPO" add develop.txt
git -C "$REPO" commit -q -m develop
git -C "$REPO" push -q -u origin develop
printf 'SECRET=local\n' >"$REPO/.env"
export BASIC_ROOT="$REPO"
SCRIPT="$SCRIPTS/worktree.sh"

echo "== make graphify is the one command after clone, checkout and pull"
run make -s -n -C "$T_ROOT" graphify
assert_eq "$(cat "$T_OUT")" "bin/graphify.sh ensure" "the target runs ensure for this checkout"

echo "== argument checks"
run "$SCRIPT"
assert_rc 1 "no arguments print the usage"
assert_contains "$T_ERR" "Usage: bin/worktree.sh" "names the usage"
run "$SCRIPT" 12a demo
assert_rc 1 "the issue must be a number"
run "$SCRIPT" 12 Bad_Name
assert_rc 1 "the short name is lower case with hyphens"
run "$SCRIPT" 12 two--hyphens
assert_rc 1 "double hyphens are refused"
run "$SCRIPT" 12 trailing-
assert_rc 1 "a trailing hyphen is refused"
run "$SCRIPT" 12 demo release
assert_rc 1 "release branches are not created here"
assert_eq "$(count_files "$REPO/.cache" '*')" 0 "nothing is created on refusal"

echo "== a feature worktree"
RESOURCE_GATE_WORKTREES_WARN=1 run "$SCRIPT" 42 demo
assert_contains "$T_ERR" 'make tidy ARGS="--dry-run"' "creation warns at the configured emergency threshold"
assert_rc 0 "creates the worktree"
TREE="$REPO/.cache/worktrees/42"
assert_eq "$(git -C "$TREE" rev-parse --abbrev-ref HEAD)" feature/42-demo "branch with the issue in its name"
assert_eq "$(git -C "$TREE" rev-parse HEAD)" "$(git -C "$REPO" rev-parse refs/remotes/origin/develop)" "starts at origin/develop"
assert_eq "$(readlink "$TREE/.env")" ../../../.env ".env is a relative link to the shared file"
assert_eq "$(cat "$TREE/.env")" SECRET=local "the link resolves to the main copy's .env"
assert_eq "$(cat "$TREE/agent-setup.ran" 2>/dev/null)" BASIC_GRAPHIFY=0 "agent setup runs without its own index build"
assert_eq "$(cat "$CALLS")" "ensure --root $TREE" "the index is ensured once by the trusted wrapper"
assert_contains "$T_ERR" "Worktree ready" "reports the result"

run "$SCRIPT" 42 demo
assert_rc 1 "an existing worktree is never overwritten"
assert_contains "$T_ERR" "exists already" "names the reason"

echo "== from a linked worktree, as hotfix, without and with a failing index"
: >"$CALLS"
run env BASIC_ROOT="$TREE" "$SCRIPT" 43 urgent hotfix
assert_rc 0 "a hotfix worktree is created from a linked worktree"
assert_eq "$(git -C "$REPO/.cache/worktrees/43" rev-parse HEAD)" "$(git -C "$REPO" rev-parse refs/remotes/origin/main)" "a hotfix starts at origin/main"
assert_eq "$(git -C "$REPO/.cache/worktrees/43" rev-parse --abbrev-ref HEAD)" hotfix/43-urgent "hotfix branch name"
: >"$CALLS"
run env BASIC_GRAPHIFY=0 "$SCRIPT" 44 quiet
assert_rc 0 "BASIC_GRAPHIFY=0 skips the index"
assert_eq "$(cat "$CALLS")" "" "the wrapper is not called"
run env GRAPHIFY_RC=1 "$SCRIPT" 45 nograph
assert_rc 0 "a failing index build does not undo the worktree"
assert_contains "$T_ERR" "WARNING: no current Graphify index" "but it warns"
assert_file "$REPO/.cache/worktrees/45/develop.txt" "the worktree stays usable"

echo "== sync ensures the index of the fast-forwarded checkout"
OTHER="$T_DIR/other"
git clone -q -b develop "$ORIGIN" "$OTHER"
git -C "$OTHER" config user.name test
git -C "$OTHER" config user.email test@example.invalid
printf 'merge\n' >"$OTHER/merge.txt"
git -C "$OTHER" add merge.txt
git -C "$OTHER" commit -q -m merge
git -C "$OTHER" push -q origin develop
: >"$CALLS"
run "$SCRIPTS/sync.sh"
assert_rc 0 "sync fast-forwards develop"
assert_eq "$(cat "$CALLS")" "ensure --root $REPO" "sync ensures the index of the checkout it moved"
: >"$CALLS"
run "$SCRIPTS/sync.sh"
assert_eq "$(cat "$CALLS")" "ensure --root $REPO" "an unchanged checkout is checked again; ensure itself decides"

echo "== the prompt hooks of the templates never block a prompt"
hook_command() {
	python3 -c 'import json, sys
print([h["hooks"][0]["command"] for h in json.load(open(sys.argv[1]))["hooks"]["UserPromptSubmit"]
       if "graphify.sh" in h["hooks"][0]["command"]][0])' "$T_ROOT/.agents/templates/$1"
}
CLAUDE_HOOK=$(hook_command claude-settings.json)
CODEX_HOOK=$(hook_command codex-hooks.json)
: >"$CALLS"
run env CLAUDE_PROJECT_DIR="$T_DIR/scripts" bash -c "$CLAUDE_HOOK"
assert_rc 0 "Claude hook: a current index passes"
assert_eq "$(cat "$CALLS")" "ensure --quiet --hook" "Claude hook: ensure runs in hook mode"
run env CLAUDE_PROJECT_DIR="$T_DIR/scripts" GRAPHIFY_RC=2 bash -c "$CLAUDE_HOOK"
assert_rc 1 "Claude hook: exit code 2 (blocking in Claude Code) becomes 1"
run env CLAUDE_PROJECT_DIR="$T_DIR/missing" bash -c "$CLAUDE_HOOK"
assert_rc 0 "Claude hook: a checkout without the wrapper is skipped"
cp "$SCRIPTS/graphify.sh" "$REPO/bin/graphify.sh"
: >"$CALLS"
run bash -c "cd '$REPO/bin/lib' && $CODEX_HOOK"
assert_rc 0 "Codex hook: runs the wrapper of the checkout it is in"
assert_eq "$(cat "$CALLS")" "ensure --quiet --hook" "Codex hook: ensure runs in hook mode"
run env GRAPHIFY_RC=2 bash -c "cd '$REPO' && $CODEX_HOOK"
assert_rc 1 "Codex hook: exit code 2 becomes 1"
run bash -c "cd '$T_DIR' && $CODEX_HOOK"
assert_rc 0 "Codex hook: outside a repository nothing runs"
finish
