#!/bin/bash
set -eu -o pipefail
. "$(dirname "$0")/lib/resource-gate.sh"
. "$(dirname "$0")/_docker.sh"
. "$(dirname "$0")/lib/image-permissions.sh"
image_permissions "$PROJECT_DIR" "$DOCKER_MODE" "$@" || exit 1
resource_gate "Compose build" || exit 1
dc build "$@"
