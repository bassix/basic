#!/bin/bash
# Stops the stack and keeps volumes unless explicitly requested with --volumes.
set -eu -o pipefail
. "$(dirname "$0")/_docker.sh"
case "${1:-}" in
  '') [ $# -eq 0 ] || exit 2; dc --profile tools --profile backup down --remove-orphans ;;
  --volumes)
    [ $# -eq 1 ] || exit 2
    require_project_checkout
    dc --profile tools --profile backup down --remove-orphans --volumes ;;
  *) echo 'Usage: docker-down.sh [selection options] [--volumes]' >&2; exit 2 ;;
esac
