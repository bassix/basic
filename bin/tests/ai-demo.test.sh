#!/bin/bash
# Self-test of bin/ai-demo.py (#946): validator, retry, loader layout, cache; the answers come from a stub of ai-ollama.sh.
set -eu -o pipefail
export PYTHONDONTWRITEBYTECODE=1
. "$(dirname "$0")/lib.sh"
python3 -I -c 'import sys' 2>/dev/null || { echo "SKIP ai-demo: python3 missing"; exit 0; }
python3 "$T_ROOT/bin/tests/ai-demo.test.py" 2>&1 | tail -n 30
