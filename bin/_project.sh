# Environment reader: values are never sourced or evaluated.
PROJECT_DIR="${DOCKER_LIST_ROOT:-$(here=$(dirname "${BASH_SOURCE[0]}") && cd "$here/.." && pwd -P)}"
[ -n "$PROJECT_DIR" ] || { echo 'cannot find the directory of the project' >&2; exit 1; }
ENV_FILE=""

. "$(dirname "${BASH_SOURCE[0]}")/lib/env-value.sh"

load_project_env() {
  ENV_FILE="${DOCKER_ENV_FILE:-$PROJECT_DIR/.env}"
  if [ ! -f "$ENV_FILE" ]; then
    echo "${RED}environment file not found: $ENV_FILE${NC}" >&2
    echo "make setup creates it for your own computer; on a server copy the template: cp .env.dist .env (then fill in the values, docs/go-live.md)" >&2
    exit 1
  fi
  # env_get gives the default for a missing key, so a file that cannot be read would look like one without any setting.
  if [ ! -r "$ENV_FILE" ]; then echo "${RED}environment file cannot be read: $ENV_FILE${NC}" >&2; exit 1; fi
}

env_get() {
  local v='' rc=0 who=${0##*/}
  [ -z "$ENV_FILE" ] || v=$(env_value "$ENV_FILE" "$1") || rc=$?
  [ "$rc" -le 1 ] || { echo "${who%.sh}: the environment file cannot be read: $ENV_FILE" >&2; return 1; }
  printf '%s' "${v:-${2:-}}"
}

select_db() {
  case "$1" in
    mariadb|postgres|sqlite) DB="$1"; export DB ;;
    *) echo "${RED}unknown database engine: $1 (mariadb, postgres or sqlite)${NC}" >&2; exit 2 ;;
  esac
}

require_project_checkout() {
  local reason="" app
  if [ -z "$reason" ] && [ ! -f "$PROJECT_DIR/docker-compose.yaml" ]; then
    reason="$PROJECT_DIR has no docker-compose.yaml"
  fi
  if [ -z "$reason" ] && { [ -L "$PROJECT_DIR/docker-data" ] || [ ! -d "$PROJECT_DIR/docker-data" ]; }; then
    reason="$PROJECT_DIR/docker-data is not a directory of this checkout"
  fi
  app="$(env_get APP_NAME)"
  if [ -z "$reason" ] && { [ -z "$app" ] || [ "$app" != "${APP_NAME:-$app}" ]; }; then
    reason="APP_NAME is missing or does not match the selected project"
  fi
  if [ -n "$reason" ]; then
    echo "${RED}refusing: not the basic checkout ($reason)${NC}" >&2
    exit 2
  fi
}

# The admin is optional until the frontend workspace defines it.
frontend_has_admin() {
  node -e '
    try {
      const workspace = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
      process.exit(workspace.projects?.admin && typeof workspace.projects.admin === "object" ? 0 : 1);
    } catch { process.exit(1); }
  ' "$PROJECT_DIR/frontend/angular.json" 2>/dev/null
}

endpoint() { printf '  %-43s %-13s %s\n' "$1" "$2" "$3"; }
print_endpoints() {
  local mode="$1" services=" $2 " bind=localhost
  # The native stack has its own keys and defaults (#448); the Docker modes keep MAILER_* and ADMIN_DEV_PORT.
  local admin_key=ADMIN_DEV_PORT admin_default=10243 mail_prefix=MAILER_ mail_web=10225 mail_smtp=10226 mail_imap=10227
  if [ "$mode" = native ]; then
    admin_key=NATIVE_ADMIN_PORT admin_default=10253 mail_prefix=NATIVE_MAILER_ mail_web=10250 mail_smtp=10251 mail_imap=10254
  fi
  case "$mode" in prod|staging) bind=$(env_get NGINX_BIND 127.0.0.1) ;; esac
  echo "${BLUE}What runs where ($mode)${NC}"
  endpoint 'URL / address' Service Purpose
  case "$services" in *" caddy "*) endpoint "https://localhost:$(env_get CADDY_PORT 10210)/" Caddy 'TLS website (/en)'; endpoint "https://localhost:$(env_get CADDY_PORT 10210)/api/health" API 'Database health' ;; esac
  case "$services" in *" nginx "*)
    local purpose='' action origin switch
    if [ "$mode" = prod ] || [ "$mode" = staging ]; then
      # An exported empty value masks the file. The entrypoint applies Compose's default for an empty switch.
      origin=${APP_PUBLIC_BASE_URL-$(env_get APP_PUBLIC_BASE_URL)}
      switch=${NGINX_HTTP_REDIRECT-$(env_get NGINX_HTTP_REDIRECT)}
      if [ -z "$origin" ] || ! action=$(APP_PUBLIC_BASE_URL="$origin" NGINX_HTTP_REDIRECT="$switch" \
        sh "$PROJECT_DIR/docker/nginx/entrypoint-http-redirect.sh" --action 2>/dev/null); then
        purpose='Invalid configuration, stack does not start'
      elif [ "$action" = redirect ]; then
        purpose='HTTP 308 to the HTTPS origin'
      fi
    fi
    endpoint "http://$bind:$(env_get NGINX_PORT 10200)/" nginx "${purpose:-HTTP website (/en)}"
    endpoint "http://$bind:$(env_get NGINX_PORT 10200)/api/health" API "${purpose:-Database health}" ;;
  esac
  if [ "$mode" = prod ] || [ "$mode" = staging ]; then
    case "$services" in *" php "*) endpoint "${DB:-$(env_get DB mariadb)}" Database 'Selected application engine' ;; esac
    case "$services" in *" mailer "*) endpoint "http://$(env_get MAILER_BIND 127.0.0.1):$(env_get MAILER_WEB_PORT 10225)/" smtp4dev 'Mail inbox' ;; esac
    return 0
  fi
  if [ "$mode" = native ]; then
    endpoint "http://localhost:$(env_get SYMFONY_PORT 10201)/api/health" Symfony 'SQLite API health'
    endpoint "http://localhost:$(env_get NATIVE_PUBLIC_PORT 10252)/en" Angular 'Public SSR + watch'
  else
    case "$services" in *" node "*)
      if [ "$mode" = dev ] || [ "$mode" = e2e ]; then
        endpoint "http://localhost:$(env_get SSR_PORT 10240)/en" Angular 'SSR dev server (same watcher)'
        endpoint "http://localhost:$(env_get PUBLIC_DEV_PORT 10242)/en" Angular 'Public SSR + watch'
      fi ;;
    esac
  fi
  if [ "$mode" = native ] || [ "$mode" = dev ]; then
    if frontend_has_admin; then
      endpoint "http://localhost:$(env_get "$admin_key" "$admin_default")/admin/" Angular 'Admin watch'
    else
      echo "  Admin app does not exist yet; only public is available ($admin_default reserved)."
    fi
  fi
  case "$services" in *" mailer "*)
    endpoint "http://localhost:$(env_get "${mail_prefix}WEB_PORT" "$mail_web")/" smtp4dev 'Mail inbox'
    if [ "$mode" != staging ]; then
      endpoint "smtp://localhost:$(env_get "${mail_prefix}SMTP_PORT" "$mail_smtp")" smtp4dev 'SMTP sink'
      endpoint "imap://localhost:$(env_get "${mail_prefix}IMAP_PORT" "$mail_imap")" smtp4dev 'IMAP inbox'
    fi ;;
  esac
  case "$services" in *" mariadb "*) endpoint "127.0.0.1:$(env_get DB_PORT 10260)" MariaDB 'Database engine' ;; esac
  case "$services" in *" postgres "*) endpoint "127.0.0.1:$(env_get PG_PORT 10261)" PostgreSQL 'Database engine' ;; esac
  case "$services" in *" php "*) endpoint "${DB:-$(env_get DB mariadb)}" Database 'Selected application engine' ;; esac
  case "$services" in *" adminer "*) endpoint "http://localhost:$(env_get ADMINER_PORT 10291)/" Adminer 'Database tool' ;; esac
  case "$services" in *" phpmyadmin "*) endpoint "http://localhost:$(env_get PHPMYADMIN_PORT 10292)/" phpMyAdmin 'Database tool' ;; esac
}

database_url_from_env() {
  local engine app_env url missing="" name
  engine=${1:-${DB:-$(env_get DB mariadb)}} || return 1

  _basic_url_fail() { echo "${RED}DATABASE_URL: $1${NC}" >&2; return 2; }
  _basic_url_encode() {
    printf '%s' "$1" | od -An -v -tx1 | LC_ALL=C awk '
      BEGIN { for (i = 0; i < 128; i++) chr[sprintf("%02x", i)] = sprintf("%c", i) }
      { for (i = 1; i <= NF; i++) { c = chr[$i]; if (c ~ /^[A-Za-z0-9._~-]$/) printf "%s", c; else printf "%%%s", toupper($i) } }'
  }

  case "$engine" in
    mariadb)
      for name in DB_USER DB_PASSWORD DB_NAME; do [ -n "$(env_get "$name")" ] || missing="$missing $name"; done
      [ -z "$missing" ] || { _basic_url_fail "DB=mariadb needs$missing in the environment file (not set or empty)"; return 2; }
      url="mysql://$(_basic_url_encode "$(env_get DB_USER)"):$(_basic_url_encode "$(env_get DB_PASSWORD)")@127.0.0.1:$(env_get DB_PORT 10260)/$(_basic_url_encode "$(env_get DB_NAME)")?serverVersion=11.4.13-MariaDB&charset=utf8mb4" ;;
    postgres)
      for name in PG_USER PG_PASSWORD PG_NAME; do [ -n "$(env_get "$name")" ] || missing="$missing $name"; done
      [ -z "$missing" ] || { _basic_url_fail "DB=postgres needs$missing in the environment file (not set or empty)"; return 2; }
      url="postgresql://$(_basic_url_encode "$(env_get PG_USER)"):$(_basic_url_encode "$(env_get PG_PASSWORD)")@127.0.0.1:$(env_get PG_PORT 10261)/$(_basic_url_encode "$(env_get PG_NAME)")?serverVersion=17&charset=utf8" ;;
    sqlite)
      app_env="${APP_ENV:-$(env_get APP_ENV)}"
      url="sqlite:///%kernel.project_dir%/$(env_get SQLITE_PATH var/data/basic.sqlite)" ;;
    *)
      _basic_url_fail "DB must be mariadb, postgres or sqlite; the given value is not shown"
      return 2 ;;
  esac
  if [ -n "${DATABASE_URL:-}" ] && [ "$DATABASE_URL" != "$url" ]; then
    _basic_url_fail "DATABASE_URL is set and differs from the URL derived from DB; remove it, DB and the engine parameters are the only source"
    return 2
  fi
  printf '%s' "$url"
}
