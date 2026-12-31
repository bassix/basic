#!/bin/bash
. "$(dirname "$0")/ollama-fixture.sh"
SCRIPT="$T_ROOT/bin/i18n-fill.sh"
base="$BASIC_ROOT/frontend/libs/demo/i18n"
mkdir -p "$base/en" "$base/de"
echo '{"home":{"hello":"Hello {{name}}","keep":"Keep {{name}}"}}' >"$base/en/demo.json"
echo '{"home":{"hello":"Hello {{name}}","keep":"Already translated"}}' >"$base/de/demo.json"
run bash "$SCRIPT"
assert_rc 0 'fills missing languages and English leaves'
assert_eq 'Translated {{name}}' "$(jq -r '.home.hello' "$base/de/demo.json")" 'nested English leaf replaced'
assert_eq 'Already translated' "$(jq -r '.home.keep' "$base/de/demo.json")" 'existing translation preserved'
for lang in pl fr es nl it; do
	assert_eq 'Translated {{name}}' "$(jq -r '.home.hello' "$base/$lang/demo.json")" "$lang missing file filled"
done
assert_contains "$HELPER_CALLS" 'translate' 'uses translate role'
assert_contains "$HELPER_CALLS" 'Translate to it' 'includes target language'
cp "$base/en/demo.json" "$base/de/demo.json"
cp "$base/de/demo.json" "$T_DIR/before"
HELPER_RC=2 run bash "$SCRIPT"
assert_rc 0 'offline is never a gate'
assert_contains "$T_ERR" 'no language files changed' 'offline note'
assert_eq "$(cat "$T_DIR/before")" "$(cat "$base/de/demo.json")" 'offline leaves input unchanged'
HELPER_TEXT=Broken run bash "$SCRIPT"
assert_rc 0 'bad placeholders degrade'
assert_contains "$T_ERR" 'invalid translation placeholders' 'reports malformed translation'
assert_eq "$(cat "$T_DIR/before")" "$(cat "$base/de/demo.json")" 'malformed result never writes'
HELPER_RC=1 HELPER_ERROR='System prompt missing: .agents/ollama/translate.md' run bash "$SCRIPT"
assert_rc 0 'missing role prompt never gates'
assert_contains "$T_ERR" 'System prompt missing' 'missing role prompt remains visible'
assert_eq "$(cat "$T_DIR/before")" "$(cat "$base/de/demo.json")" 'missing role leaves files unchanged'
HELPER_TEXT='Hallo {{name}}
---
Uncertain: none' run bash "$SCRIPT"
assert_rc 0 'draft with trailing remarks'
assert_eq 'Hallo {{name}}' "$(jq -r '.home.hello' "$base/de/demo.json")" 'uncertainty remarks after --- are dropped'
finish
