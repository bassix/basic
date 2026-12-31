#!/bin/bash
# Optional reasoning effort reaches codex exec; no model or network is called.
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/ai-codex.sh"
export BASIC_ROOT="$T_DIR/repo" CODEX_HOME="$T_DIR/codex-home"
export AI_LOG_DIR="$T_DIR/log" AI_LOG_STATE_DIR="$T_DIR/state" AI_ISSUE=1658
export AI_CODEX_WORK="$T_DIR/work" AI_CODEX_REVIEW_LOCK="$T_DIR/review.lock"
export STUB_CODEX_DIR="$T_DIR/codex" AI_CODEX_TIMEOUT=30
mkdir -p "$BASIC_ROOT" "$CODEX_HOME" "$STUB_CODEX_DIR"
printf 'Check the model assignments.\n' >"$T_DIR/prompt.md"
printf 'Verdict: approved\n' >"$STUB_CODEX_DIR/answer.txt"
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}' >"$STUB_CODEX_DIR/events.jsonl"

unset AI_CODEX_EFFORT
run "$SCRIPT" review "$T_DIR/prompt.md"
assert_rc 0 "review succeeds without an effort override"
assert_contains "$STUB_CODEX_DIR/argv.log" "exec --sandbox read-only --json" "the existing exec options remain"
assert_not_contains "$STUB_CODEX_DIR/argv.log" "model_reasoning_effort" "unset effort leaves the Codex configuration in control"

: >"$STUB_CODEX_DIR/argv.log"
AI_CODEX_EFFORT=medium run "$SCRIPT" review "$T_DIR/prompt.md"
assert_rc 0 "review succeeds with medium effort"
assert_contains "$STUB_CODEX_DIR/argv.log" "-c model_reasoning_effort=medium" "medium effort reaches the Codex command line"

: >"$STUB_CODEX_DIR/argv.log"
AI_CODEX_EFFORT='' run "$SCRIPT" review "$T_DIR/prompt.md"
assert_rc 0 "review succeeds with empty effort"
assert_not_contains "$STUB_CODEX_DIR/argv.log" "model_reasoning_effort" "empty effort also keeps the Codex configuration"

finish
