#!/bin/bash
# Self-test of bin/ai-crew.py (#946): task.md checks, tool allow-list, gate rounds, hand-back; no CrewAI, no model.
set -eu -o pipefail
export PYTHONDONTWRITEBYTECODE=1
. "$(dirname "$0")/lib.sh"
python3 -I -c 'import sys' 2>/dev/null || { echo "SKIP ai-crew: python3 missing"; exit 0; }
python3 "$T_ROOT/bin/tests/ai-crew.test.py" 2>&1 | tail -n 30
