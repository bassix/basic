#!/bin/bash
# Read-only drift check on the database migrated by the backend engine job (#2008, docs/ci.md).
# Keep pipefail: a failed console command with empty stdout must never become a green filter result.
set -euo pipefail
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/resource-gate.sh"
require_cmd php
export DB=${DB:-sqlite}
export APP_ENV=test
case "$DB" in
sqlite | mariadb | postgres) ;;
*) die 'Schema drift: expected sqlite, mariadb or postgres' ;;
esac
cd "$BASIC_ROOT/backend"
resource_gate 'Backend schema drift'
backend_php bin/console doctrine:schema:update --dump-sql --no-ansi --no-interaction |
    php "$BASIC_ROOT/bin/check/schema-drift.php" "$DB"
