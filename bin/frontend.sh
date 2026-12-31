#!/bin/bash
# Run a frontend package script through Corepack. Usage: bin/frontend.sh <script> [args...]
set -u
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/frontend.sh"

[ "$#" -gt 0 ] || die "Usage: bin/frontend.sh <script> [args...]"
frontend_ready frontend || die "frontend/package.json is missing"
frontend_install || die "yarn install --immutable failed"
yarn_run run "$@"
