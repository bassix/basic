#!/bin/bash
# Job `ai-log` (plan/10-foundation/10-tooling.md R-10-15, R-10-03; design alignment #2, item 9).
# 1. Every file under ai-log/ except README.md and ollama-crew.jsonl is named
#    YYYYMMDD-hhmmss-<sender>-<recipient>[-n].md and lies in YYYY/MM/DD of its date or, older, at the top (legacy
#    logs follow the same pattern and are never rewritten).
# 2. Retired: the footer `AI-Log:` is no longer required; the agent log is kept in the working copy and never
#    versioned (AI_LOG_DIR, plan/00-way-of-working.md).
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/journal.sh"

if [ ! -d "$BASIC_ROOT/ai-log" ]; then
	echo "SKIP ai-log: directory ai-log/ is missing"
	exit 0
fi
cd "$BASIC_ROOT" || exit 1
rc=0
# -H: ai-log may be a link to a folder on another volume; links below it are not followed.
files=$(find -H ai-log -type f ! -path 'ai-log/.receipt-staging/*' ! -name .DS_Store | sed 's#^ai-log/##' |
	grep -vxE 'README\.md|ollama-crew\.jsonl' || true)
bad=$(printf '%s\n' "$files" |
	grep -vE "^(([0-9]{4})/([0-9]{2})/([0-9]{2})/\2\3\4$JOURNAL_NAME_TAIL|$JOURNAL_NAME_ERE)\$" | grep . || true)
if [ -n "$bad" ]; then
	echo "Files in ai-log/ without the name pattern YYYYMMDD-hhmmss-<sender>-<recipient>.md or outside the folder of their day:"
	printf '  %s\n' $bad
	rc=1
else
	# A name in both places counts once.
	echo "Name pattern: $(printf '%s\n' "$files" | sed 's#.*/##' | grep . | sort -u | wc -l | tr -d ' ') files fine"
fi

# The agent log is kept in the working copy but never versioned (AI_LOG_DIR, plan/00-way-of-working.md); no footer is required.
echo "footer check retired: the agent log is kept in the working copy and never versioned"
exit "$rc"
