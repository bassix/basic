#!/bin/bash
# Request shutdown through private supervisor FIFOs; never signal a reused PID.
set -eu -o pipefail
[ $# -eq 0 ] || { echo 'Usage: bin/dev-native-stop.sh' >&2; exit 2; }
. "$(dirname "$0")/lib/dev-native.sh"
native_stop
