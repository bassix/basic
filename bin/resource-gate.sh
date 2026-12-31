#!/bin/bash
# Gate a single child of an aggregate Composer/Yarn command without loading project secrets.
set -eu
. "$(dirname "$0")/lib/resource-gate.sh"
step=${1:?Usage: resource-gate.sh <step> [-- command args...]}
shift
resource_gate "$step" || exit 1
if [ "$#" -gt 0 ]; then
	[ "$1" = -- ] || exit 2
	shift
	exec "$@"
fi
