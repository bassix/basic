#!/usr/bin/env bash
# basic · (issue #25) immutable backend/composer.lock install.
# Symfony auto-scripts boot SQLite in test mode independently of the later compatibility test matrix.
# Root job containers need COMPOSER_ALLOW_SUPERUSER for Flex, Runtime and PHPStan plugins.
set -euo pipefail
cd "$(dirname "$0")/../../backend"
export APP_ENV=test COMPOSER_ALLOW_SUPERUSER=1
# cache:clear builds the whole container and needs more than the 128 MB of a plain PHP. Production has the same 512 MB
# (docker/php/conf.d/app.ini); Flex hands this value to the auto-scripts.
export COMPOSER_MEMORY_LIMIT=512M
DB=sqlite DATABASE_URL= PIPELINE_NET_STEP_TIMEOUT=900 "../.gitea/scripts/net-retry.sh" composer install --no-interaction --no-progress
