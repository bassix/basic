# shellcheck shell=bash
# Dormant CI production lifecycle; no installer, environment-file overrides or shared build artifacts.
. "$(dirname "${BASH_SOURCE[0]}")/cpu-count.sh"

native_gate_config() {
  [ "${CI:-}" = true ] || [ "${CI:-}" = 1 ] || native_fail 'Gate requires CI=true or CI=1.'
  DOCKER_ENV_FILE="$PROJECT_DIR/.env.dist"
  load_project_env
  unset APP_SECRET DATABASE_URL MAILER_DSN MAIL_SINK_DSN MAIL_FROM_ADDRESS
  [ -n "${DEV_NATIVE_MAILER_HOST:-}" ] && [ -n "${MAILER_EXPECTED_HOSTNAME:-}" ] ||
    native_fail 'Gate requires the verified smtp4dev identity of this job.'
  MAILER_HOST=$(native_mailer_host)
  # The selector supplies a private IPv4 address, never the shared mailer DNS alias.
  php -r 'exit(filter_var($argv[1], FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) && preg_match("/^(10\\.|192\\.168\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.)/", $argv[1]) ? 0 : 1);' "$MAILER_HOST" ||
    native_fail 'Gate requires a private IPv4 smtp4dev service address.'
  [ "${E2E_MAILER_URL:-}" = "http://$MAILER_HOST:8025" ] || native_fail 'Gate mail API does not match the selected service.'
  case "$MAILER_EXPECTED_HOSTNAME" in *[!A-Za-z0-9.-]*|-*) native_fail 'invalid Gate mail service identity.' ;; esac
  case "${DEV_NATIVE_TIMEOUT:-180}" in ''|*[!0-9]*|0) native_fail 'invalid Gate readiness timeout.' ;; esac
  SYMFONY_PORT=10201 PUBLIC_PORT=10252 ADMIN_PORT=10244 ADMIN_E2E_PORT=10244
  MAILER_SMTP_PORT=10251 MAILER_IMAP_PORT=1143
  API_BASE=http://127.0.0.1:10201
  native_app_env
  # HTTP-native session cookies require dev; serving and compilation are production-only.
  export APP_DEBUG=0 DOCKER_MODE=e2e
  export LEAKED_PASSWORDS_URL=http://127.0.0.1:10244/_hibp/
  export SSR_PORT=10252 SSR_API_BASE_URL="$API_BASE" SSR_MEDIA_BASE_URL="$API_BASE"
  export NG_ALLOWED_HOSTS=localhost,127.0.0.1
}

# Allowlist child environments: no inherited backend, CI-provider or operator secrets reach Node/builds.
native_gate_exec() {
  local kind=$1; shift
  local clean=(env -i PATH="$PATH" HOME="${HOME:-}" TMPDIR="${TMPDIR:-/tmp}" CI=true PHP_INI_SCAN_DIR="$PHP_INI_SCAN_DIR")
  case "$kind" in
    backend|worker|media)
      clean+=(APP_ENV="$APP_ENV" APP_DEBUG=0 APP_SECRET="$APP_SECRET" DB=sqlite DATABASE_URL="$DATABASE_URL"
        APP_MODULES_OVERRIDE="$PROJECT_DIR/var/dev-native.modules.yaml"
        LOCK_DSN=flock MEDIA_XACCEL=0 DOCKER_MODE=e2e APP_PUBLIC_BASE_URL="$APP_PUBLIC_BASE_URL"
        DEFAULT_URI="$API_BASE" APP_TRUSTED_ORIGINS="$APP_TRUSTED_ORIGINS" TRUSTED_PROXIES=
        CORS_ALLOW_ORIGIN='^http://(localhost|127\.0\.0\.1):(10244|10252)$' APP_VERSION=gate APP_COMMIT=gate
        MAILER_DSN="$MAILER_DSN" MAIL_SINK_DSN="$MAIL_SINK_DSN" MAIL_FROM_ADDRESS="$MAIL_FROM_ADDRESS"
        MAIL_TEST_IMAP_HOST="$MAILER_HOST" MAIL_TEST_IMAP_PORT=1143 MAIL_TEST_IMAP_ENCRYPTION=none
        MAIL_TEST_IMAP_USER=dev DEV_NATIVE_MAILER_HOST="$MAILER_HOST" MAIL_LIVE_TEST=0 MAIL_LIVE_ALLOWLIST=
        MESSENGER_TRANSPORT_DSN=doctrine://default LEAKED_PASSWORDS_URL="$LEAKED_PASSWORDS_URL"
        APP_RUNTIME_OPTIONS='{"disable_dotenv":true}')
      # The Gate discards host settings. Keep fixture archives without copying a host value.
      if [ "$kind" = backend ] && [ "${3:-}" = app:fixtures ]; then clean+=(BACKUP_PROTECT=fixture-import); fi
      local php_workers
      php_workers=$(cpu_php_server_workers "${PHP_CLI_SERVER_WORKERS:-4}")
      [ -z "$php_workers" ] || clean+=(PHP_CLI_SERVER_WORKERS="$php_workers") ;;
    *)
      clean+=(COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NG_ALLOWED_HOSTS="$NG_ALLOWED_HOSTS" SSR_PORT=10252
        SSR_API_BASE_URL="$API_BASE" SSR_MEDIA_BASE_URL="$API_BASE" NG_TRUST_PROXY_HEADERS=
        ADMIN_E2E_PORT=10244 E2E_API_URL="$API_BASE") ;;
  esac
  exec "${clean[@]}" "$@"
}

native_gate_identity() {
  curl --fail --silent --max-time 3 "$E2E_MAILER_URL/api/server" |
    php -r '$d=json_decode(stream_get_contents(STDIN),true); exit(is_array($d) && ($d["hostName"] ?? null) === $argv[1] ? 0 : 1);' "$MAILER_EXPECTED_HOSTNAME" ||
    native_fail 'Gate smtp4dev identity verification failed.'
}

native_gate_fresh() {
  local path
  for path in "$PROJECT_DIR"/var/dev-native* "$PROJECT_DIR"/backend/var/data/basic.sqlite*; do
    [ "$path" = "$PROJECT_DIR/var/dev-native.lock" ] && continue
    [ ! -e "$path" ] && [ ! -L "$path" ] || native_fail 'Gate refuses an existing native runtime or SQLite database.'
  done
}

native_gate_seed_ready() {
  # app:seed deliberately tolerates optional sink failures; Gate cannot tolerate an unusable account/list.
  native_backend php -r '
$db = new PDO("sqlite:" . $argv[1]);
$q = $db->prepare("SELECT COUNT(*) FROM mail_account WHERE smtp_host = ? AND smtp_port = 10251 AND smtp_encryption = ? AND smtp_username = ? AND smtp_password IS NULL AND smtp_verified = 1 AND smtp_activated = 1 AND smtp_verified_fingerprint IS NOT NULL AND paused = 0");
$q->execute([$argv[2], "none", ""]);
$list = $db->query("SELECT COUNT(*) FROM newsletter_list WHERE list_key = '\''newsletter'\'' AND is_public = 1")->fetchColumn();
exit((int) $q->fetchColumn() === 1 && (int) $list === 1 ? 0 : 1);
' "$PROJECT_DIR/backend/var/data/basic.sqlite" "$MAILER_HOST" || native_fail 'Gate sink account or default newsletter list is not ready.'
}

native_gate_elapsed() { printf 'Gate setup %s: %ss\n' "$1" "$((SECONDS - $2))"; }

native_gate_run() {
  local started=$SECONDS compiled detach_requested=$detach
  native_gate_config
  [ "$check" = 0 ] || { echo 'Gate: fresh SQLite, production public/admin, backend, async/scheduler and media; nothing started.'; return; }
  # Check twice, with the second check under the shared start lock. Never replace another native PID file.
  native_gate_fresh
  (umask 077; mkdir -p "$PROJECT_DIR/var"; mkdir "$PROJECT_DIR/var/dev-native.lock") 2>/dev/null || native_fail 'cannot acquire native start lock.'
  trap 'rmdir "$PROJECT_DIR/var/dev-native.lock" 2>/dev/null || true' EXIT
  native_gate_fresh
  [ -d "$PROJECT_DIR/backend/vendor" ] && [ -d "$PROJECT_DIR/frontend/node_modules" ] || native_fail 'Gate dependencies must be installed immutably by CI first.'
  # Tool probes also run without caller secrets (and cannot install dependencies).
  (native_gate_exec tools /bin/bash -c '. "$1/bin/lib/dev-native.sh"; native_tools' gate "$PROJECT_DIR")
  native_gate_identity
  for port in "$SYMFONY_PORT" "$PUBLIC_PORT" "$ADMIN_PORT"; do native_require_free "$port"; done
  (umask 077; mkdir "$PROJECT_DIR/var/dev-native.gate"; : > "$NATIVE_PID_FILE")
  detach=0
  trap 'native_stop; rmdir "$PROJECT_DIR/var/dev-native.lock" 2>/dev/null || true' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  mkdir -p "$PROJECT_DIR/backend/var/data"
  cd "$PROJECT_DIR/backend"
  native_modules_prepare
  native_backend php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration --no-debug
  native_backend php bin/console messenger:setup-transports --no-interaction --no-debug
  native_backend php bin/console app:seed --no-debug
  native_gate_seed_ready
  native_gate_elapsed bootstrap "$started"
  compiled=$SECONDS
  # Each resource-gated helper builds this checkout once. No bundle restore or upstream artifact wait.
  . "$PROJECT_DIR/bin/lib/frontend.sh"
  BASIC_ROOT="$PROJECT_DIR"
  (
    corepack() { native_gate_exec build corepack "$@"; }
    yarn() { native_gate_exec build yarn "$@"; }
    yarn_run build:public
    yarn_run build:admin
  )
  set -m
  native_start backend "$PROJECT_DIR/backend" php -S 127.0.0.1:10201 -t public public/index.php
  native_start public "$PROJECT_DIR/frontend" node dist/public/server/server.mjs
  native_start admin "$PROJECT_DIR/frontend" node e2e/server/admin-static.ts
  # Exit/crash is visible to native_wait/monitor; Gate does not recycle a failed consumer into apparent health.
  native_start worker "$PROJECT_DIR/backend" php bin/console messenger:consume async scheduler_default --memory-limit=96M --time-limit=600 --no-debug
  native_start media "$PROJECT_DIR/backend" php bin/console messenger:consume media --memory-limit=96M --time-limit=600 --no-debug
  native_wait "$API_BASE/api/health"
  native_wait http://127.0.0.1:10252/en
  native_wait http://127.0.0.1:10244/admin/
  native_gate_identity
  native_gate_elapsed compilation-readiness "$compiled"
  native_gate_elapsed total "$started"
  if [ "$detach_requested" = 1 ]; then
    trap 'rmdir "$PROJECT_DIR/var/dev-native.lock" 2>/dev/null || true' EXIT
    echo 'Gate detached; stop with bin/dev-native-stop.sh.'
    return
  fi
  while [ -f "$NATIVE_PID_FILE" ]; do
    while IFS='|' read -r pid control; do
      native_owned "$pid" "$control" || native_fail 'a Gate process exited.'
    done < "$NATIVE_PID_FILE"
    sleep 1
  done
}
