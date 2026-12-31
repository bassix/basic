#!/bin/bash
# Tests for #50: a log entry carries the issue of the worktree the agent works in and lands in the one log of the main
# working copy. Order: AI_ISSUE, branch of the hook's cwd (worktree of this repository), branch of BASIC_ROOT, null.
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
unset AI_LOG_DIR AI_LOG_STATE_DIR AI_ISSUE BASIC_ROOT JOURNAL_CWD

# A main working copy on develop with bin/, a linked worktree on feature/77-x below .cache/worktrees/, and a foreign
# repository on feature/88-y.
MAIN="$T_DIR/main"
git init -q -b develop "$MAIN"
git -C "$MAIN" config user.name Test
git -C "$MAIN" config user.email test@example.invalid
cp -R "$T_ROOT/bin" "$MAIN/bin"
printf '.cache/\nai-log/\n' >"$MAIN/.gitignore"
git -C "$MAIN" add .gitignore bin
git -C "$MAIN" commit -q -m init
WORK="$MAIN/.cache/worktrees/77"
git -C "$MAIN" worktree add -q -b feature/77-x "$WORK"
FOREIGN="$T_DIR/foreign"
git init -q -b feature/88-y "$FOREIGN"
git -C "$FOREIGN" -c user.name=Test -c user.email=test@example.invalid commit -q --allow-empty -m foreign
assert_eq "feature/88-y" "$(git -C "$FOREIGN" rev-parse --abbrev-ref HEAD)" "the foreign branch resolves, so only the repository check can reject it"

# prompt <script-root> <cwd> <session> writes one prompt entry through the hook of <script-root>.
prompt() {
	jq -n --arg cwd "$2" --arg s "$3" '{session_id: $s, cwd: $cwd, prompt_id: $s, hook_event_name: "UserPromptSubmit", prompt: "Work on it."}' |
		"$1/bin/ai-log.sh" claude-code prompt >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}
issue_of() {
	sed -n 's/^issue: //p' "$(grep -l "^session: $1\$" "$MAIN"/ai-log/*/*/*/*.md)"
}

echo "# Hooks of the main working copy, agent working in the linked worktree (the case of #50)"
prompt "$MAIN" "$WORK" s-main-in-work
assert_rc 0 "hook exits with 0"
assert_eq "77" "$(issue_of s-main-in-work)" "issue from the branch of the cwd worktree"

echo "# Hooks of the linked worktree write into the log of the main working copy"
prompt "$WORK" "$WORK" s-work
assert_eq "77" "$(issue_of s-work)" "issue from the worktree"
assert_eq 0 "$(count_files "$WORK/ai-log" '*.md')" "no log inside the worktree"
assert_eq 2 "$(count_files "$MAIN/ai-log" '*/*/*/*.md')" "both entries in the central log"

echo "# Fallbacks: cwd outside the repository or on develop, then the branch of BASIC_ROOT"
prompt "$WORK" "$FOREIGN" s-foreign
assert_eq "77" "$(issue_of s-foreign)" "foreign repository: branch of BASIC_ROOT, not feature/88"
prompt "$MAIN" "$FOREIGN" s-foreign-main
assert_eq "null" "$(issue_of s-foreign-main)" "foreign repository from the main working copy on develop: null"
prompt "$WORK" "$MAIN" s-develop
assert_eq "77" "$(issue_of s-develop)" "cwd on develop: branch of BASIC_ROOT"
prompt "$MAIN" "$T_DIR/missing" s-missing
assert_eq "null" "$(issue_of s-missing)" "cwd that does not exist: previous behavior"

echo "# A relative AI_LOG_DIR (as in .env.dist) resolves against the main working copy, not the current directory"
(cd "$WORK" && AI_LOG_DIR=ai-log prompt "$WORK" "$WORK" s-relative)
assert_eq "77" "$(issue_of s-relative)" "entry in the central log"
assert_eq 0 "$(count_files "$WORK/ai-log" '*.md')" "still no log inside the worktree"

echo "# AI_ISSUE wins"
AI_ISSUE=5 prompt "$MAIN" "$WORK" s-env
assert_eq "5" "$(issue_of s-env)" "AI_ISSUE before the cwd branch"

finish
