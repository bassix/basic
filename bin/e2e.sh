#!/bin/bash
# An explicit E2E request must never succeed without exercising the browser suite.
set -eu -o pipefail
export E2E_REQUIRE_STACK=1
exec "$(dirname "$0")/check/e2e.sh" "$@"
