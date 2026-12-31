#!/bin/bash
# Test for the per-locale translate loop (bin/lib/translate-set.sh, #946): accepted answers, the deterministic check,
# the single retry with fed-back problems, kept files, the lock and the unload. ai-ollama.sh and the HTTP API are stubs.
. "$(dirname "$0")/lib.sh"

export BASIC_ROOT="$T_DIR/root" AI_LOG_DIR="$T_DIR/log" AI_LOG_STATE_DIR="$T_DIR/state" AI_OLLAMA_LOCK="$T_DIR/ollama.lock"
export OLLAMA_BASE_URL=http://localhost:11434 AI_OLLAMA_LOCK_POLL=1 AI_OLLAMA_LOCK_WAIT=1
unset OLLAMA_MODEL AI_OLLAMA_LOCK_HELD
mkdir -p "$BASIC_ROOT/bin/lib" "$T_DIR/answers"
cp "$T_ROOT/bin/lib/"{common,translate-set,ollama-lock}.sh "$BASIC_ROOT/bin/lib/"
# Stub of the single-call helper: answer file <lang>.<call number>; the prompt is kept for the feedback check.
cat >"$BASIC_ROOT/bin/ai-ollama.sh" <<'EOF'
#!/bin/bash
lang=$(sed -n 's/^Translate to \([a-z]*\)\..*/\1/p' "$2" | head -n 1)
n=$(($(cat "$T_DIR/answers/$lang.n" 2>/dev/null || echo 0) + 1))
echo "$n" >"$T_DIR/answers/$lang.n"
cp "$2" "$T_DIR/answers/$lang.prompt.$n"
cat "$T_DIR/answers/$lang.$n" 2>/dev/null || cat "$T_DIR/answers/$lang.last"
EOF
chmod +x "$BASIC_ROOT/bin/ai-ollama.sh"
export T_DIR

SRC="$BASIC_ROOT/i18n/en/app.json"
mkdir -p "$BASIC_ROOT/i18n/en"
printf '{"title":"Hello {{name}}","nested":{"count":"{count} items"},"empty":""}\n' >"$SRC"
stub_api_init
stub_route POST '^/api/generate$' 200 '{"done":true}'

echo '== accepted answer; remarks and fence dropped; unload sent'
printf '```json\n{"title":"Hallo {{name}}","nested":{"count":"{count} Einträge"},"empty":""}\n```\n---\nUncertain: none\n' >"$T_DIR/answers/de.last"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$SRC" de
assert_rc 0 'exit 0'
assert_eq 'Hallo {{name}}' "$(jq -r .title "$BASIC_ROOT/i18n/de/app.json")" 'de written'
assert_eq 1 "$(requests_matching '^POST /api/generate$')" 'model unloaded once'
assert_contains "$STUB_API_DIR/bodies/1.json" '"keep_alive": 0' 'unload with keep_alive 0'
[ ! -d "$AI_OLLAMA_LOCK" ] && pass 'lock released' || fail 'lock released'

echo '== existing target kept; --overwrite replaces it'
printf '{"title":"x"}\n' >"$BASIC_ROOT/i18n/de/app.json"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$SRC" de
assert_eq 'x' "$(jq -r .title "$BASIC_ROOT/i18n/de/app.json")" 'existing file untouched'
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" --overwrite "$SRC" de
assert_eq 'Hallo {{name}}' "$(jq -r .title "$BASIC_ROOT/i18n/de/app.json")" '--overwrite replaced it'

echo '== bad answer then good: one retry with the problems fed back'
printf '{"title":"Hola","nested":{"count":"{count} elementos"},"empty":""}\n' >"$T_DIR/answers/es.1"
printf '{"title":"Hola {{name}}","nested":{"count":"{count} elementos"},"empty":""}\n' >"$T_DIR/answers/es.2"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$SRC" es
assert_rc 0 'exit 0 after the retry'
assert_contains "$T_DIR/answers/es.prompt.2" 'placeholders differ at title' 'retry prompt names the problem'
assert_eq 'Hola {{name}}' "$(jq -r .title "$BASIC_ROOT/i18n/es/app.json")" 'es written from the second answer'

echo '== failing twice: nothing written, other locales still done, exit 1'
printf '{"title":"Salut {{name}}"}\n' >"$T_DIR/answers/fr.last"
printf '{"title":"Hallo {{name}}","nested":{"count":"{count} items"},"empty":""}\n' >"$T_DIR/answers/nl.last"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$SRC" fr,nl
assert_rc 1 'exit 1'
assert_eq 2 "$(cat "$T_DIR/answers/fr.n")" 'exactly one retry'
[ ! -e "$BASIC_ROOT/i18n/fr/app.json" ] && pass 'fr not written' || fail 'fr not written'
assert_file "$BASIC_ROOT/i18n/nl/app.json" 'nl written'
assert_contains "$T_ERR" 'missing key: nested.count' 'problem reported'

echo '== empty value and invalid JSON are rejected'
printf '{"title":"","nested":{"count":"{count} x"},"empty":""}\n' >"$T_DIR/answers/it.last"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$SRC" it
assert_rc 1 'empty title rejected'
assert_contains "$T_ERR" 'empty or non-string value: title' 'empty named'
printf 'Sorry, I cannot do that\n' >"$T_DIR/answers/pl.last"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$SRC" pl
assert_rc 1 'prose rejected'
assert_contains "$T_ERR" 'rejected after retry' 'prose reported'

echo '== lock held by a live process: exit 2 after the wait; Ollama failure propagates'
mkdir "$AI_OLLAMA_LOCK"
printf 'pid=%s role=test\n' "$$" >"$AI_OLLAMA_LOCK/owner"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" --overwrite "$SRC" de
assert_rc 2 'exit 2 on a held lock'
assert_contains "$T_ERR" 'Ollama lock still held' 'holder named'
rm -rf "$AI_OLLAMA_LOCK"
printf '#!/bin/bash\necho "ERROR: Ollama not reachable" >&2\nexit 2\n' >"$BASIC_ROOT/bin/ai-ollama.sh"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" --overwrite "$SRC" de
assert_rc 2 'Ollama exit 2 propagates'
[ ! -d "$AI_OLLAMA_LOCK" ] && pass 'lock released on failure' || fail 'lock released on failure'

echo '== a live owner of another user (kill -0 gives EPERM) still holds the lock'
mkdir "$AI_OLLAMA_LOCK"
printf 'pid=1 role=test\n' >"$AI_OLLAMA_LOCK/owner"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" --overwrite "$SRC" de
assert_rc 2 'exit 2, not a dead-owner message'
assert_contains "$T_ERR" 'Ollama lock still held' 'pid 1 counts as alive'
rm -rf "$AI_OLLAMA_LOCK"

echo '== the source stays inside the repository'
mkdir -p "$T_DIR/outside/en" && cp "$SRC" "$T_DIR/outside/en/app.json"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$T_DIR/outside/en/app.json" de
assert_rc 1 'outside source refused'
assert_contains "$T_ERR" 'outside the repository' 'reason named'
ln -sf "$T_DIR/outside/en/app.json" "$BASIC_ROOT/i18n/en/link.json"
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$BASIC_ROOT/i18n/en/link.json" de
assert_rc 1 'symlinked source refused'

echo '== input validation'
run /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$T_DIR/other.json" de
assert_rc 1 'missing file refused'
finish
