#!/bin/bash
# Hook entry point of the prompt log (plan/10-foundation/10-tooling.md, R-10-01 to R-10-06).
# Called from .claude/settings.json and .codex/hooks.json: bin/ai-log.sh <agent> <event>, hook JSON on stdin.
#   agent: claude-code | codex
#   event: prompt (UserPromptSubmit) | answer (Stop) | subagent-prompt (PreToolUse Agent) | subagent-answer (SubagentStop)
# Never writes to stdout (UserPromptSubmit would insert it as context) and never exits with 2 (blocks the prompt).
# Logging errors are reported on stderr and let the agent keep working.
# Environment: AI_LOG_PEER (the agent's counterpart, default adam), AI_ISSUE, AI_LOG_DIR, AI_LOG_STATE_DIR.
set -u

if ! command -v jq >/dev/null 2>&1; then
	echo "ai-log: jq missing, message not logged (brew install jq)" >&2
	exit 1
fi

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"

AGENT=${1:-}
EVENT=${2:-}
case "$AGENT" in claude-code | codex) ;; *)
	echo "ai-log: unknown agent '$AGENT' (claude-code|codex)" >&2
	exit 1
	;;
esac
case "$EVENT" in prompt | answer | subagent-prompt | subagent-answer) ;; *)
	echo "ai-log: unknown event '$EVENT'" >&2
	exit 1
	;;
esac

# Under bin/ai-codex.sh the wrapper is the only writer for Codex (review trace, R-10-07, R-10-17).
if [ "$AGENT" = codex ] && [ "${AI_LOG_CODEX_WRAPPER:-0}" = 1 ]; then
	cat >/dev/null
	exit 0
fi

INPUT=$(mktemp "${TMPDIR:-/tmp}/basic-hook.XXXXXX") || exit 1
secrets=''
trap 'rm -f "$INPUT" "$secrets"' EXIT
cat >"$INPUT" || exit 1
cwd=$(jq -er 'select(type == "object") | .cwd // ""' "$INPUT" 2>/dev/null) || {
	echo "ai-log: hook input is not a JSON object" >&2
	exit 0
}

# Resolve the issue here like the wrappers. The writer pairs messages and allocates
# counters under its lock, then masks the completed entry with the shared jq rules.
secrets=$(journal_prepare_secrets) || exit 1
JOURNAL_REDACT_DEF=$JOURNAL_REDACT_DEF python3 "$(dirname "$0")/lib/journal-receipt.py" --hook \
	"$AI_LOG_DIR" "$AI_LOG_STATE_DIR" "$JOURNAL_NAME_ERE" "$AGENT" "$EVENT" \
	"$(current_issue "${cwd:-$PWD}")" "$secrets" <"$INPUT"
exit 0
