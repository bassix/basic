#!/bin/bash
# Real production logging into a private volume across container replacement; no shared stack is used (#1647).
set -u
. "$(dirname "$0")/lib.sh"
image=${MEDIA_DIAGNOSTICS_TEST_IMAGE:-${IMAGE_REPOSITORY:-basic}/php:${IMAGE_TAG:-dev}}
if ! docker image inspect "$image" >/dev/null 2>&1; then
  printf 'SKIP media-worker-diagnostics: Docker or image %s is unavailable\n' "$image"
  exit 0
fi
volume="basic-t1647-$$-$RANDOM"
cleanup() { docker volume rm "$volume" >/dev/null 2>&1; rm -rf "$T_DIR"; }
trap cleanup EXIT
run docker volume create "$volume"
assert_rc 0 'isolated diagnostics volume is created'
[ "$T_RC" = 0 ] || { finish; exit 1; }
probe() {
  docker run --rm --user 82:82 --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
    --mount "type=volume,source=$volume,target=/var/www/html/backend/var/log" \
    --mount "type=bind,source=$T_ROOT/bin/tests/fixtures/media-worker-diagnostics.php,target=/diagnostics-probe.php,readonly" \
    --mount "type=bind,source=$T_ROOT/backend/config/packages/monolog.yaml,target=/diagnostics-monolog.yaml,readonly" \
    --mount "type=bind,source=$T_ROOT/backend/src/Core/Shared/Infrastructure/Logging/RedactSensitiveDataProcessor.php,target=/diagnostics-redactor.php,readonly" \
    --mount "type=bind,source=$T_ROOT/backend/src/Core/Shared/Application/SensitiveRoutePaths.php,target=/diagnostics-routes.php,readonly" \
    --entrypoint php "$image" /diagnostics-probe.php "$1"
}
run probe write
assert_rc 0 'production handler writes a redacted synthetic diagnostic as the unprivileged image user'
run probe read
assert_rc 0 'a replacement container reads the retained redacted diagnostic'
assert_contains "$T_OUT" 'Retained redacted diagnostic after container replacement.' 'replacement verifies diagnostic content and redaction'
finish
