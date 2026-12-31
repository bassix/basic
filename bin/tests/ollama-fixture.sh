# shellcheck shell=bash
# Shared isolated checkout and advisory-model stub; no real model, secrets or network.
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR/root" AI_LOG_DIR="$T_DIR/log" AI_LOG_STATE_DIR="$T_DIR/state"
mkdir -p "$BASIC_ROOT/bin/lib"
cp "$T_ROOT/bin/lib/"{common,journal,ollama-helpers}.sh "$BASIC_ROOT/bin/lib/"
export HELPER_CALLS="$T_DIR/calls"
: >"$HELPER_CALLS"
cat >"$BASIC_ROOT/bin/ai-ollama.sh" <<'SH'
#!/bin/bash
if [ "${HELPER_RC:-0}" != 0 ]; then
  echo "ERROR: ${HELPER_ERROR:-Ollama not reachable}" >&2
  exit "$HELPER_RC"
fi
if [ "$1" = --input-limit ]; then echo "${HELPER_LIMIT:-8192}"; exit 0; fi
printf '%s\n' "$1" >>"$HELPER_CALLS"
cat "$2" >>"$HELPER_CALLS"
printf '\n' >>"$HELPER_CALLS"
case "$1" in
translate) printf '%s\n' "${HELPER_TEXT:-Translated {{name}}}" ;;
triage) printf '%s\n' "${HELPER_TEXT:-yes
Needs a stakeholder decision.}" ;;
summarize-log) printf '%s\n' "${HELPER_TEXT:-Job: scripts
Step: test
file.sh:42: failure
Likely cause: fixture mismatch.}" ;;
esac
SH
chmod +x "$BASIC_ROOT/bin/ai-ollama.sh"
unset HELPER_RC HELPER_ERROR HELPER_TEXT HELPER_LIMIT
