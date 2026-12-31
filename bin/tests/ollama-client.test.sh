#!/bin/bash
# Self-test of bin/lib/ollama_client.py's lock owner file and liveness check (#951); no Ollama.
set -eu -o pipefail
export PYTHONDONTWRITEBYTECODE=1
. "$(dirname "$0")/lib.sh"
python3 -I -c 'import sys' 2>/dev/null || { echo "SKIP ollama-client: python3 missing"; exit 0; }
python3 "$T_ROOT/bin/tests/ollama-client.test.py" 2>&1 | tail -n 30
