#!/bin/bash
# Connection derivation of the php image entrypoint; synthetic values only.
set -u
. "$(dirname "$0")/lib.sh"
assert_contains "$T_ROOT/docker/php/Dockerfile" 'access.format = "%m %s"' 'FPM logs only method and status, without the FastCGI peer'
if awk '
  /^FROM / { build = ($4 == "backend-build") }
  build && $0 == "COPY content/ /var/www/html/content/" { content = 1 }
  build && /php bin\/console assets:install/ { ready = content }
  END { exit !ready }
' "$T_ROOT/docker/php/Dockerfile"; then
  pass 'the production kernel can validate project privacy fragments during assets:install'
else
  fail 'backend-build must copy content before booting the production kernel'
fi
mkdir -p "$T_DIR/stubs"
cat > "$T_DIR/stubs/docker-php-entrypoint" <<'SH'
#!/bin/sh
[ "${ENTRY_PRINT:-}" = lock ] && printf '%s' "${LOCK_DSN:-}" || printf '%s' "${DATABASE_URL:-}"
SH
# bin/console stand-in: records the mail check and fails it on request (MAIL_CHECK_FAIL), never printing its environment.
cat > "$T_DIR/stubs/php" <<'SH'
#!/bin/sh
if [ "${APP_CONTENT_MODEL:-v3}" = v4 ]; then
  [ -f var/cache/content-model.yaml ] || exit 91
fi
case "$*" in
  *app:mail:check*) echo "php $*" >> "$ENTRY_CALLS"; [ "${MAIL_CHECK_FAIL:-0}" = 0 ] || { echo 'Mail configuration invalid: MAILER_DSN must be an smtp://, smtps:// or sendmail:// DSN.' >&2; exit 1; } ;;
  *) echo "php $*" >> "$ENTRY_CALLS" ;;
esac
SH
chmod +x "$T_DIR/stubs/docker-php-entrypoint" "$T_DIR/stubs/php"
mkdir -p "$T_DIR/image/docker/php" "$T_DIR/image/backend"
cp "$T_ROOT/docker/php/content-model.sh" "$T_DIR/image/docker/php/"
sed "s#/var/www/html#$T_DIR/image#g" "$T_ROOT/docker/php/docker-entrypoint.sh" > "$T_DIR/entrypoint.sh"
entry="$T_DIR/entrypoint.sh"
cd "$T_DIR/image/backend" || exit 1
export ENTRY_CALLS="$T_DIR/entry-calls"
probe() { env -i PATH="$T_DIR/stubs:$PATH" ENTRY_CALLS="$ENTRY_CALLS" "$@" /bin/sh "$entry" probe; }
run probe DB=sqlite SQLITE_PATH=var/data/basic.sqlite
assert_rc 1 'missing country catalogue prevents startup'
assert_contains "$T_ERR" countries.json 'startup diagnostic names the missing catalogue'
catalogue=frontend/libs/core/contexts/customers/countries.json
mkdir -p "$T_DIR/image/$(dirname "$catalogue")"
cp "$T_ROOT/$catalogue" "$T_DIR/image/$catalogue"
run probe DB=mariadb DB_HOST=mariadb DB_NAME=basic DB_USER='user@name' DB_PASSWORD='pass:/word'
assert_rc 0 'MariaDB connection is derived without a database'
assert_eq "$(cat "$T_OUT")" 'mysql://user%40name:pass%3A%2Fword@mariadb:3306/basic?serverVersion=11.4.0-MariaDB' 'URL components are percent-encoded'
# Every character that needs encoding, percent signs around a parameter name included (#2283); the pair of password and URL is the
# one that backend/tests/Integration/Shared/DatabaseCredentialsTest.php reads back through Doctrine.
hard='%40a%b@c:d/e?f#g%kernel.environment%' hard_url='%2540a%25b%40c%3Ad%2Fe%3Ff%23g%25kernel.environment%25'
run probe DB=mariadb DB_HOST=mariadb DB_NAME=basic DB_USER='user@name' DB_PASSWORD="$hard"
[ "$(cat "$T_OUT")" = "mysql://user%40name:$hard_url@mariadb:3306/basic?serverVersion=11.4.0-MariaDB" ] &&
  pass 'MariaDB: a password with percent signs is encoded once' || fail 'MariaDB: a password with percent signs is encoded once'
assert_eq '' "$(cat "$T_ERR")" 'MariaDB: the entrypoint prints nothing about the credentials'
run probe DB=postgres PG_HOST=postgres PG_NAME=basic PG_USER='user@name' PG_PASSWORD="$hard"
[ "$(cat "$T_OUT")" = "postgresql://user%40name:$hard_url@postgres:5432/basic?serverVersion=17" ] &&
  pass 'PostgreSQL: a password with percent signs is encoded once' || fail 'PostgreSQL: a password with percent signs is encoded once'
assert_eq '' "$(cat "$T_ERR")" 'PostgreSQL: the entrypoint prints nothing about the credentials'
run probe DB=postgres PG_HOST=postgres PG_NAME=basic PG_USER=basic PG_PASSWORD=placeholder
assert_rc 0 'PostgreSQL connection is derived'
assert_contains "$T_OUT" 'serverVersion=17' 'PostgreSQL platform matches the image major'
run probe DB=sqlite APP_ENV=prod SQLITE_PATH=var/data/basic.sqlite
assert_rc 0 'SQLite is supported in production'
assert_eq "$(cat "$T_OUT")" 'sqlite:///%kernel.project_dir%/var/data/basic.sqlite' 'SQLite uses the shared data volume'
run probe DB=mariadb DB_HOST=mariadb DB_NAME=basic DB_USER=basic DB_PASSWORD=placeholder DATABASE_URL=canary-not-for-logs
assert_rc 1 'conflicting DATABASE_URL is rejected'
assert_not_contains "$T_ERR" canary-not-for-logs 'conflict diagnostics do not disclose values'
run probe DB=mariadb DB_HOST=mariadb DB_NAME=basic DB_USER=basic
assert_rc 1 'missing engine password fails'
assert_contains "$T_ERR" DB_PASSWORD 'failure names the missing parameter'
# An empty LOCK_DSN means the database store (table lock_keys); an explicit store wins.
run probe ENTRY_PRINT=lock DB=sqlite SQLITE_PATH=var/data/basic.sqlite
assert_eq "$(cat "$T_OUT")" 'sqlite:///%kernel.project_dir%/var/data/basic.sqlite' 'empty LOCK_DSN derives the lock store from the database'
run probe ENTRY_PRINT=lock DB=sqlite SQLITE_PATH=var/data/basic.sqlite LOCK_DSN=flock
assert_eq "$(cat "$T_OUT")" flock 'an explicit LOCK_DSN is kept'
# The worker creates the transport table before it consumes (a fresh stack starts it before bin/db-migrate.sh); the
# production worker also validates the mail configuration first. php-fpm and tooling calls do neither.
worker() { env -i PATH="$T_DIR/stubs:$PATH" ENTRY_CALLS="$ENTRY_CALLS" DB=sqlite APP_ENV=prod "$@" /bin/sh "$entry" php bin/console messenger:consume async scheduler_default; }
: > "$ENTRY_CALLS"
run worker
assert_rc 0 'the production worker starts with a valid mail configuration'
assert_contains "$ENTRY_CALLS" 'app:mail:check' 'the worker runs app:mail:check before consuming'
assert_contains "$ENTRY_CALLS" 'app:mail:check --worker-startup --no-interaction' 'worker checks any stored operator before consuming'
assert_not_contains "$ENTRY_CALLS" '--environment-only' 'worker cannot skip stored routing'
assert_contains "$ENTRY_CALLS" 'php bin/console messenger:setup-transports --no-interaction' 'the worker creates the transport table before consuming'
: > "$ENTRY_CALLS"
run probe DB=sqlite APP_ENV=prod SQLITE_PATH=var/data/basic.sqlite
assert_not_contains "$ENTRY_CALLS" 'messenger:setup-transports' 'tooling calls do not touch the transport table'
: > "$ENTRY_CALLS"
run worker MAIL_CHECK_FAIL=1
assert_rc 1 'an invalid mail configuration stops the worker'
assert_contains "$T_ERR" 'MAILER_DSN' 'the refusal names the variable'
assert_contains "$T_ERR" 'app:mail:check failed' 'the entrypoint names the failed check'
: > "$ENTRY_CALLS"
run env -i PATH="$T_DIR/stubs:$PATH" ENTRY_CALLS="$ENTRY_CALLS" DB=sqlite APP_ENV=dev /bin/sh "$entry" php bin/console messenger:consume async
assert_rc 0 'the development worker starts without the check'
assert_not_contains "$ENTRY_CALLS" 'app:mail:check' 'only prod runs the mail check'
assert_contains "$ENTRY_CALLS" 'messenger:setup-transports' 'the development worker also creates the transport table'
run probe DB=sqlite APP_CONTENT_MODEL=v4
assert_rc 0 'v4 is applied before the image starts PHP'
assert_contains "$T_DIR/image/backend/var/cache/content-model.yaml" 'app.content_model: v4' 'the build-time override lives on the writable cache volume'
run probe DB=sqlite APP_CONTENT_MODEL=invalid
assert_rc 1 'an invalid model stops image startup'
assert_contains "$T_ERR" 'APP_CONTENT_MODEL must be v3 or v4' 'startup names the invalid configuration key'
run probe DB=sqlite APP_CONTENT_MODEL=v3
assert_rc 0 'v3 restores the default'
[ ! -e "$T_DIR/image/backend/var/cache/content-model.yaml" ] && pass 'v3 leaves no generated file' || fail 'v3 left a generated file'
run env -i PATH="$T_DIR/stubs:$PATH" ENTRY_CALLS="$ENTRY_CALLS" DB=sqlite APP_ENV=prod APP_CONTENT_MODEL=v4 /bin/sh "$entry" php-fpm
assert_rc 0 'production warmup observes v4 before PHP compiles the container'
assert_contains "$ENTRY_CALLS" 'cache:warmup' 'the production FPM path warms the selected container'
# The isolated media worker applies the model and invokes PHP with the exact original arguments.
sed "s#/var/www/html#$T_DIR/image#g" "$T_ROOT/docker/php/media-entrypoint.sh" > "$T_DIR/media-entrypoint.sh"
: > "$ENTRY_CALLS"
run env -i PATH="$T_DIR/stubs:$PATH" ENTRY_CALLS="$ENTRY_CALLS" APP_CONTENT_MODEL=v4 MAIL_CHECK_FAIL=1 DB=invalid /bin/sh "$T_DIR/media-entrypoint.sh" -d memory_limit=128M bin/console messenger:consume media --time-limit=3600 --memory-limit=128M
assert_rc 0 'media startup applies v4 without database derivation or mail checks'
assert_eq "$(cat "$ENTRY_CALLS")" 'php -d memory_limit=128M bin/console messenger:consume media --time-limit=3600 --memory-limit=128M' 'only the original isolated PHP invocation runs'
: > "$ENTRY_CALLS"
run env -i PATH="$T_DIR/stubs:$PATH" ENTRY_CALLS="$ENTRY_CALLS" APP_CONTENT_MODEL=invalid /bin/sh "$T_DIR/media-entrypoint.sh" -d memory_limit=128M bin/console messenger:consume media
assert_rc 1 'invalid media model stops before PHP'
assert_eq '' "$(cat "$ENTRY_CALLS")" 'a refused model starts no consumer'
finish
