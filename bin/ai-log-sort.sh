#!/bin/bash
# Moves the log entries at the top of ai-log/ into the folders of their days, ai-log/YYYY/MM/DD/<name> (issue #2704).
# The names stay, so references such as `AI-Log: ai-log/<name>` stay valid. Nothing is overwritten or deleted.
#
# Usage: bin/ai-log-sort.sh                              preview: counts per month, what stays and why
#        bin/ai-log-sort.sh --apply --backup <folder>    move; <folder> is a fresh copy of ai-log/ with every file to move
#
# Environment: AI_LOG_DIR (default ai-log/ of the main working copy). Manifests of each run: .cache/ai-log-sort/.
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"

require_cmd python3
exec python3 "$(dirname "$0")/lib/ai-log-sort.py" "$AI_LOG_DIR" "$(main_path .cache/ai-log-sort)" "$JOURNAL_NAME_ERE" "$@"
