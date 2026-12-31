# shellcheck shell=bash
# Native development lifecycle: prerequisite checks, process groups, PID record and cleanup (Bash 3.2).
. "$(dirname "${BASH_SOURCE[0]}")/../_base.sh"
. "$(dirname "${BASH_SOURCE[0]}")/../_project.sh"
NATIVE_PID_FILE="$PROJECT_DIR/var/dev-native.pid"
# The memory limit of production for every PHP process, set by loading this file, so that no PHP can start before it (#2854).
# PHP reads the directories in this order: an empty first entry is its own default directory, and a directory the developer
# has set stays in front. A script started by another one finds the entry and adds none.
case ":${PHP_INI_SCAN_DIR:-}:" in
  *":$PROJECT_DIR/bin/lib/dev-native-php:"*) ;;
  *) export PHP_INI_SCAN_DIR="${PHP_INI_SCAN_DIR:-}:$PROJECT_DIR/bin/lib/dev-native-php" ;;
esac

native_fail() { echo "dev-native: $1" >&2; exit 1; }
native_discard() {
  case "$1" in "$PROJECT_DIR"/var/dev-native.*) rm -f "$1" "$1.alive" ;; esac
}
# Each group has a private FIFO owned by its supervisor. Stop requests cannot signal a reused PID.
native_owned() {
  local attempt=0
  case "$1" in ''|*[!0-9]*) return 1 ;; esac
  case "$2" in "$PROJECT_DIR"/var/dev-native.*) ;; *) return 1 ;; esac
  [ "$1" -gt 1 ] && [ -p "$2" ] && [ ! -L "$2" ] || return 1
  rm -f "$2.alive"
  while [ "$attempt" -lt 100 ]; do
    # A FIFO drops its data when the last descriptor closes, so a ping sent before the supervisor has opened
    # the FIFO is lost. Repeat it until the supervisor answers (a slow start on a loaded runner).
    [ $((attempt % 10)) -ne 0 ] || printf 'ping\n' 3<> "$2" >&3
    # Only this FIFO's supervisor can acknowledge its own PID. Never trust a
    # leftover response, or a live unrelated process which has reused the PID.
    if [ -f "$2.alive" ] && [ "$(cat "$2.alive")" = "$1" ]; then return 0; fi
    [ -p "$2" ] || return 1
    sleep 0.02
    attempt=$((attempt + 1))
  done
  return 1
}

native_stop() {
  local pid control attempt pending
  [ -f "$NATIVE_PID_FILE" ] || { rm -f "$PROJECT_DIR/var/dev-native.modules.yaml"; echo 'No native development PID file; nothing to stop.'; return 0; }
  while IFS='|' read -r pid control; do
    if native_owned "$pid" "$control"; then
      # Open read/write so a stale FIFO without a reader cannot block this command.
      printf 'stop\n' 3<> "$control" >&3
    else
      native_discard "$control"
    fi
  done < "$NATIVE_PID_FILE"
  for attempt in 1 2 3 4 5 6 7 8; do
    pending=0
    while IFS='|' read -r pid control; do
      [ ! -p "$control" ] || pending=1
    done < "$NATIVE_PID_FILE"
    [ "$pending" = 1 ] || break
    sleep 1
  done
  [ "$pending" = 0 ] || { echo 'Native stop timed out; PID file preserved.' >&2; return 1; }
  rm -f "$NATIVE_PID_FILE"
  rm -f "$PROJECT_DIR/var/dev-native.modules.yaml"
  echo 'Native development processes stopped.'
}

native_tools() {
  local failed=0 version tool
  version=$(php -r 'echo PHP_MAJOR_VERSION,".",PHP_MINOR_VERSION;' 2>/dev/null) || version=''
  [ "$version" = 8.5 ] || { echo 'MISSING PHP 8.5: brew install php@8.5'; failed=1; }
  if ! php -r 'exit(extension_loaded("pdo_sqlite") && extension_loaded("intl") ? 0 : 1);' 2>/dev/null; then
    echo 'MISSING PHP pdo_sqlite/intl: brew reinstall php@8.5'; failed=1
  fi
  version=$(node -v 2>/dev/null) || version=''
  version=${version#v}; version=${version%%.*}
  case "$version" in ''|*[!0-9]*) version=0 ;; esac
  [ "$version" -ge 24 ] || { echo 'MISSING Node >= 24: brew install node@24'; failed=1; }
  for tool in composer corepack curl; do
    command -v "$tool" >/dev/null 2>&1 || { echo "MISSING $tool: brew install $tool"; failed=1; }
  done
  [ "$failed" = 0 ] || native_fail 'prerequisites missing; nothing was started.'
  # Corepack resolves the pinned Yarn without requiring a global yarn shim.
  (cd "$PROJECT_DIR/frontend" && corepack yarn --version >/dev/null 2>&1) ||
    native_fail 'Yarn via Corepack is unavailable; run corepack install in frontend/.'
}

native_port() {
  local port
  port=$(env_get "$1" "$2")
  case "$port" in ''|*[!0-9]*) native_fail "invalid $1 (value hidden)" ;; esac
  [ "${#port}" -le 5 ] && [ "$port" -gt 0 ] && [ "$port" -le 65535 ] || native_fail "invalid $1 (value hidden)"
  printf '%s' "$port"
}

native_require_free() {
  php -r '$s=@stream_socket_server("tcp://127.0.0.1:".$argv[1]); exit($s ? 0 : 1);' "$1" 2>/dev/null ||
    native_fail "port $1 is unavailable; stop the other development mode first."
}

# A usable APP_SECRET (>= 16 characters, the Symfony form token minimum) from the environment file wins. Otherwise a
# development secret is generated once per checkout in the ignored var/ directory (0600) and reused. Never printed.
native_secret() {
  local secret file="$PROJECT_DIR/var/dev-native.secret"
  secret="$(env_get APP_SECRET)"
  if [ "${#secret}" -ge 16 ]; then printf '%s' "$secret"; return 0; fi
  secret=''
  [ ! -d "$file" ] || native_fail 'var/dev-native.secret is a directory; remove it.'
  # A reused file must be private first; if that is impossible it is unusable and replaced.
  if [ -f "$file" ] && [ ! -L "$file" ] && chmod 600 "$file" 2>/dev/null; then secret="$(cat "$file" 2>/dev/null)" || secret=''; fi
  if [ "${#secret}" -lt 32 ]; then
    secret="$(openssl rand -hex 32 2>/dev/null)" && [ "${#secret}" -ge 32 ] ||
      secret="$(od -An -N32 -tx1 /dev/urandom 2>/dev/null | tr -d ' \n')"
    [ "${#secret}" -ge 32 ] || native_fail 'cannot generate a development APP_SECRET (openssl and od unavailable).'
    (
      umask 077
      mkdir -p "$PROJECT_DIR/var" || exit 1
      tmp="$(mktemp "$PROJECT_DIR/var/dev-native-secret.XXXXXX")" || exit 1
      printf '%s\n' "$secret" > "$tmp" || { rm -f "$tmp"; exit 1; }
      chmod 600 "$tmp" || { rm -f "$tmp"; exit 1; }
      mv -f "$tmp" "$file" || { rm -f "$tmp"; exit 1; }
    ) || native_fail 'cannot store the development APP_SECRET in var/dev-native.secret.'
  fi
  printf '%s' "$secret"
}

# The SMTP host of the sink: loopback, or DEV_NATIVE_MAILER_HOST where smtp4dev runs elsewhere (the e2e job's service
# container, docs/ci.md). Only a host name or an IPv4 address; never a DSN with credentials.
native_mailer_host() {
  local host="${DEV_NATIVE_MAILER_HOST:-127.0.0.1}"
  case "$host" in ''|*[!A-Za-z0-9.-]*|-*) native_fail 'invalid DEV_NATIVE_MAILER_HOST (a host name or IPv4 address)' ;; esac
  printf '%s' "$host"
}

# Ports and the application environment of the native stack. Its own NATIVE_* keys (block 1025x) keep it apart from the
# Docker dev stack, which uses PUBLIC_DEV_PORT, ADMIN_DEV_PORT and MAILER_*_PORT (#448); a missing key falls back here.
# Shared, shared by bin/dev-native.sh and bin/dev-native-console.sh.
native_ports() {
  SYMFONY_PORT=$(native_port SYMFONY_PORT 10201)
  PUBLIC_PORT=$(native_port NATIVE_PUBLIC_PORT 10252)
  ADMIN_PORT=$(native_port NATIVE_ADMIN_PORT 10253)
  # The admin production build of the e2e job (frontend/e2e/server/admin-static.ts), started by Playwright, not here.
  ADMIN_E2E_PORT=$(native_port ADMIN_E2E_PORT 10244)
  MAILER_WEB_PORT=$(native_port NATIVE_MAILER_WEB_PORT 10250)
  MAILER_SMTP_PORT=$(native_port NATIVE_MAILER_SMTP_PORT 10251)
  MAILER_IMAP_PORT=$(native_port NATIVE_MAILER_IMAP_PORT 10254)
  MAILER_HOST=$(native_mailer_host)
  # An external sink (the CI job's smtp4dev service, docs/ci.md) keeps its own IMAP port, discovered with its host.
  if [ -n "${DEV_NATIVE_MAILER_HOST:-}" ]; then
    MAILER_IMAP_PORT=${DEV_NATIVE_MAILER_IMAP_PORT:-1143}
    case "$MAILER_IMAP_PORT" in ''|*[!0-9]*|??????*) native_fail 'invalid DEV_NATIVE_MAILER_IMAP_PORT' ;; esac
  fi
  API_BASE="http://127.0.0.1:$SYMFONY_PORT"
}

# Persona mailboxes (#1668, docs/docker.md): the same switch as Compose, MAIL_PERSONAS=1 from the caller or the environment
# file. Their logins and mailbox passwords live in var/dev-native.personas (0600, like var/dev-native.secret): created once,
# kept across restarts, written by bin/mail-accounts.sh --runtime native when role ensuring names other addresses. Never printed.
NATIVE_PERSONA_FILE="$PROJECT_DIR/var/dev-native.personas"
# The dormant CI Gate (bin/lib/dev-native-gate.sh) keeps its own allowlisted anonymous contract.
native_personas() { [ "${NATIVE_GATE:-0}" != 1 ] && [ "${MAIL_PERSONAS:-$(env_get MAIL_PERSONAS 0)}" = 1 ]; }

native_persona_load() {
  local role upper value
  if [ ! -f "$NATIVE_PERSONA_FILE" ]; then
    [ ! -e "$NATIVE_PERSONA_FILE" ] || native_fail 'var/dev-native.personas is not a regular file; remove it.'
    (
      umask 077
      mkdir -p "$PROJECT_DIR/var" || exit 1
      tmp="$(mktemp "$PROJECT_DIR/var/dev-native-personas.XXXXXX")" || exit 1
      for role in admin editorial contact; do
        upper=$(printf '%s' "$role" | tr '[:lower:]' '[:upper:]')
        value="$(openssl rand -hex 16 2>/dev/null)" || value="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
        printf 'MAIL_PERSONA_%s=qa-%s-local-native@example.invalid\nMAIL_PERSONA_%s_PASSWORD=%s\n' "$upper" "$role" "$upper" "$value"
      done > "$tmp" || { rm -f "$tmp"; exit 1; }
      mv -f "$tmp" "$NATIVE_PERSONA_FILE" || { rm -f "$tmp"; exit 1; }
    ) || native_fail 'cannot store the persona mailboxes in var/dev-native.personas.'
  fi
  [ ! -L "$NATIVE_PERSONA_FILE" ] && chmod 600 "$NATIVE_PERSONA_FILE" 2>/dev/null || native_fail 'var/dev-native.personas must be a private regular file.'
  for role in ADMIN EDITORIAL CONTACT; do
    value=$(env_value "$NATIVE_PERSONA_FILE" "MAIL_PERSONA_$role") || value=''
    case "$value" in *@*.*) ;; *) native_fail "var/dev-native.personas lacks the $role address" ;; esac
    case "$value" in *[!A-Za-z0-9._+@-]*) native_fail "invalid $role address in var/dev-native.personas" ;; esac
    eval "PERSONA_$role=\$value"
    value=$(env_value "$NATIVE_PERSONA_FILE" "MAIL_PERSONA_${role}_PASSWORD") || value=''
    case "$value" in ''|*[!A-Za-z0-9._~-]*) native_fail "invalid $role mailbox password in var/dev-native.personas" ;; esac
    [ "${#value}" -ge 16 ] || native_fail "invalid $role mailbox password in var/dev-native.personas"
    eval "PERSONA_${role}_PASSWORD=\$value"
  done
}

# The sink's own settings: only the mailer process receives all three mailbox passwords.
native_mailer_env() {
  native_personas || return 0
  native_persona_load
  export ServerOptions__AuthenticationRequired=true ServerOptions__SmtpAllowAnyCredentials=false
  export ServerOptions__DeliverMessagesToUsersDefaultMailbox=false ServerOptions__LockSettings=true
  export ServerOptions__Users__0__Username="$PERSONA_ADMIN" ServerOptions__Users__0__Password="$PERSONA_ADMIN_PASSWORD" ServerOptions__Users__0__DefaultMailbox=Default
  export ServerOptions__Users__1__Username="$PERSONA_EDITORIAL" ServerOptions__Users__1__Password="$PERSONA_EDITORIAL_PASSWORD" ServerOptions__Users__1__DefaultMailbox=Editorial
  export ServerOptions__Users__2__Username="$PERSONA_CONTACT" ServerOptions__Users__2__Password="$PERSONA_CONTACT_PASSWORD" ServerOptions__Users__2__DefaultMailbox=Contact
  export ServerOptions__Mailboxes__0__Name=Editorial ServerOptions__Mailboxes__0__Recipients="$PERSONA_EDITORIAL"
  export ServerOptions__Mailboxes__1__Name=Contact ServerOptions__Mailboxes__1__Recipients="$PERSONA_CONTACT"
}

# The checker's view of this sink: loopback for a local smtp4dev, the discovered private address for an external one.
native_persona_config() {
  local host=127.0.0.1 address=127.0.0.1
  [ -z "${DEV_NATIVE_MAILER_HOST:-}" ] || { host=mailer; address=$MAILER_HOST; }
  printf '{"environment":"%s","smtp":{"host":"%s","address":"%s","port":%s,"encryption":"none"},"imap":{"host":"%s","address":"%s","port":%s,"encryption":"none"},"bounds":{"smtp":{"host":"%s","address":"%s","port":%s,"encryption":"none"},"imap":{"host":"%s","address":"%s","port":%s,"encryption":"none"}},"personas":{"admin":"%s","editorial":"%s","contact":"%s"},"catch_all":"admin"}' \
    "$1" "$host" "$address" "$MAILER_SMTP_PORT" "$host" "$address" "$MAILER_IMAP_PORT" "$host" "$address" "$MAILER_SMTP_PORT" "$host" "$address" "$MAILER_IMAP_PORT" \
    "$PERSONA_ADMIN" "$PERSONA_EDITORIAL" "$PERSONA_CONTACT"
}

native_persona_secrets() {
  printf '{"admin":{"smtp":"%s","imap":"%s"},"editorial":{"smtp":"%s","imap":"%s"},"contact":{"smtp":"%s","imap":"%s"}}' \
    "$PERSONA_ADMIN_PASSWORD" "$PERSONA_ADMIN_PASSWORD" "$PERSONA_EDITORIAL_PASSWORD" "$PERSONA_EDITORIAL_PASSWORD" "$PERSONA_CONTACT_PASSWORD" "$PERSONA_CONTACT_PASSWORD"
}

# SMTP AUTH and IMAP LOGIN/LIST of all three personas through the shared checker; only READINESS_OK counts.
# Readiness is awaited, not sampled: smtp4dev applies new settings by restarting its SMTP and IMAP servers a few seconds
# after its settings API already serves them (it offers no state that marks the restart as done), and a fresh sink may
# still be starting. A failed attempt (refused or closed connection, a login refused while the users are applied) is
# repeated after NATIVE_PERSONA_READY_PAUSE seconds until NATIVE_PERSONA_READY_TIMEOUT seconds have passed; a sink that
# is down or has other credentials fails the same way, only after that bound. Neither value is a secret.
native_persona_ready() {
  local environment=local-native result deadline pause=${NATIVE_PERSONA_READY_PAUSE:-2} timeout=${NATIVE_PERSONA_READY_TIMEOUT:-60}
  [ -z "${DEV_NATIVE_MAILER_HOST:-}" ] || environment=e2e
  case "$pause$timeout" in *[!0-9]*) native_fail 'invalid NATIVE_PERSONA_READY_PAUSE or NATIVE_PERSONA_READY_TIMEOUT (whole seconds)' ;; esac
  command -v python3 >/dev/null 2>&1 || return 1
  deadline=$(( $(date +%s) + timeout ))
  while :; do
    result=$(native_persona_secrets | python3 -B "$PROJECT_DIR/bin/lib/persona-mail.py" readiness 3< <(native_persona_config "$environment")) || true
    case "$result" in '{"code": "READINESS_OK"'*) return 0 ;; esac
    [ "$(date +%s)" -lt "$deadline" ] || return 1
    sleep "$pause"
  done
}

# An external sink starts before its job knows the personas: its settings API receives them after the run-unique host name
# (MAILER_EXPECTED_HOSTNAME) matched, so a foreign job's sink never sees a password. The passwords travel on stdin only.
native_persona_sink() {
  native_persona_secrets | python3 -I -c '
import json, sys, time, urllib.request
host, port, expected, users = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4].split(",")
secrets = json.load(sys.stdin)
url = "http://%s:%s/api/server" % (host, port)
settings = json.load(urllib.request.urlopen(url, timeout=5))
if not expected or settings.get("hostName") != expected:
    sys.exit(3)
roles = ("admin", "editorial", "contact")
boxes = ("Default", "Editorial", "Contact")
settings.update({"authenticationRequired": True, "smtpAllowAnyCredentials": False, "deliverMessagesToUsersDefaultMailbox": False,
    "users": [{"username": users[i], "password": secrets[roles[i]]["smtp"], "defaultMailbox": boxes[i]} for i in range(3)],
    "mailboxes": [{"name": boxes[i], "recipients": users[i]} for i in (1, 2)]})
request = urllib.request.Request(url, data=json.dumps(settings).encode(), method="POST", headers={"Content-Type": "application/json"})
if urllib.request.urlopen(request, timeout=5).status != 200:
    sys.exit(4)
# smtp4dev reloads its settings file a few seconds later; wait (bounded) until it serves exactly these users.
for attempt in range(60):
    current = json.load(urllib.request.urlopen(url, timeout=5))
    if [u.get("username") for u in current.get("users") or []] == users \
            and [m.get("name") for m in current.get("mailboxes") or []] == ["Editorial", "Contact"]:
        sys.exit(0)
    time.sleep(0.5)
sys.exit(5)
' "$MAILER_HOST" "${DEV_NATIVE_MAILER_WEB_PORT:-8025}" "${MAILER_EXPECTED_HOSTNAME:-}" "$PERSONA_ADMIN,$PERSONA_EDITORIAL,$PERSONA_CONTACT" >/dev/null 2>&1
}

native_app_env() {
  if [ "${APP_CONTENT_MODEL+x}" != x ]; then
    APP_CONTENT_MODEL=$(env_value "$ENV_FILE" APP_CONTENT_MODEL) || APP_CONTENT_MODEL=v3
  fi
  export APP_CONTENT_MODEL
  . "$PROJECT_DIR/docker/php/content-model.sh"
  content_model_apply "$PROJECT_DIR" || native_fail 'Invalid content model; backend was not started.'
  export DB=sqlite APP_ENV=dev APP_DEBUG=1 LOCK_DSN=flock MEDIA_XACCEL=0 DOCKER_MODE=dev
  export APP_PUBLIC_BASE_URL="http://localhost:$PUBLIC_PORT" DEFAULT_URI="$API_BASE"
  # Further entry points of the same site (R-95-38): the admin dev server and the admin build of the e2e job sign in
  # from their own ports; both talk to this backend (#423).
  export APP_TRUSTED_ORIGINS="http://localhost:$ADMIN_PORT,http://localhost:$ADMIN_E2E_PORT"
  # The consent journey intercepts Vimeo locally; ordinary development keeps its configured frame policy.
  if [ "${NATIVE_E2E:-0}" = 1 ]; then
    export CSP_FRAME_SRC=https://player.vimeo.com
  fi
}

native_modules_write() {
  local file="$PROJECT_DIR/var/dev-native.modules.yaml"
  rm -f "$file"
  if { [ "${NATIVE_E2E:-0}" = 1 ] || [ "${NATIVE_GATE:-0}" = 1 ]; } && [ ! -f "$PROJECT_DIR/.starter.lock" ]; then
    (umask 077; printf '%s\n' 'modules: { customers: { available: true } }' > "$file")
  fi
}

native_modules_prepare() {
  native_modules_write
  # APP_MODULES_OVERRIDE is read only at compilation, including when returning to ordinary native development.
  native_backend php bin/console cache:clear
  if [ ! -f "$PROJECT_DIR/backend/var/data/basic.sqlite" ]; then
    native_backend php bin/console cache:pool:clear insights.dedupe ||
      echo 'WARNING: Visitor cache could not be cleared; continuing startup.' >&2
  fi
}

native_modules_env() {
  unset APP_MODULES_OVERRIDE
  if [ -f "$PROJECT_DIR/var/dev-native.modules.yaml" ]; then
    export APP_MODULES_OVERRIDE="$PROJECT_DIR/var/dev-native.modules.yaml"
  fi
}

# Composer auto-scripts need the installation manifest before their first container build, never runtime secrets.
native_installer() (
  native_modules_env
  exec "$@"
)

# native_fail inside $(...) only ends the substitution, so the result is checked here before anything is exported.
native_backend_env() {
  local secret
  native_modules_env
  secret="$(native_secret)" || native_fail 'no usable APP_SECRET; the backend was not started.'
  [ "${#secret}" -ge 16 ] || native_fail 'no usable APP_SECRET; the backend was not started.'
  export APP_SECRET="$secret"
  export DATABASE_URL="sqlite:///$PROJECT_DIR/backend/var/data/basic.sqlite"
  export MAILER_DSN="smtp://$MAILER_HOST:$MAILER_SMTP_PORT"
  # Native backends reach the sink on loopback (or the explicit e2e service host), not Compose's mailer:1143.
  # These values are independent of any IMAP account restored from a production database.
  export MAIL_TEST_IMAP_HOST="$MAILER_HOST"
  export MAIL_TEST_IMAP_PORT="$MAILER_IMAP_PORT"
  export MAIL_TEST_IMAP_ENCRYPTION=none
  export MAIL_TEST_IMAP_USER="$(env_get MAILER_IMAP_USER dev)"
  if native_personas; then
    # Backend, worker and console share one effective contract: the Admin login sends, the bounds admit exactly
    # this sink and the three persona addresses. Only the Admin mailbox password reaches the application.
    native_persona_load
    export MAILER_DSN="smtp://$PERSONA_ADMIN:$PERSONA_ADMIN_PASSWORD@$MAILER_HOST:$MAILER_SMTP_PORT"
    export MAIL_TEST_SMTP_HOST="$MAILER_HOST" MAIL_TEST_SMTP_PORT="$MAILER_SMTP_PORT" MAIL_TEST_SMTP_ENCRYPTION=none
    export MAIL_TEST_SMTP_USERS="$PERSONA_ADMIN,$PERSONA_EDITORIAL,$PERSONA_CONTACT"
    export MAIL_TEST_IMAP_USERS="$MAIL_TEST_SMTP_USERS" MAIL_TEST_IMAP_USER="$PERSONA_ADMIN"
  fi
  export MAIL_SINK_DSN="$MAILER_DSN"
  export MAIL_FROM_ADDRESS="$(env_get MAIL_FROM_ADDRESS noreply@example.com)"
}

native_backend() (
  native_backend_env
  if [ "${NATIVE_GATE:-0}" = 1 ]; then native_gate_exec backend "$@"; else exec "$@"; fi
)

native_start() {
  local name="$1" dir="$2" pid control; shift 2
  control=$(umask 077; mktemp "$PROJECT_DIR/var/dev-native.XXXXXX")
  rm "$control"
  mkfifo -m 600 "$control"
  (umask 077; : > "$PROJECT_DIR/var/dev-native-$name.log")
  (
    case "$name" in backend|worker|media) native_backend_env ;; mailer) native_mailer_env ;; esac
    if [ "${NATIVE_GATE:-0}" = 1 ]; then
      native_gate_exec "$name" /bin/bash "$PROJECT_DIR/bin/lib/dev-native-process.sh" "$control" "$dir" "$@"
    else
      exec /bin/bash "$PROJECT_DIR/bin/lib/dev-native-process.sh" "$control" "$dir" "$@"
    fi
  ) </dev/null >>"$PROJECT_DIR/var/dev-native-$name.log" 2>&1 &
  pid=$!
  printf '%s|%s\n' "$pid" "$control" >> "$NATIVE_PID_FILE"
  echo "Started $name (PID $pid)."
}

# The language prefix of the public health probe (issue 2156): the first language of SITE_LOCALES (frontend/libs/project/site.ts),
# read by the helper of the E2E run (frontend/tools/e2e-locales.mjs). `/en` is a 404 where English is not enabled. `en` if the
# helper cannot run (no Node yet, no site.ts), which is the starter's own first language.
native_first_locale() {
  local locale
  locale="$(cd "$PROJECT_DIR/frontend" && env -i PATH="$PATH" node --input-type=module -e "import { enabledLocales } from './tools/e2e-locales.mjs'; console.log(enabledLocales(process.cwd()).first)" 2>/dev/null)" || locale=''
  case "$locale" in [a-z][a-z]) printf '%s\n' "$locale" ;; *) printf 'en\n' ;; esac
}

native_wait() {
  local url="$1" deadline pid control
  deadline=$(( $(date +%s) + ${DEV_NATIVE_TIMEOUT:-180} ))
  while :; do
    while IFS='|' read -r pid control; do
      native_owned "$pid" "$control" || native_fail 'a process exited; see var/dev-native-*.log.'
    done < "$NATIVE_PID_FILE"
    curl --fail --silent --output /dev/null --max-time 3 "$url" && return 0
    [ "$(date +%s)" -lt "$deadline" ] || native_fail 'health timeout; see var/dev-native-*.log.'
    sleep 1
  done
}
