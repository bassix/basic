#!/bin/bash
# Prepares a native stack on the v4 content model for the job `Frontend · E2E content-v4` (#1889, docs/ci.md "E2E content-v4").
#   e2e-content-v4.sh prepare   BEFORE bin/dev-native.sh: writes backend/var/cache/content-model.yaml (app.content_model: v4, a
#                               build-time parameter), migrates the SQLite database of the native stack and loads
#                               app:content:fixture (home page with two contents, References, de and fr states; refused in production
#                               mode and with the switch off). The launcher then starts on v4 with its health check unchanged: /en
#                               exists because the fixture is already there. A switch under a running dev server is not safe: its
#                               workers keep answering from the old container for a while (404 on /api/pages, 403 on /api/admin).
#   e2e-content-v4.sh restore   removes the switch file again (a local run; the CI checkout is thrown away).
# The cases run with E2E_CONTENT_MODEL=v4 E2E_GROUP=content-v4 (frontend/tools/e2e-groups.mjs). Refuses a switch file with other content.
set -eu -o pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
. "$root/docker/php/content-model.sh"
case "${1:-}" in
  prepare)
    export APP_CONTENT_MODEL=v4
    content_model_apply "$root"
    mkdir -p "$root/backend/var/data"
    "$root/bin/dev-native-console.sh" doctrine:migrations:migrate --no-interaction --allow-no-migration --no-debug
    "$root/bin/dev-native-console.sh" app:content:fixture
    ;;
  restore) APP_CONTENT_MODEL=v3 content_model_apply "$root" ;;
  *) echo 'Usage: e2e-content-v4.sh prepare|restore' >&2; exit 2 ;;
esac
