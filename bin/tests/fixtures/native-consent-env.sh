#!/bin/bash
# Exercise the launcher's environment selection without starting services or reading an environment file.
set -eu -o pipefail
. "$1/bin/lib/dev-native.sh"
PROJECT_DIR=$2
NATIVE_E2E=$3
APP_CONTENT_MODEL=v3
PUBLIC_PORT=10252
ADMIN_PORT=10253
ADMIN_E2E_PORT=10244
API_BASE=http://127.0.0.1:10201
native_app_env
printf '%s\n' "${CSP_FRAME_SRC-unset}"
