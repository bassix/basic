#!/bin/bash
# Run browser tests against an existing application stack; Compose validation is only a fallback.
set -eu -o pipefail
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/frontend.sh"
# The default is the native stack of this working copy (NATIVE_PUBLIC_PORT, #448), never the Docker dev stack.
native_public=$(env_value NATIVE_PUBLIC_PORT)
native_mail=$(env_value NATIVE_MAILER_WEB_PORT)
base=${E2E_BASE_URL:-http://localhost:${native_public:-10252}}
base=${base%/}
export E2E_BASE_URL="$base"
export E2E_MAILER_URL=${E2E_MAILER_URL:-http://127.0.0.1:${native_mail:-10250}}
has_e2e=0
if [ -f "$BASIC_ROOT/frontend/package.json" ] &&
  jq -e '.scripts.e2e | type == "string" and length > 0' "$BASIC_ROOT/frontend/package.json" >/dev/null; then
  has_e2e=1
fi
ca=()
case "$base" in
  https://*)
    [ ! -f "$BASIC_ROOT/docker-data/caddy/root.crt" ] || ca=(--cacert "$BASIC_ROOT/docker-data/caddy/root.crt")
    ;;
esac
if [ "$has_e2e" = 1 ] && curl --max-time 5 -fsS ${ca[@]+"${ca[@]}"} "$base/api/health" >/dev/null 2>&1; then
  frontend_ready e2e
  frontend_install
  if yarn_run e2e "$@"; then exit 0; fi
  echo 'RED e2e: browser tests failed. If Chromium is missing, run: cd frontend && corepack yarn playwright install chromium' >&2
  exit 1
fi
reason="no stack is reachable at $base; start it with make dev-native ARGS=\"--detach\" or make dev"
[ "$has_e2e" = 1 ] || reason="frontend/package.json has no e2e script; $reason"
if [ "${E2E_REQUIRE_STACK:-0}" = 1 ]; then
  echo "RED e2e: $reason" >&2
  exit 1
fi
# Preserve the existing Compose-only validation and SKIP lines; never gate a browser run on Docker.
if [ ! -f "$BASIC_ROOT/docker-compose.yaml" ] && [ ! -d "$BASIC_ROOT/docker" ]; then
  echo 'SKIP e2e: no Compose stack'
elif ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  echo 'SKIP e2e: Docker Compose v2 is not available'
else
  "$BASIC_ROOT/bin/tests/compose-stack.test.sh"
fi
echo "SKIP e2e: $reason"
