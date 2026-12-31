#!/bin/bash
# Boundary and freshness tests require no Graphify installation or network access.
set -eu -o pipefail
. "$(dirname "$0")/lib.sh"
python3 "$T_ROOT/bin/tests/graphify.test.py"
