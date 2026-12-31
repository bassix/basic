#!/bin/bash
# Local helper Ollama with prompt log (plan/10-foundation/10-tooling.md: R-10-01 to R-10-03, R-10-08, R-10-09, AK-10-04).
# Usage: bin/ai-ollama.sh <role> <prompt-file> [file]
#   role          review-doc | translate | commit-check | testdata | summarize-log | triage
#   prompt-file   Task for the model
#   file          optional: exactly one file to be checked or edited (placed before the task, header "File: <path>")
#   translate-set [--overwrite] <en-file.json> [lang,…]   per-locale loop over `translate` with a deterministic check and one
#                 retry (bin/lib/translate-set.sh), under the Ollama lock (bin/lib/ollama-lock.sh)
# Output: stdout only the answer text; stderr messages and the paths of the two log entries; both channels
# redacted like the log (bin/lib/journal.sh)
#   (prompt: <sender>-ollama, answer: ollama-<sender>, sender = AI_LOG_PEER, default claude-code).
# Exit codes: 0 answer received; 1 error (input, size, call); 2 Ollama unreachable (AK-10-04).
# Ollama is a helper tool and not a blocker (R-10-09): on exit 2 the calling agent continues without the pre-review
#   and notes in the PR that Ollama was unreachable.
# Security: local models only, no proxy. Context comes from /api/show; byte counts conservatively bound tokens.
# --input-limit <role> prints available input bytes, excluding the system prompt and response reserve.
# Environment (environment before .env): OLLAMA_BASE_URL (default http://localhost:11434), OLLAMA_MODEL (default gemma4:12b),
#   AI_LOG_PEER, AI_ISSUE, AI_LOG_DIR, AI_LOG_STATE_DIR. Ollama itself runs with: make ollama (bin/ollama.sh)
set -u

DEFAULT_MODEL='gemma4:12b'

"$(dirname "$0")/factory-stop.sh" check || exit 7
# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/journal.sh
. "$BASIC_ROOT/bin/lib/journal.sh"

# Several calls under one lock: handled by its own script (no crew, #946).
if [ "${1:-}" = translate-set ]; then
	shift
	exec /bin/bash "$BASIC_ROOT/bin/lib/translate-set.sh" "$@"
fi

usage() {
	cat >&2 <<'EOF'
Usage: bin/ai-ollama.sh <role> <prompt-file> [file]
  role: review-doc | translate | commit-check | testdata | summarize-log | triage
  bin/ai-ollama.sh --input-limit <role>
EOF
	exit 1
}

# check_input_file <label> <path> checks the path (no leading '-', no control characters) and readability.
check_input_file() {
	local label=$1 path=$2
	case "$path" in
	*[[:cntrl:]]*) die "$label contains control characters" ;;
	'') die "$label is missing" ;;
	-*) die "$label must not start with '-': $path" ;;
	esac
	[ -f "$path" ] && [ -r "$path" ] || die "$label is not a readable file: $path"
}

# cat_nl <file> prints the file and adds a missing trailing newline.
cat_nl() {
	cat "$1"
	[ -n "$(tail -c 1 "$1")" ] && printf '\n'
	return 0
}

# write_answer <text-file> <extra-yaml> writes the answer entry (ollama → sender of the task).
write_answer() {
	local body=$1 extra=$2
	journal_reset
	J_AGENT=ollama J_SENDER=ollama J_RECIPIENT=$PEER J_EVENT=answer J_SESSION=$SESSION J_TURN=1
	J_ANSWERS=${PROMPT_ENTRY#ai-log/} J_MODEL=$(sanitize_id "${RESP_MODEL:-$MODEL}") J_EXTRA=$extra
	journal_write "$body" || info "ai-log: answer entry could not be written"
	ANSWER_ENTRY=$JOURNAL_FILE
}

[ $# -ge 2 ] && [ $# -le 3 ] || usage
LIMIT_ONLY=0
if [ "$1" = --input-limit ]; then LIMIT_ONLY=1; shift; [ $# = 1 ] || usage; fi
ROLE=$1
PROMPT_FILE=${2:-}
INPUT_FILE=${3:-}

require_cmd jq curl git

case "$ROLE" in
review-doc | translate | commit-check | testdata | summarize-log | triage) ;;
*) die "unknown role '$ROLE' (allowed: review-doc, translate, commit-check, testdata, summarize-log, triage)" ;;
esac
SYSTEM_FILE="$BASIC_ROOT/.agents/ollama/$ROLE.md"
[ -f "$SYSTEM_FILE" ] || die "System prompt missing: .agents/ollama/$ROLE.md"
if [ "$LIMIT_ONLY" = 0 ]; then
	check_input_file 'Prompt file' "$PROMPT_FILE"
	[ -s "$PROMPT_FILE" ] || die "Prompt file is empty: $PROMPT_FILE"
	[ -z "$INPUT_FILE" ] && [ $# -eq 3 ] && die 'File missing (empty third parameter)'
	[ -n "$INPUT_FILE" ] && check_input_file 'File' "$INPUT_FILE"
fi

# Match active browser commands before making any request that could load a model.
if pgrep -f '(^|[[:space:]/])(e2e[.]sh|playwright)([[:space:]]|$)|/(@playwright/test|playwright)/cli[.]js' >/dev/null 2>&1; then
	die_with 2 'Ollama skipped: Playwright/e2e is active; browser tests need the memory'
fi

# Local address only: no cloud, no detour via credentials in the URL (anchors ^…$, host and port only).
BASE=$(env_value OLLAMA_BASE_URL)
BASE=${BASE:-http://localhost:11434}
while [ "${BASE%/}" != "$BASE" ]; do BASE=${BASE%/}; done
case "$BASE" in *[[:cntrl:]]*) die 'OLLAMA_BASE_URL contains control characters' ;; esac
printf '%s\n' "$BASE" | grep -Eq '^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$' ||
	die "OLLAMA_BASE_URL '$BASE' is not local (allowed: localhost, 127.0.0.1, [::1]); no cloud"

MODEL=$(env_value OLLAMA_MODEL)
MODEL=${MODEL:-$DEFAULT_MODEL}
if [ "$ROLE" = review-doc ]; then
	MODEL=$(env_value OLLAMA_MODEL_REVIEW_DOC)
	MODEL=${MODEL:-qwen3-coder-next:q4_K_M}
fi
KEEP_ALIVE=$(env_value OLLAMA_KEEP_ALIVE)
case "$MODEL" in
'' | -* | *[!A-Za-z0-9._:/-]*) die "OLLAMA_MODEL '$MODEL' is not a valid model name" ;;
esac
case "$(printf '%s' "$MODEL" | tr 'A-Z' 'a-z')" in
*cloud*) die "OLLAMA_MODEL '$MODEL' is a cloud model; only local models are allowed" ;;
esac

# No proxy: a proxy would pass prompt and file content on to a foreign machine.
NO_PROXY='*' no_proxy='*'
export NO_PROXY no_proxy

TMP=$(mktemp -d "${TMPDIR:-/tmp}/basic-ollama.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

# R-10-09: check the server before anything is logged or sent.
"$(dirname "$0")/factory-stop.sh" check || exit 7
if ! curl -sS --fail --max-time 5 -o "$TMP/version.json" "$BASE/api/version" 2>"$TMP/curl.err" ||
	! jq -e '(.version | type) == "string"' "$TMP/version.json" >/dev/null 2>&1; then
	if [ -s "$TMP/curl.err" ]; then
		journal_redact "$TMP/curl.err" "$TMP/curl.red"
		info "curl: $(head -n 1 "$TMP/curl.red")"
	fi
	die_with 2 "Ollama not reachable at $BASE. Start with: OLLAMA_NO_CLOUD=1 ollama serve"
fi

# Installed metadata is available after pull; unavailable context takes the non-gate path.
jq -n --arg model "$MODEL" '{model: $model}' >"$TMP/show-request.json"
"$(dirname "$0")/factory-stop.sh" check || exit 7
if ! curl -sS --fail --max-time 10 -H 'Content-Type: application/json' \
	--data-binary "@$TMP/show-request.json" -o "$TMP/show.json" "$BASE/api/show" 2>"$TMP/curl.err"; then
	die_with 2 "Ollama model metadata unavailable for $MODEL; pull the model first"
fi
NUM_CTX=$(jq -er '[.model_info | to_entries[] | select(.key | endswith(".context_length")) | .value |
	select(type == "number" and . >= 1024 and . == floor)] | min // empty' "$TMP/show.json") ||
	die_with 2 "Ollama context length missing for $MODEL; pull the model first"
MAX_TOKENS=$((NUM_CTX * 3 / 4))
SYS_CHARS=$(wc -c <"$SYSTEM_FILE" | tr -d ' ')
[ "$MAX_TOKENS" -gt "$((SYS_CHARS + 512))" ] || die_with 2 "Ollama context too small for the $ROLE system prompt"
[ "$LIMIT_ONLY" = 0 ] || { echo "$((MAX_TOKENS - SYS_CHARS - 512))"; exit 0; }

# User message: file (with header), then task.
USER_MSG="$TMP/user.txt"
{
	if [ -n "$INPUT_FILE" ]; then
		printf 'File: %s\n\n' "$INPUT_FILE"
		cat_nl "$INPUT_FILE"
		printf '\n'
	fi
	printf 'Task:\n'
	cat_nl "$PROMPT_FILE"
} >"$USER_MSG"

# One byte per token bounds input conservatively; a quarter of context remains for the response.
USER_CHARS=$(wc -c <"$USER_MSG" | tr -d ' ')
EST_TOKENS=$((SYS_CHARS + USER_CHARS))
if [ "$EST_TOKENS" -gt "$MAX_TOKENS" ]; then
	die_with 1 "Input too large: conservative $EST_TOKENS tokens > $MAX_TOKENS; split the file, do not truncate"
fi

REQUEST="$TMP/request.json"
jq -n --arg model "$MODEL" --rawfile system "$SYSTEM_FILE" --rawfile user "$USER_MSG" --argjson ctx "$NUM_CTX" --arg keep "${KEEP_ALIVE:-5m}" '{
	model: $model,
	messages: [{role: "system", content: $system}, {role: "user", content: $user}],
	stream: false, keep_alive: $keep,
	options: {num_ctx: $ctx}
}' >"$REQUEST" 2>"$TMP/jq.err" || die "Request could not be built (input not valid text?): $(head -n 1 "$TMP/jq.err")"

# R-10-01 to R-10-03: prompt entry before the call so that it also exists on errors.
PEER=$(sanitize_name "${AI_LOG_PEER:-claude-code}")
PEER=${PEER:-claude-code}
SESSION="ollama-$(now_epoch)-$$"
FILE_YAML=null
[ -n "$INPUT_FILE" ] && FILE_YAML=$(jq -nr --arg p "$INPUT_FILE" '$p | tojson')
J_AGENT=ollama J_SENDER=$PEER J_RECIPIENT=ollama J_EVENT=prompt J_SESSION=$SESSION J_TURN=1
J_MODEL=$(sanitize_id "$MODEL")
J_EXTRA="role: $ROLE"$'\n'"file: $FILE_YAML"$'\n'"system_text: .agents/ollama/$ROLE.md"
{
	printf '## System prompt (`.agents/ollama/%s.md`)\n\n' "$ROLE"
	cat "$SYSTEM_FILE"
	[ -n "$(tail -c 1 "$SYSTEM_FILE")" ] && printf '\n'
	printf '\n## User message\n\n'
	cat "$USER_MSG"
} >"$TMP/prompt-entry.md"
journal_write "$TMP/prompt-entry.md" || die 'Prompt entry could not be written; call aborted'
PROMPT_ENTRY=$JOURNAL_FILE
info "Prompt entry: $PROMPT_ENTRY"

ANSWER_ENTRY=''
RESP_MODEL=''
RESPONSE="$TMP/chat.json"
"$(dirname "$0")/factory-stop.sh" check || exit 7
curl -sS --fail-with-body --max-time 900 -X POST -H 'Content-Type: application/json' \
	--data-binary "@$REQUEST" -o "$RESPONSE" "$BASE/api/chat" 2>"$TMP/curl.err"
RC=$?

ERR=''
if [ "$RC" -ne 0 ]; then
	ERR="Call failed (curl exit $RC)"
	DETAIL=$(jq -r '.error // empty | tostring' "$RESPONSE" 2>/dev/null | head -c 500)
	[ -n "$DETAIL" ] || DETAIL=$(head -c 300 "$TMP/curl.err" | tr '\n' ' ')
	[ -n "$DETAIL" ] && ERR="$ERR: $DETAIL"
elif ! jq -e '(.message.content | type) == "string" and (.message.content | length) > 0' "$RESPONSE" >/dev/null 2>&1; then
	ERR='Answer without text (message.content missing or empty)'
fi

if [ -n "$ERR" ]; then
	printf '%s\n' "$ERR" >"$TMP/error.txt"
	write_answer "$TMP/error.txt" "role: $ROLE"$'\n'"error: true"
	[ -n "$ANSWER_ENTRY" ] && info "Answer entry: $ANSWER_ENTRY"
	journal_redact "$TMP/error.txt" "$TMP/error.red"
	die_with 1 "Ollama: $(cat "$TMP/error.red")"
fi

RESP_MODEL=$(jq -r '.model // empty | if type == "string" then . else empty end' "$RESPONSE")
TOKENS_IN=$(jq -r '(.prompt_eval_count // 0) | if type == "number" then floor else 0 end' "$RESPONSE")
TOKENS_OUT=$(jq -r '(.eval_count // 0) | if type == "number" then floor else 0 end' "$RESPONSE")
DURATION_MS=$(jq -r '((.total_duration // 0) / 1000000) | if type == "number" then floor else 0 end' "$RESPONSE")
jq -j '.message.content' "$RESPONSE" >"$TMP/answer.txt"
write_answer "$TMP/answer.txt" "role: $ROLE"$'\n'"tokens:"$'\n'"  input: $TOKENS_IN"$'\n'"  output: $TOKENS_OUT"$'\n'"  cache_read: 0"$'\n'"  duration_ms: $DURATION_MS"
[ -n "$ANSWER_ENTRY" ] && info "Answer entry: $ANSWER_ENTRY"
# stdout is also a capturable channel (agent context): the answer only leaves redacted.
journal_redact "$TMP/answer.txt" "$TMP/answer.red"
cat_nl "$TMP/answer.red"
exit 0
