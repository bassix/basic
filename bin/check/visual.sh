#!/bin/bash
# Full visual job, selected only by check-all locally.
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/frontend.sh"
frontend_ready visual || exit 0
exec bash "$BASIC_ROOT/bin/e2e-visual.sh"
