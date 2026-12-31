#!/bin/bash
set -eu -o pipefail
. "$(dirname "$0")/_docker.sh"
dc logs --follow "$@"
