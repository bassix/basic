#!/bin/bash
# Include the inventory command in the script self-tests.
set -eu -o pipefail
exec node --test "$(dirname "$0")/../check/license-inventory.test.mjs"
