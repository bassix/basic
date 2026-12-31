#!/bin/sh
set -eu

. /var/www/html/docker/php/content-model.sh
content_model_apply /var/www/html

_basic_mariadb_server_version='11.4.0-MariaDB'
_basic_postgres_server_version='17'
_basic_sqlite_url="sqlite:///%kernel.project_dir%/${SQLITE_PATH:-var/data/basic.sqlite}"

_basic_fail() {
  printf 'docker-entrypoint: %s\n' "$1" >&2
  exit 1
}

_basic_countries=/var/www/html/frontend/libs/core/contexts/customers/countries.json
[ -f "$_basic_countries" ] && [ -r "$_basic_countries" ] && [ -s "$_basic_countries" ] || _basic_fail 'Missing or unreadable countries.json'

_basic_urlencode() {
  printf '%s' "$1" | od -An -v -tx1 | LC_ALL=C awk '
    BEGIN { for (i = 0; i < 128; i++) chr[sprintf("%02x", i)] = sprintf("%c", i) }
    { for (i = 1; i <= NF; i++) { c = chr[$i]; if (c ~ /^[A-Za-z0-9._~-]$/) printf "%s", c; else printf "%%%s", toupper($i) } }'
}

_basic_require() {
  _basic_engine=$1
  shift
  _basic_missing=''
  for _basic_name in "$@"; do
    eval "_basic_value=\${$_basic_name:-}"
    [ -n "$_basic_value" ] || _basic_missing="$_basic_missing $_basic_name"
  done
  [ -z "$_basic_missing" ] || _basic_fail "DB=$_basic_engine needs$_basic_missing (not set or empty)"
}

_basic_derive() {
  case "$DB" in
    mariadb)
      _basic_require mariadb DB_HOST DB_NAME DB_USER DB_PASSWORD
      _basic_url="mysql://$(_basic_urlencode "$DB_USER"):$(_basic_urlencode "$DB_PASSWORD")@$DB_HOST:3306/$(_basic_urlencode "$DB_NAME")?serverVersion=$_basic_mariadb_server_version"
      ;;
    postgres)
      _basic_require postgres PG_HOST PG_NAME PG_USER PG_PASSWORD
      _basic_url="postgresql://$(_basic_urlencode "$PG_USER"):$(_basic_urlencode "$PG_PASSWORD")@$PG_HOST:5432/$(_basic_urlencode "$PG_NAME")?serverVersion=$_basic_postgres_server_version"
      ;;
    sqlite)
      _basic_url=$_basic_sqlite_url
      ;;
    *)
      _basic_fail 'DB must be mariadb, postgres or sqlite; the given value is not shown'
      ;;
  esac
}

if [ -n "${DB:-}" ]; then
  _basic_derive
  if [ -n "${DATABASE_URL:-}" ] && [ "$DATABASE_URL" != "$_basic_url" ]; then
    _basic_fail 'DATABASE_URL is set and differs from the URL derived from DB; remove it, DB and the engine parameters are the only source'
  fi
  DATABASE_URL=$_basic_url
  export DATABASE_URL
  # Locks live in the database (table lock_keys, created on first use) unless LOCK_DSN names another store.
  if [ -z "${LOCK_DSN:-}" ]; then
    LOCK_DSN=$_basic_url
    export LOCK_DSN
  fi
fi

# Wait for the selected engine without printing connection parameters. Tooling calls need no server.
if [ "${1:-}" = php-fpm ] || [ "${2:-}" = bin/console ]; then
  if [ "${DB:-sqlite}" != sqlite ]; then
    php -r '
      $host = getenv(getenv("DB") === "postgres" ? "PG_HOST" : "DB_HOST");
      $port = getenv("DB") === "postgres" ? 5432 : 3306;
      for ($i = 0; $i < 60; ++$i) {
        $s = @fsockopen($host, $port, $errno, $error, 1);
        if ($s) { fclose($s); exit(0); }
        sleep(1);
      }
      exit(1);
    ' || _basic_fail 'database did not become reachable within 120 seconds'
  fi
  mkdir -p var/cache var/log var/sessions var/share var/data var/media/private var/media/public var/media/protected var/mail
fi

unset _basic_mariadb_server_version _basic_postgres_server_version _basic_sqlite_url _basic_url _basic_engine _basic_missing \
  _basic_name _basic_value

if [ "${APP_ENV:-}" = prod ] && [ "${1:-}" = php-fpm ]; then
  php bin/console cache:warmup --no-interaction >/dev/null || _basic_fail 'cache:warmup failed (APP_ENV=prod)'
fi
if [ "${2:-}" = bin/console ] && [ "${3:-}" = messenger:consume ]; then
  # An invalid environment stops the worker. Stored routing notices name fields and allow consumption (R-95-54).
  if [ "${APP_ENV:-}" = prod ]; then
    # A fresh worker can start before the operator table exists.
    php bin/console app:mail:check --worker-startup --no-interaction >&2 || _basic_fail 'app:mail:check failed; the worker does not start'
  fi
  # The transport table (auto_setup is off) must exist before the first poll: a fresh stack starts the worker before
  # bin/db-migrate.sh runs. The command is idempotent and creates only what is missing (R-13-07).
  php bin/console messenger:setup-transports --no-interaction >/dev/null || _basic_fail 'messenger:setup-transports failed; the worker does not start'
fi
exec docker-php-entrypoint "$@"
