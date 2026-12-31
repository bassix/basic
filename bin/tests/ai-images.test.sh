#!/bin/bash
# Self-test of bin/ai-images and bin/lib/ollama_client.py (#946); the Python cases run against a fake Ollama.
set -eu -o pipefail
export PYTHONDONTWRITEBYTECODE=1
. "$(dirname "$0")/lib.sh"
export AI_LOG_STATE_DIR="$T_DIR/journal-state"
python3 -I -c 'import sys' 2>/dev/null || { echo "SKIP ai-images: python3 missing"; exit 0; }
python3 "$T_ROOT/bin/tests/ai-images.test.py" 2>&1 | tail -n 30
