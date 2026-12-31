#!/bin/bash
# Local code navigation; installation is explicit and indexes stay in this checkout.
set -eu -o pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
exec python3 "$root/bin/lib/graphify.py" "$@"
