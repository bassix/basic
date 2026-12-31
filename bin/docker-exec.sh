#!/bin/bash
set -eu -o pipefail
. "$(dirname "$0")/_docker.sh"
[ $# -ge 2 ] || { echo 'Usage: docker-exec.sh [selection options] SERVICE COMMAND [ARG...]' >&2; exit 2; }
service=$1; shift
case "$service" in php|worker) dc exec "$service" docker-entrypoint.sh "$@" ;; *) dc exec "$service" "$@" ;; esac
