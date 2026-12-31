#!/bin/bash
# Native SQLite development without Docker (--check, --detach); the lifecycle lives in bin/lib/dev-native.sh.
set -eu -o pipefail
. "$(dirname "$0")/lib/dev-native.sh"
. "$(dirname "$0")/lib/resource-gate.sh"
. "$(dirname "$0")/lib/cpu-count.sh"
check=0 detach=0 NATIVE_GATE=0 NATIVE_E2E=0
for arg in "$@"; do
  case "$arg" in
    --check) check=1 ;;
    --detach) detach=1 ;;
    --gate) NATIVE_GATE=1 ;;
    --e2e) NATIVE_E2E=1 ;;
    -h|--help) echo 'Usage: bin/dev-native.sh [--gate|--e2e] [--check] [--detach]'; exit 0 ;;
    *) echo 'Usage: bin/dev-native.sh [--gate|--e2e] [--check] [--detach] (unknown option)' >&2; exit 2 ;;
  esac
done
if [ "$NATIVE_GATE" = 1 ]; then
  . "$PROJECT_DIR/bin/lib/dev-native-gate.sh"
  native_gate_run
  exit 0
fi
if [ ! -f "${DOCKER_ENV_FILE:-$PROJECT_DIR/.env}" ]; then
  echo 'No .env found; using .env.dist defaults (values are never evaluated).'
  DOCKER_ENV_FILE="$PROJECT_DIR/.env.dist"
fi
case "${DOCKER_ENV_FILE:-}" in ''|/*) ;; *) DOCKER_ENV_FILE="$PWD/$DOCKER_ENV_FILE"; export DOCKER_ENV_FILE ;; esac
load_project_env
# Never pass caller-provided backend secrets to Node, installers or smtp4dev.
unset APP_SECRET DATABASE_URL MAILER_DSN MAIL_SINK_DSN MAIL_FROM_ADDRESS
native_tools
native_ports
backend=(php -S "127.0.0.1:$SYMFONY_PORT" -t public public/index.php)
if command -v symfony >/dev/null 2>&1; then
  backend=(symfony serve --port="$SYMFONY_PORT" --no-tls --listen-ip=127.0.0.1)
else
  echo 'OPTIONAL Symfony CLI missing; using php -S with the Symfony front controller.'
fi
admin=0 mailer=0
frontend_has_admin && admin=1
command -v smtp4dev >/dev/null 2>&1 && mailer=1
if [ "$mailer" = 0 ]; then
  echo 'OPTIONAL smtp4dev missing: dotnet tool install --global Rnwood.Smtp4dev'
  echo 'Alternative: make up ARGS="--mode minimal" (Docker services managed separately).'
fi
[ "$admin" = 1 ] || echo 'Admin app does not exist yet; only public will start (10253 reserved).'
mail_login=''
native_personas && mail_login='[Admin persona login]@'
echo "Plan: DB=sqlite, APP_ENV=dev, LOCK_DSN=flock, DATABASE_URL=[local SQLite file], MAILER_DSN=smtp://$mail_login$MAILER_HOST:$MAILER_SMTP_PORT, MAIL_FROM_ADDRESS=[from .env]"
if native_personas; then
  echo "  mail: persona mailboxes (MAIL_PERSONAS=1): Admin, Editorial and Contact log in with SMTP $MAILER_SMTP_PORT and IMAP $MAILER_IMAP_PORT; logins and passwords in var/dev-native.personas"
fi
[ -d "$PROJECT_DIR/backend/vendor" ] || echo '  backend/: composer install --no-interaction'
[ -d "$PROJECT_DIR/frontend/node_modules" ] || echo '  frontend/: yarn install --immutable (via Corepack)'
echo '  backend/: php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration --no-debug'
echo '  backend/: php bin/console messenger:setup-transports --no-interaction'
echo '  backend/: php bin/console app:seed (idempotent; inserts only missing demo data)'
seed_args=()
if [ "$NATIVE_E2E" = 0 ] && [ ! -f "$PROJECT_DIR/.starter.lock" ] && [ -f "$PROJECT_DIR/fixtures/demo/starter/set.json" ]; then
  seed_args=(--starter-blog=native --no-debug)
  echo '  backend/: app:seed --starter-blog=native (only on a fresh starter)'
fi
printf '  backend/: %s\n' "${backend[*]}"
echo "  frontend/: yarn start:public --host 127.0.0.1 --port $PUBLIC_PORT (SSR_API_BASE_URL=$API_BASE)"
[ "$admin" = 0 ] || echo "  frontend/: yarn start:admin (or ng serve admin) --port $ADMIN_PORT"
[ "$mailer" = 0 ] || echo "  smtp4dev: web $MAILER_WEB_PORT / SMTP $MAILER_SMTP_PORT / IMAP $MAILER_IMAP_PORT (loopback)"
echo '  backend/: php bin/console messenger:consume async scheduler_default --memory-limit=96M --time-limit=600 --no-debug (recycling worker; receivers from debug:container --tag=messenger.receiver)'
[ "$check" = 0 ] || { echo 'Check complete; nothing started or installed.'; exit 0; }

(umask 077; mkdir -p "$PROJECT_DIR/var"; mkdir "$PROJECT_DIR/var/dev-native.lock") 2>/dev/null ||
  native_fail "cannot acquire $PROJECT_DIR/var/dev-native.lock; another start may be in progress (remove a stale lock after a crash)."
cleanup() {
  [ "$detach" = 1 ] || native_stop
  rmdir "$PROJECT_DIR/var/dev-native.lock" 2>/dev/null || true
}
# Preserve an existing run: its PID file must never be replaced by a second invocation.
trap 'rmdir "$PROJECT_DIR/var/dev-native.lock" 2>/dev/null || true' EXIT
if [ -f "$NATIVE_PID_FILE" ]; then
  while IFS='|' read -r pid control; do
    native_owned "$pid" "$control" && native_fail 'already running; use make dev-native-stop first.'
  done < "$NATIVE_PID_FILE"
  while IFS='|' read -r pid control; do native_discard "$control"; done < "$NATIVE_PID_FILE"
  echo 'Removing stale native PID file.'
fi
(umask 077; : > "$NATIVE_PID_FILE")
# Failed detached starts also clean up every process already launched.
detach_requested=$detach; detach=0
trap cleanup EXIT
trap 'exit 0' INT TERM
native_app_env
cpu_export_limits
export SSR_API_BASE_URL="$API_BASE" ADMIN_API_PROXY_TARGET="$API_BASE"
export NG_ALLOWED_HOSTS=localhost,127.0.0.1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# A caller's PORT must not override Angular CLI --port.
unset PORT SSR_PORT
mkdir -p "$PROJECT_DIR/backend/var/data"
cd "$PROJECT_DIR/backend"
native_modules_write
[ -d vendor ] || native_installer composer install --no-interaction
cd "$PROJECT_DIR/frontend"
[ -d node_modules ] || corepack yarn install --immutable
cd "$PROJECT_DIR/backend"
native_modules_prepare
if native_personas; then
  native_persona_load
  if [ -n "${DEV_NATIVE_MAILER_HOST:-}" ]; then
    # The external sink is up already; it needs the personas before the first seed verifies the Admin login.
    native_persona_sink || native_fail 'the external mail sink refused the persona mailboxes (host name mismatch or settings API unavailable).'
    native_persona_ready || native_fail 'persona mailboxes not ready: SMTP AUTH or IMAP LOGIN/LIST failed at the external sink.'
    echo 'Persona mailboxes ready: SMTP AUTH and IMAP LOGIN/LIST passed for Admin, Editorial and Contact (external sink).'
  elif [ "$mailer" = 0 ]; then
    echo 'Persona mailboxes not ready: smtp4dev is not installed, so no mailbox exists and no mail is delivered.'
  fi
fi
# --no-debug: in APP_ENV=dev Doctrine keeps a backtrace per query, and all migrations of a fresh database exceed
# the 128 MB memory limit (v3.0.0 release run 3364); migrations need no profiler.
native_backend php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration --no-debug
# The Messenger table is created like in bin/db-migrate.sh (auto_setup is off); the worker needs it before it consumes.
native_backend php bin/console messenger:setup-transports --no-interaction
# Idempotent: only missing demo data is inserted; a failure stops the start like a failed migration (set -e).
native_backend php bin/console app:seed ${seed_args[@]+"${seed_args[@]}"}
# Role accounts of the QA registry (#941): only when the private registry exists and outside CI; never fails the start.
if [ -x "$PROJECT_DIR/bin/ensure-role-accounts.sh" ]; then "$PROJECT_DIR/bin/ensure-role-accounts.sh" --environment local-native --if-registry || true; fi
# Query the actual receivers instead of assuming that Messenger is installed/configured.
discovery_ok=0 transports=''
discovery_log="$PROJECT_DIR/var/dev-native-worker-discovery.log"
(umask 077; : > "$discovery_log")
if receivers=$(native_backend php bin/console debug:container --tag=messenger.receiver --format=json 2>"$discovery_log") &&
  transports=$(printf '%s' "$receivers" | php -r '
$d=json_decode(stream_get_contents(STDIN),true);
if (!is_array($d) || !isset($d["definitions"]) || !is_array($d["definitions"])) exit(1);
foreach ($d["definitions"] as $service) {
  if (!is_array($service) || !isset($service["tags"]) || !is_array($service["tags"])) exit(1);
  foreach ($service["tags"] as $tag) {
    $a=$tag["parameters"]["alias"] ?? "";
    if (!is_string($a)) exit(1);
    // The failure transport is never consumed: messenger:failed:retry replays it by hand (R-95-51).
    if (($tag["name"] ?? "") === "messenger.receiver" && $a !== "" && $a !== "failed") echo $a,"\n";
  }
}
' 2>>"$discovery_log"); then
  discovery_ok=1
else
  echo 'Receiver command failed or returned invalid JSON/metadata.' >> "$discovery_log"
  echo 'WARNING: Messenger receiver discovery failed; worker skipped. See var/dev-native-worker-discovery.log.' >&2
fi
native_require_free "$SYMFONY_PORT"
native_require_free "$PUBLIC_PORT"
[ "$admin" = 0 ] || native_require_free "$ADMIN_PORT"
if [ "$mailer" = 1 ]; then
  for port in "$MAILER_WEB_PORT" "$MAILER_SMTP_PORT" "$MAILER_IMAP_PORT"; do native_require_free "$port"; done
fi
set -m
if [ "${backend[0]}" = symfony ]; then
  native_start backend "$PROJECT_DIR/backend" /bin/bash "$PROJECT_DIR/bin/lib/dev-native-backend.sh" "$SYMFONY_PORT"
else
  native_start backend "$PROJECT_DIR/backend" "${backend[@]}"
fi
resource_gate "Native public compilation" || exit 1
native_start public "$PROJECT_DIR/frontend" corepack yarn start:public --host 127.0.0.1 --port "$PUBLIC_PORT" --proxy-config proxy.conf.mjs
if [ "$admin" = 1 ]; then
  admin_command=(start:admin)
  grep -q '"start:admin"' "$PROJECT_DIR/frontend/package.json" || admin_command=(ng serve admin)
  resource_gate "Native admin compilation" || exit 1
  native_start admin "$PROJECT_DIR/frontend" corepack yarn "${admin_command[@]}" --host 127.0.0.1 --port "$ADMIN_PORT"
fi
if [ "$mailer" = 1 ]; then
  export ServerOptions__Port="$MAILER_SMTP_PORT" ServerOptions__ImapPort="$MAILER_IMAP_PORT"
  export ServerOptions__AllowRemoteConnections=false ServerOptions__Pop3Port='' ServerOptions__Database=''
  native_start mailer "$PROJECT_DIR" smtp4dev --urls="http://127.0.0.1:$MAILER_WEB_PORT" --nousersettings
  # The first seed ran before SMTP existed. Retry the idempotent sink verification once it is reachable.
  if php -r '
$deadline = microtime(true) + 20;
do {
  $socket = @stream_socket_client("tcp://" . $argv[1] . ":" . $argv[2], $errno, $error, 0.5);
  if (false !== $socket) { fclose($socket); exit(0); }
  usleep(100000);
} while (microtime(true) < $deadline);
exit(1);
' "$MAILER_HOST" "$MAILER_SMTP_PORT"; then
    if native_personas; then
      native_persona_ready || native_fail 'persona mailboxes not ready: SMTP AUTH or IMAP LOGIN/LIST failed at the local smtp4dev.'
      echo 'Persona mailboxes ready: SMTP AUTH and IMAP LOGIN/LIST passed for Admin, Editorial and Contact.'
    fi
    (cd "$PROJECT_DIR/backend" && native_backend php bin/console app:seed) ||
      echo 'WARNING: Mail sink seed retry failed; run make seed ARGS="--native" to retry.' >&2
  else
    echo 'WARNING: Local SMTP is not reachable; run make seed ARGS="--native" once smtp4dev is ready.' >&2
  fi
fi
if [ "$discovery_ok" = 1 ] && [ -n "$transports" ]; then
  worker=(php bin/console messenger:consume)
  while IFS= read -r transport; do worker+=("$transport"); done <<< "$transports"
  worker+=(--memory-limit=96M --time-limit=600 --no-debug)
  native_start worker "$PROJECT_DIR/backend" /bin/bash "$PROJECT_DIR/bin/lib/dev-native-worker.sh" "${worker[@]}"
elif [ "$discovery_ok" = 1 ]; then
  echo 'Worker skipped: no Messenger receiver/transport is configured yet.'
fi
native_wait "$API_BASE/api/health"
native_wait "http://127.0.0.1:$PUBLIC_PORT/$(native_first_locale)"
[ "$admin" = 0 ] || native_wait "http://127.0.0.1:$ADMIN_PORT/admin/"
[ "$mailer" = 0 ] || native_wait "http://127.0.0.1:$MAILER_WEB_PORT/"
services=''
[ "$mailer" = 0 ] || services=mailer
print_endpoints native "$services"
detach=$detach_requested
rmdir "$PROJECT_DIR/var/dev-native.lock"
if [ "$detach" = 1 ]; then
  echo 'Detached; stop with make dev-native-stop. Logs: var/dev-native-*.log'
  exit 0
fi
echo 'Running; Ctrl+C or make dev-native-stop stops all started process groups. Logs: var/dev-native-*.log'
# Detect external stops and crashed children without leaving the other processes behind.
while [ -f "$NATIVE_PID_FILE" ]; do
  while IFS='|' read -r pid control; do
    native_owned "$pid" "$control" || native_fail 'a process exited; stopping native development.'
  done < "$NATIVE_PID_FILE"
  sleep 1
done
