#!/bin/bash
# Gate for R-93-03. The scanner owns comment handling, multi-line statements and token references.
# Usage: bin/tests/no-arbitrary-apply.sh [frontend-dir]. Exit 0 clean, 1 violations.
set -eu
tools=$(cd "$(dirname "$0")/../../frontend/tools" && pwd)
exec node "$tools/no-arbitrary-apply.mjs" "${1:-$tools/..}"
