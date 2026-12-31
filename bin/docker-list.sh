#!/usr/bin/env bash
# Sole source of Compose file selection.
set -u
export LC_ALL=C   # bracket ranges in case patterns mean ASCII only

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
. "$SCRIPT_DIR/_base.sh"
. "$SCRIPT_DIR/_project.sh"
ROOT="$PROJECT_DIR"

APP_SERVICES="docker-compose.php.yml docker-compose.worker.yml docker-compose.media-worker.yml docker-compose.nginx.yml docker-compose.node.yml"
DB_SERVICES="docker-compose.mariadb.yml docker-compose.postgres.yml"
APP_OVERLAYS="docker-compose.php.dev.yml docker-compose.worker.dev.yml docker-compose.media-worker.dev.yml docker-compose.nginx.dev.yml docker-compose.node.dev.yml"
DB_OVERLAYS="docker-compose.mariadb.dev.yml docker-compose.postgres.dev.yml"
E2E_FILE="docker-compose.e2e.yaml"
# Authenticated persona mailboxes of the sink (#1668): only with MAIL_PERSONAS=1 in the environment file, dev and staging.
PERSONA_FILE="docker-compose.mailer.personas.yml"

usage() {
  echo "usage: bin/docker-list.sh [--mode prod|staging|dev|minimal|e2e|supervisor] [--db mariadb|postgres|sqlite] [--env-file <path>] [--with-tools] [--without caddy]"
  echo "                          [--files|--services|--minimal-services|--compose-args]"
}

usage_error() {
  echo "${RED}docker-list.sh: $1${NC}" >&2
  usage >&2
  exit 2
}

mode=""
db=""
env_file=""
output="files"
with_tools=0
without_caddy=0

while [ $# -gt 0 ]; do
  case "$1" in
    --mode)
      [ $# -ge 2 ] || usage_error "--mode needs a value"
      mode="$2"; shift 2 ;;
    --db)
      [ $# -ge 2 ] || usage_error "--db needs a value"
      db="$2"; shift 2
      case "$db" in mariadb|postgres|sqlite) ;; *) usage_error "unknown database engine: $db" ;; esac ;;
    --env-file)
      [ $# -ge 2 ] || usage_error "--env-file needs a path"
      env_file="$2"; shift 2
      [ -f "$env_file" ] || usage_error "environment file not found: $env_file" ;;
    --without)
      [ $# -ge 2 ] || usage_error "--without needs a service"
      [ "$2" = caddy ] || usage_error "--without supports only caddy"
      without_caddy=1; shift 2 ;;
    --with-tools)   with_tools=1; shift ;;
    --files)        output="files"; shift ;;
    --services)     output="services"; shift ;;
    --minimal-services) output="minimal-services"; shift ;;
    --compose-args) output="compose-args"; shift ;;
    -h|--help)      usage; exit 0 ;;
    *)              usage_error "unknown option: $1" ;;
  esac
done

if [ -z "$env_file" ] && [ -n "${DOCKER_ENV_FILE:-}" ]; then
  env_file="$DOCKER_ENV_FILE"
  [ -f "$env_file" ] || usage_error "environment file not found (DOCKER_ENV_FILE): $env_file"
fi
[ -n "$env_file" ] || env_file="$ROOT/.env"
env_mode=""; env_db=""; app_name="basic"; env_personas=""
# Only a missing key has a default. With one in the place of a value that nobody could read, Compose would work on another project, or on stage without
# the mail catcher (#2095).
from_env() { # $1 key, $2 its default
  local value rc=0
  value=$(env_value "$env_file" "$1") || rc=$?
  case "$rc" in 0) printf '%s' "$value" ;; 1) printf '%s' "${2:-}" ;; *) echo "${RED}docker-list.sh: cannot read $1 in $env_file${NC}" >&2; return 1 ;; esac
}
if [ -f "$env_file" ]; then
  env_mode=$(from_env DOCKER_MODE) && env_personas=$(from_env MAIL_PERSONAS) && env_db=$(from_env DB) && app_name=$(from_env APP_NAME basic) || exit 1
fi

[ -n "$db" ] || db="${DB:-${env_db:-mariadb}}"
[ -n "$mode" ] || mode="${env_mode:-prod}"
case "$mode" in prod|staging|dev|minimal|e2e|supervisor) ;; *) usage_error "unknown mode: $mode" ;; esac

if [ "$without_caddy" -eq 0 ]; then
  APP_SERVICES="$APP_SERVICES docker-compose.caddy.yml"
fi

case "$app_name" in
  ""|[!a-z0-9]*|*[!a-z0-9_-]*) usage_error "APP_NAME is not a valid compose project name: $app_name" ;;
esac

case "$mode" in
  prod|staging)
    [ -n "$db" ] || db="${env_db:-mariadb}"
    case "$db" in mariadb|postgres|sqlite) ;; *) usage_error "DB must be mariadb, postgres or sqlite in $mode, not: $db" ;; esac
    files="docker-compose.yaml $APP_SERVICES"
    [ "$db" = sqlite ] || files="$files docker-compose.$db.yml"
    [ "$mode" = staging ] && files="$files docker-compose.mailer.yml" ;;
  dev)
    files="docker-compose.yaml $APP_SERVICES $DB_SERVICES $APP_OVERLAYS $DB_OVERLAYS docker-compose.mailer.dev.yml"
    files="$files docker-compose.adminer.dev.yml docker-compose.phpmyadmin.dev.yml docker-compose.mcr.dev.yml" ;;
  minimal)
    files="docker-compose.yaml docker-compose.mariadb.yml docker-compose.mariadb.dev.yml docker-compose.postgres.yml"
    files="$files docker-compose.postgres.dev.yml docker-compose.mailer.dev.yml" ;;
  supervisor)
    # The optional supervisor service of #1885 runs alone, as a project of its own (bin/supervisor.sh).
    files="docker-compose.yaml docker-compose.supervisor.yml" ;;
  e2e)
    files="docker-compose.yaml $APP_SERVICES $DB_SERVICES $APP_OVERLAYS $DB_OVERLAYS docker-compose.mailer.dev.yml"
    if [ ! -f "$ROOT/$E2E_FILE" ]; then
      echo "${RED}docker-list.sh: mode e2e needs $E2E_FILE, which does not exist yet${NC}" >&2
      exit 1
    fi
    files="$files $E2E_FILE" ;;
esac
# Explicit state, never guessed: 1 selects the persona overlay; anything else keeps the anonymous sink. Minimal mode has no
# php or worker to carry the login and prod has no sink, so both keep their files.
case "$mode:$env_personas" in dev:1|staging:1|e2e:1) files="$files $PERSONA_FILE" ;; esac

for f in $files; do
  [ -f "$ROOT/$f" ] || { echo "${RED}docker-list.sh: missing compose file: $f${NC}" >&2; exit 1; }
done

case "$output" in
  files)
    for f in $files; do echo "$f"; done ;;
  services)
    services=" "
    for f in $files; do
      case "$f" in docker-compose.yaml|"$E2E_FILE"|"$PERSONA_FILE") continue ;; esac
      case "$f:$with_tools" in docker-compose.adminer.dev.yml:0|docker-compose.phpmyadmin.dev.yml:0) continue ;; esac
      name="${f#docker-compose.}"; name="${name%.yml}"; name="${name%.dev}"
      case "$services" in *" $name "*) ;; *) services="$services$name " ;; esac
    done
    for name in $services; do echo "$name"; done ;;
  minimal-services)
    [ -n "$db" ] || db="${env_db:-mariadb}"
    case "$db" in mariadb|postgres|sqlite) ;; *) usage_error "DB must be mariadb, postgres or sqlite, not: $db" ;; esac
    [ "$db" = sqlite ] || echo "$db"
    echo "mailer" ;;
  compose-args)
    args="-p $app_name"
    # A project of its own: a down of the application stack must never remove the supervisor as an orphan, nor the reverse.
    [ "$mode" != supervisor ] || args="-p $app_name-supervisor"
    if [ -f "$env_file" ]; then
      case "$env_file" in
        /*) ;;
        *) env_file="$(cd "$(dirname "$env_file")" && pwd)/$(basename "$env_file")" ;;
      esac
      args="$args --env-file $env_file"
    fi
    for f in $files; do args="$args -f $ROOT/$f"; done
    [ "$mode" = dev ] && [ "$with_tools" -eq 1 ] && args="$args --profile tools"
    echo "$args" ;;
esac
exit 0
