#!/usr/bin/env bash
# basic · select this job's service on the runner's shared network using run-unique credentials.
# Never log credentials or pass them as process arguments. PHP decodes user/password for the PDO login.
# SELECT_DB_SERVICE_DEADLINE overrides the 120-second retry window (seconds, including login attempts).
set -euo pipefail

# Pure URL parsing/rewriting: preserve encoded credentials, port, database and query verbatim.
parse_database_url() {
  local pattern='^(mysql|postgresql)://([^:/@]+):([^/@]*)@([^:/@]+):([0-9]+)/([^?/#;]+)(\?[^#]*)?$'
  case "$1" in *$'\n'*|*$'\r'*) return 1 ;; esac
  [[ "$1" =~ $pattern ]] || return 1
  url_scheme=${BASH_REMATCH[1]} url_user=${BASH_REMATCH[2]} url_password=${BASH_REMATCH[3]}
  url_host=${BASH_REMATCH[4]} url_port=${BASH_REMATCH[5]} url_database=${BASH_REMATCH[6]}
  url_query=${BASH_REMATCH[7]:-}
}

rewrite_database_url() {
  printf '%s://%s:%s@%s:%s/%s%s' "$url_scheme" "$url_user" "$url_password" "$1" "$url_port" "$url_database" "$url_query"
}

select_db_service() {
  case "${DB:-sqlite}" in
    ''|sqlite) return 0 ;;
    mariadb|postgres) ;;
    *) echo 'select-db-service: unsupported DB' >&2; return 1 ;;
  esac
  if ! parse_database_url "${DATABASE_URL:-}"; then
    echo 'select-db-service: invalid DATABASE_URL' >&2
    return 1
  fi
  : "${GITHUB_ENV:?select-db-service: GITHUB_ENV must be set}"
  local deadline=${SELECT_DB_SERVICE_DEADLINE:-120} started=$SECONDS addresses address count listed last_error=''
  case "$deadline" in ''|*[!0-9]*) echo 'select-db-service: invalid deadline' >&2; return 1 ;; esac
  export SELECT_DB_SCHEME="$url_scheme" SELECT_DB_PORT="$url_port" SELECT_DB_DATABASE="$url_database"
  export SELECT_DB_USER="$url_user" SELECT_DB_PASSWORD="$url_password"
  while :; do
    addresses=$(getent ahostsv4 "$url_host" | awk '$2=="STREAM"{print $1}' | sort -u) || addresses=''
    count=0 listed=''
    for address in $addresses; do
      count=$((count + 1))
      listed="${listed:+$listed, }$address"
    done
    for address in $addresses; do
      if last_error=$(SELECT_DB_ADDRESS="$address" php -r '
        try {
            $driver = getenv("SELECT_DB_SCHEME") === "mysql" ? "mysql" : "pgsql";
            $dsn = $driver . ":host=" . getenv("SELECT_DB_ADDRESS") . ";port=" . getenv("SELECT_DB_PORT")
                . ";dbname=" . getenv("SELECT_DB_DATABASE");
            if ($driver === "pgsql") { $dsn .= ";connect_timeout=3"; }
            new PDO($dsn, rawurldecode(getenv("SELECT_DB_USER")), rawurldecode(getenv("SELECT_DB_PASSWORD")), [PDO::ATTR_TIMEOUT => 3]);
        } catch (Throwable $e) { fwrite(STDERR, get_class($e)); exit(1); }
      ' 2>&1); then
        printf 'DATABASE_URL=%s\n' "$(rewrite_database_url "$address")" >> "$GITHUB_ENV"
        printf 'select-db-service: %s resolves to %s address(es): %s; using %s\n' "$url_host" "$count" "$listed" "$address"
        return 0
      fi
      [ "$((SECONDS - started))" -lt "$deadline" ] || break
    done
    [ "$((SECONDS - started))" -lt "$deadline" ] || break
    sleep 3
  done
  if [ -z "${listed:-}" ]; then
    printf 'select-db-service: %s resolved to no address within %s seconds\n' "$url_host" "$deadline" >&2
  else
    printf 'select-db-service: none of %s accepted this job credentials within %s seconds (last error: %s)\n' "$listed" "$deadline" "${last_error:-unknown}" >&2
  fi
  return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then select_db_service; fi
