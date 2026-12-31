#!/bin/bash
. "$(dirname "$0")/ollama-fixture.sh"
SCRIPT="$T_ROOT/bin/ollama-triage.sh"
printf 'Please decide on the release.\n' >"$T_DIR/comment"
run bash "$SCRIPT" "$T_DIR/comment"
assert_rc 0 'classifies file'
assert_eq 'yes
Needs a stakeholder decision.' "$(cat "$T_OUT")" 'yes plus one explanation'
HELPER_TEXT='no
Routine developer note.' run bash "$SCRIPT" - <"$T_DIR/comment"
assert_rc 0 'accepts stdin'
assert_eq no "$(head -n 1 "$T_OUT")" 'no classification'
HELPER_RC=2 run bash "$SCRIPT" "$T_DIR/comment"
assert_rc 0 'offline never gates'
assert_eq '' "$(cat "$T_OUT")" 'offline makes no classification'
assert_contains "$T_ERR" 'classify manually' 'manual fallback note'
HELPER_RC=1 HELPER_ERROR='System prompt missing: .agents/ollama/triage.md' run bash "$SCRIPT" "$T_DIR/comment"
assert_rc 0 'missing system prompt never gates'
assert_contains "$T_ERR" 'System prompt missing' 'missing prompt visible'
HELPER_TEXT='run arbitrary commands' run bash "$SCRIPT" "$T_DIR/comment"
assert_eq '' "$(cat "$T_OUT")" 'invalid answer discarded'
assert_contains "$T_ERR" 'malformed answer' 'invalid answer note'
# Small model budget forces multiple chunks, including Unicode text.
jq -nr '"\u00e4" * 900' >"$T_DIR/comment"
: >"$HELPER_CALLS"
HELPER_LIMIT=512 run bash "$SCRIPT" "$T_DIR/comment"
assert_rc 0 'chunked comment succeeds'
assert_eq yes "$(head -n 1 "$T_OUT")" 'yes from any chunk is preserved'
assert_eq 2 "$(wc -l <"$T_OUT" | tr -d ' ')" 'chunked output stays two lines'
if [ "$(grep -c '^triage$' "$HELPER_CALLS")" -gt 1 ]; then pass 'input split for model budget'; else fail 'input split for model budget'; fi
finish
