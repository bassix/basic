#!/bin/bash
# Isolated native lifecycle, dry run and secret handling (Bash 3.2).
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout with spaces"
mkdir -p "$root/bin/lib" "$root/backend" "$root/frontend" "$T_DIR/stubs"
cp "$T_ROOT"/bin/{_base,_project,dev-native,dev-native-stop,dev-native-console,seed}.sh "$root/bin/"
cp -R "$T_ROOT"/bin/lib/dev-native{,-process,-backend,-worker}.sh "$T_ROOT/bin/lib/dev-native-php" "$root/bin/lib/"
mkdir -p "$root/docker/php"
cp "$T_ROOT/docker/php/content-model.sh" "$root/docker/php/"
cp "$T_ROOT"/bin/lib/{env-value,resource-gate,cpu-count}.sh "$root/bin/lib/"
export CPU_CGROUP_ROOT="$T_DIR/cgroup" CPU_PROC_CGROUP="$T_DIR/proc-cgroup"
mkdir -p "$CPU_CGROUP_ROOT"
: > "$CPU_PROC_CGROUP"
printf '200000 100000\n' > "$CPU_CGROUP_ROOT/cpu.max"
cp "$T_ROOT/.env.dist" "$root/.env.dist"
printf '{"scripts":{"start:public":"ng serve public"}}\n' > "$root/frontend/package.json"
export DOCKER_LIST_ROOT="$root" NATIVE_CALLS="$T_DIR/calls"
unset DOCKER_ENV_FILE
unset APP_MODULES_OVERRIDE
real_php=$(command -v php)
# The expected memory limit comes from production's own file, so the native one cannot drift away from it (#2854).
production_memory=$(sed -n 's/^memory_limit *= *//p' "$T_ROOT/docker/php/conf.d/app.ini")
export NATIVE_REAL_PHP="$real_php" NATIVE_REAL_NODE="$(command -v node)"
# Both php stubs write down what EVERY call was given, also the short checks of tools and ports; php_scans judges them all (#2854).
export NATIVE_PHP_SCANS="$T_DIR/php-scans"
: > "$NATIVE_PHP_SCANS"
php_scans() {
  local name=$1 part
  assert_eq '' "$(grep -v '^[^|]*:/.*/bin/lib/dev-native-php|' "$NATIVE_PHP_SCANS" | sort | uniq -c)" "$name: no PHP starts without the memory limit"
  shift
  for part in "$@"; do assert_contains "$NATIVE_PHP_SCANS" "$part" "$name: the call '$part' was watched"; done
  : > "$NATIVE_PHP_SCANS"
}
cat > "$T_DIR/stubs/php" <<'STUB'
#!/bin/bash
printf '%s|%s\n' "${PHP_INI_SCAN_DIR-unset}" "$(printf '%s' "$*" | tr '\n' ' ')" >> "$NATIVE_PHP_SCANS"
case "$*" in
  *bin/console*|-S*)
    # The limit a real PHP takes from this environment (#2854).
    echo "php memory=$("$NATIVE_REAL_PHP" -r 'echo ini_get("memory_limit"), " own=", get_cfg_var("native.own") ?: "unset";') $*" >> "$NATIVE_CALLS"
    modules=unset
    if [ -n "${APP_MODULES_OVERRIDE:-}" ]; then
      modules=missing
      if [ -f "$APP_MODULES_OVERRIDE" ] &&
        [ "$(cat "$APP_MODULES_OVERRIDE")" = 'modules: { customers: { available: true } }' ]; then
        modules=ready
      fi
    fi
    if [ "${NATIVE_COMPOSER_AUTOSCRIPT:-0}" = 1 ]; then
      echo "composer auto-script cache cleared modules=$modules" >> "$NATIVE_CALLS"
      exit 0
    fi
    echo "module process $modules $*" >> "$NATIVE_CALLS" ;;
esac
case "$*:${NATIVE_EXPECT_PERSONAS:-0}" in
  *bin/console*:1|-S*:1)
    # Persona contract (#1668): the Admin login sends, bounds name this sink and the three addresses; record a
    # checksum per process kind (never a value) so backend and worker parity can be compared.
    state="$DOCKER_LIST_ROOT/var/dev-native.personas"
    admin=$(sed -n 's/^MAIL_PERSONA_ADMIN=//p' "$state"); password=$(sed -n 's/^MAIL_PERSONA_ADMIN_PASSWORD=//p' "$state")
    users="$admin,$(sed -n 's/^MAIL_PERSONA_EDITORIAL=//p' "$state"),$(sed -n 's/^MAIL_PERSONA_CONTACT=//p' "$state")"
    host=${NATIVE_EXPECT_MAILER_HOST:-127.0.0.1}
    if [ "${MAIL_SINK_DSN:-}" = "smtp://$admin:$password@$host:10251" ] && [ "${MAILER_DSN:-}" = "$MAIL_SINK_DSN" ] &&
      [ "${MAIL_TEST_SMTP_HOST:-}" = "$host" ] && [ "${MAIL_TEST_SMTP_PORT:-}" = 10251 ] && [ "${MAIL_TEST_SMTP_ENCRYPTION:-}" = none ] &&
      [ "${MAIL_TEST_SMTP_USERS:-}" = "$users" ] && [ "${MAIL_TEST_IMAP_USERS:-}" = "$users" ] && [ "${MAIL_TEST_IMAP_USER:-}" = "$admin" ] &&
      [ "${MAIL_TEST_IMAP_HOST:-}" = "$host" ] && [ "${MAIL_TEST_IMAP_PORT:-}" = "${NATIVE_EXPECT_IMAP_PORT:-10254}" ] &&
      [ -z "${ServerOptions__Users__1__Password+x}${ServerOptions__Users__2__Password+x}" ] && [ "${DOCKER_MODE:-}" = dev ]; then
      kind=backend; case "$*" in *messenger:consume*) kind=worker ;; *bin/console*) kind=console ;; esac
      echo "persona environment correct $kind $(printf '%s|%s|%s|%s' "$MAIL_SINK_DSN" "$MAIL_TEST_SMTP_USERS" "$MAIL_TEST_IMAP_HOST" "$MAIL_TEST_IMAP_PORT" | cksum | tr -d ' ')" >> "$NATIVE_CALLS"
    else echo 'persona environment incorrect' >> "$NATIVE_CALLS"; fi ;;
esac
case "$*" in
  *bin/console*|-S*)
    if [ "${NATIVE_EXPECT_PERSONAS:-0}" = 1 ]; then :; elif [ "${DATABASE_URL:-}" = "sqlite:///$DOCKER_LIST_ROOT/backend/var/data/basic.sqlite" ] &&
      [ "${DOCKER_MODE:-}" = dev ] && [ "${MAIL_SINK_DSN:-}" = "smtp://${NATIVE_EXPECT_MAILER_HOST:-127.0.0.1}:10251" ] && [ "${MAILER_DSN:-}" = "smtp://${NATIVE_EXPECT_MAILER_HOST:-127.0.0.1}:10251" ] && [ "${MAIL_FROM_ADDRESS:-}" = noreply@example.com ] &&
      [ "${MAIL_TEST_IMAP_HOST:-}" = "${NATIVE_EXPECT_MAILER_HOST:-127.0.0.1}" ] && [ "${MAIL_TEST_IMAP_PORT:-}" = "${NATIVE_EXPECT_IMAP_PORT:-10254}" ] && [ "${MAIL_TEST_IMAP_ENCRYPTION:-}" = none ] && [ "${MAIL_TEST_IMAP_USER:-}" = dev ] &&
      { [ "${APP_SECRET:-}" = canary-native-secret-4711 ] ||
        { [ "${NATIVE_EXPECT_GENERATED:-0}" = 1 ] && [ "${#APP_SECRET}" -ge 32 ]; }; }; then
      echo 'backend environment correct' >> "$NATIVE_CALLS"
      # Record length and a checksum of a generated secret, never the value.
      [ "${NATIVE_EXPECT_GENERATED:-0}" = 0 ] ||
        echo "generated secret ok length=${#APP_SECRET} sum=$(printf '%s' "$APP_SECRET" | cksum | tr -d ' ')" >> "$NATIVE_CALLS"
    else echo 'backend environment incorrect' >> "$NATIVE_CALLS"; fi ;;
esac
case "$*" in
  *cache:clear*) echo "launcher cache cleared modules=${APP_MODULES_OVERRIDE-unset}" >> "$NATIVE_CALLS" ;;
  *cache:pool:clear\ insights.dedupe*)
    echo 'visitor cache clear' >> "$NATIVE_CALLS"
    exit "${NATIVE_DEDUPE_FAIL:-0}" ;;
  *PHP_MAJOR_VERSION*) echo "${NATIVE_PHP_VERSION:-8.5}" ;;
  *extension_loaded*) exit 0 ;;
  *stream_socket_server*) [ "${NATIVE_BUSY_PORT:-}" != "${!#}" ] ;;
  *stream_socket_client*)
    [ "${NATIVE_SMTP_FAIL:-0}" = 0 ] || exit 1
    for attempt in $(seq 1 50); do
      grep -q '^mailer ' "$NATIVE_CALLS" && break
      sleep 0.01
    done
    grep -q '^mailer ' "$NATIVE_CALLS" || exit 1
    echo 'smtp ready' >> "$NATIVE_CALLS"
    touch "$NATIVE_CALLS.smtp-ready" ;;
  *json_decode*) exec "$NATIVE_REAL_PHP" "$@" ;;
  *debug:container*)
    case "${NATIVE_DISCOVERY:-ok}" in
      failed) echo 'simulated container failure' >&2; exit 1 ;;
      malformed) echo 'not JSON'; exit 0 ;;
      schema) echo '{"unexpected":{}}'; exit 0 ;;
    esac
    if [ "${NATIVE_TRANSPORTS:-0}" = 1 ]; then
      printf '%s' '{"definitions":{"transport":{"tags":[{"name":"messenger.receiver","parameters":{"alias":"async"}}]},"failure":{"tags":[{"name":"messenger.receiver","parameters":{"alias":"failed"}}]},"schedule":{"tags":[{"name":"messenger.receiver","parameters":{"alias":"scheduler_default"}}]}}}'
    else printf '%s' '{"definitions":{}}'; fi ;;
  *messenger:consume*)
    echo "$PPID" >> "$NATIVE_CALLS.supervisors"
    echo "worker $*" >> "$NATIVE_CALLS"
    if [ -n "${NATIVE_WORKER_EXIT:-}" ] && [ ! -e "$NATIVE_CALLS.worker-exit" ]; then
      touch "$NATIVE_CALLS.worker-exit"
      exit "$NATIVE_WORKER_EXIT"
    fi
    exec /bin/sleep 120 ;;
  *doctrine:migrations*)
    rm -f "$NATIVE_CALLS.smtp-ready"
    echo "migration $DB $APP_ENV $LOCK_DSN" >> "$NATIVE_CALLS"
    touch "$DOCKER_LIST_ROOT/backend/var/data/basic.sqlite" ;;
  *messenger:setup-transports*) echo "setup-transports $DB" >> "$NATIVE_CALLS" ;;
  *app:seed*)
    case "$*" in *--starter-blog=native*) echo starter-blog >> "$NATIVE_CALLS" ;; esac
    [ "${NATIVE_SEED_FAIL:-0}" = 0 ] || { echo 'simulated seed failure' >&2; exit 1; }
    if [ "${NATIVE_SEED_RETRY_FAIL:-0}" = 1 ] && [ -e "$NATIVE_CALLS.smtp-ready" ]; then
      echo 'simulated seed retry failure' >&2; exit 1
    fi
    echo "seed $DB $APP_ENV $LOCK_DSN" >> "$NATIVE_CALLS" ;;
  -S*) echo "$PPID" >> "$NATIVE_CALLS.supervisors"; echo "php workers=${PHP_CLI_SERVER_WORKERS-unset}" >> "$NATIVE_CALLS"; echo "php $*" >> "$NATIVE_CALLS"; exec /bin/sleep 120 ;;
  *) exit 1 ;;
esac
STUB
cat > "$T_DIR/stubs/node" <<'STUB'
#!/bin/bash
[ "$1" != -v ] || { echo "${NATIVE_NODE_VERSION:-v24.22.1}"; exit 0; }
exec "$NATIVE_REAL_NODE" "$@"
STUB
cat > "$T_DIR/stubs/corepack" <<'STUB'
#!/bin/bash
[ -z "${APP_SECRET+x}${DATABASE_URL+x}${MAILER_DSN+x}${MAIL_FROM_ADDRESS+x}${ServerOptions__Users__0__Password+x}" ] || echo 'frontend secret leak' >> "$NATIVE_CALLS"
[ "$*" != 'yarn --version' ] || { echo 4.18.0; exit 0; }
printf '%s\n' "$*" >> "$NATIVE_CALLS"
case "$*" in *start:public*|*start:admin*) echo "compiler $* workers=${NG_BUILD_MAX_WORKERS-unset}" >> "$NATIVE_CALLS" ;; esac
[ "$*" != 'yarn install --immutable' ] || { echo "yarn umask $(umask)" >> "$NATIVE_CALLS"; exit 0; }
echo "$PPID" >> "$NATIVE_CALLS.supervisors"
# A descendant in the same process group must also disappear on stop.
[ "${NATIVE_IGNORE_TERM:-0}" = 0 ] || trap '' TERM
/bin/sleep 120 &
echo "$!" > "$NATIVE_CALLS.child"
wait
STUB
cat > "$T_DIR/stubs/composer" <<'STUB'
#!/bin/bash
echo 'composer install' >> "$NATIVE_CALLS"
echo "composer umask $(umask)" >> "$NATIVE_CALLS"
echo "composer modules=${APP_MODULES_OVERRIDE-unset}" >> "$NATIVE_CALLS"
secrets=absent
secret_keys="${APP_SECRET+x}${DATABASE_URL+x}${MAILER_DSN+x}${MAIL_SINK_DSN+x}${MAIL_FROM_ADDRESS+x}"
secret_keys+="${ServerOptions__Users__0__Password+x}${ServerOptions__Users__1__Password+x}${ServerOptions__Users__2__Password+x}"
[ -z "$secret_keys" ] || secrets=present
echo "composer backend secrets=$secrets" >> "$NATIVE_CALLS"
# Composer's Symfony auto-scripts build the first container on an installation without vendor/.
NATIVE_COMPOSER_AUTOSCRIPT=1 php bin/console cache:clear
STUB
cat > "$T_DIR/stubs/curl" <<'STUB'
#!/bin/bash
exit "${NATIVE_CURL_EXIT:-0}"
STUB
# The shared persona checker and the external sink's settings API (#1668): record arguments and the shape of the private
# input, never a value; NATIVE_READINESS=fail and NATIVE_SINK_EXIT simulate a sink that refuses, NATIVE_READINESS=flakyN one
# that refuses its first N attempts (a sink restarting after a settings change).
cat > "$T_DIR/stubs/python3" <<'STUB'
#!/bin/bash
input=$(cat)
for value in $(sed -n 's/^MAIL_PERSONA_[A-Z]*_PASSWORD=//p' "$DOCKER_LIST_ROOT/var/dev-native.personas" 2>/dev/null); do
  case "$*" in *"$value"*) echo 'persona password on argv' >> "$NATIVE_CALLS" ;; esac
  case "$input" in *"$value"*) ;; *) echo 'persona password missing from stdin' >> "$NATIVE_CALLS" ;; esac
done
case "$*" in
  *persona-mail.py\ readiness)
    config=$(cat <&3)
    echo "readiness $(printf '%s' "$config" | sed -E 's/.*"environment":"([^"]*)".*"smtp":\{"host":"([^"]*)","address":"([^"]*)","port":([0-9]+).*"imap":\{"host":"[^"]*","address":"[^"]*","port":([0-9]+).*/\1 \2 \3 \4 \5/')" >> "$NATIVE_CALLS"
    readiness=${NATIVE_READINESS:-ok}
    case "$readiness" in flaky*)
      attempts=$(( $(cat "$NATIVE_CALLS.attempts" 2>/dev/null || echo 0) + 1 )); echo "$attempts" > "$NATIVE_CALLS.attempts"
      readiness=fail; [ "$attempts" -le "${NATIVE_READINESS#flaky}" ] || readiness=ok ;;
    esac
    if [ "$readiness" = ok ]; then echo '{"code": "READINESS_OK", "assertions": []}'; else echo '{"code": "IMAP_AUTH_FAILED", "assertions": []}'; exit 1; fi ;;
  -I\ -c*) shift 3; echo "sink settings $1 $2 ${3:-none} users=$4" >> "$NATIVE_CALLS"; exit "${NATIVE_SINK_EXIT:-0}" ;;
  *) exit 1 ;;
esac
STUB
# A restricted PATH excludes the machine's optional services and exercises PHP fallback.
chmod +x "$T_DIR/stubs/"*
export PATH="$T_DIR/stubs:/usr/bin:/bin"
# The cases below keep the anonymous sink contract; the persona section at the end sets MAIL_PERSONAS=1.
export MAIL_PERSONAS=0
run "$root/bin/dev-native.sh" --unknown
assert_rc 2 'unknown argument is rejected'
run "$root/bin/dev-native-stop.sh" --unknown
assert_rc 2 'stop rejects arguments'
run "$root/bin/dev-native.sh" --help
assert_rc 0 'help succeeds without prerequisites'
run "$root/bin/dev-native.sh" --check
assert_rc 0 'check succeeds using template fallback'
assert_contains "$T_OUT" 'No .env found; using .env.dist' 'missing environment has an explicit fallback'
assert_contains "$T_OUT" 'php -S 127.0.0.1:10201 -t public public/index.php' 'PHP fallback uses Symfony router'
assert_contains "$T_OUT" 'app:seed' 'plan names the demo data seed step'
assert_contains "$T_OUT" 'dotnet tool install --global Rnwood.Smtp4dev' 'smtp4dev installation hint'
assert_contains "$T_OUT" 'make up ARGS="--mode minimal"' 'optional container alternative'
[ ! -e "$NATIVE_CALLS" ] && pass 'check starts and installs nothing' || fail 'check started a process'
assert_contains "$T_OUT" 'messenger:consume async scheduler_default' 'check lists the worker'
assert_contains "$T_OUT" 'MAILER_DSN=smtp://127.0.0.1:10251' 'check names the loopback mail sink'
# The e2e job's smtp4dev is a service container: DEV_NATIVE_MAILER_HOST moves the SMTP host, nothing else (#265).
run env DEV_NATIVE_MAILER_HOST=172.22.0.4 "$root/bin/dev-native.sh" --check
assert_rc 0 'a mail host override passes the check'
assert_contains "$T_OUT" 'MAILER_DSN=smtp://172.22.0.4:10251' 'the override points the backend at the sink service'
# The native stack has its own port keys (block 1025x, #448): it shares no default with the Docker dev stack, the
# template documents them, and a Docker key in .env does not move the native stack.
run "$root/bin/dev-native.sh" --check
for pair in 'NATIVE_PUBLIC_PORT=10252' 'NATIVE_ADMIN_PORT=10253' 'NATIVE_MAILER_WEB_PORT=10250' 'NATIVE_MAILER_SMTP_PORT=10251' 'NATIVE_MAILER_IMAP_PORT=10254'; do
  grep -qx "$pair" "$root/.env.dist" && pass ".env.dist documents $pair" || fail ".env.dist lacks $pair"
done
assert_contains "$T_OUT" '--port 10252' 'native public default is in the native block'
for pair in 'PUBLIC_DEV_PORT=10242' 'ADMIN_DEV_PORT=10243' 'MAILER_WEB_PORT=10225' 'MAILER_SMTP_PORT=10226' 'MAILER_IMAP_PORT=10227'; do
  grep -qx "$pair" "$root/.env.dist" && pass "the Docker key $pair is unchanged" || fail "the Docker key $pair changed"
done
mv "$root/.env.dist" "$root/.env.dist.orig"
printf 'PUBLIC_DEV_PORT=19001\nADMIN_DEV_PORT=19002\nMAILER_WEB_PORT=19003\nMAILER_SMTP_PORT=19004\nMAILER_IMAP_PORT=19005\n' > "$root/.env.dist"
run "$root/bin/dev-native.sh" --check
assert_contains "$T_OUT" '--port 10252' 'Docker keys do not move the native public port, a missing native key falls back'
assert_contains "$T_OUT" 'MAILER_DSN=smtp://127.0.0.1:10251' 'Docker keys do not move the native SMTP port'
mv "$root/.env.dist.orig" "$root/.env.dist"
for host in 'user:secret@evil.example' 'evil.example:25/?x' '-oProxy'; do
  run env DEV_NATIVE_MAILER_HOST="$host" "$root/bin/dev-native.sh" --check
  assert_rc 1 "mail host override '$host' is refused"
  assert_contains "$T_ERR" 'invalid DEV_NATIVE_MAILER_HOST' "refusal of '$host' names the variable"
  assert_not_contains "$T_OUT" 'secret@' "refused value '$host' never reaches the plan"
done
[ ! -e "$root/var" ] && pass 'check writes no PID or log directory' || fail 'check created state'
run env NATIVE_PHP_VERSION=8.4 "$root/bin/dev-native.sh" --check
assert_rc 1 'wrong PHP version fails before startup'
assert_contains "$T_OUT" 'MISSING PHP 8.5' 'missing PHP message gives required version'
run env NATIVE_NODE_VERSION=v22.0.0 "$root/bin/dev-native.sh" --check
assert_rc 1 'old Node fails before startup'
# Hostile values are data; neither source nor output the environment file.
cp "$root/.env.dist" "$root/.env"
cat >> "$root/.env" <<'ENV'
APP_SECRET=canary-native-secret-4711
GITEA_TOKEN=$(touch SHOULD_NOT_EXIST)
ENV
run "$root/bin/dev-native.sh" --check --detach
assert_rc 0 'check takes precedence over detach'
assert_not_contains "$T_OUT" 'canary-native-secret-4711' 'secret is absent from check output'
assert_not_contains "$T_ERR" 'canary-native-secret-4711' 'secret is absent from stderr'
[ ! -e SHOULD_NOT_EXIST ] && pass 'environment values are never evaluated' || fail 'environment executed'
# bin/dev-native-console.sh runs one console command with the backend environment of the stack (#265).
run "$root/bin/dev-native-console.sh"
assert_rc 2 'console without a command prints the usage'
: > "$NATIVE_CALLS"
run env DOCKER_MODE=prod APP_SECRET=caller-secret MAILER_DSN=caller-mail DEV_NATIVE_MAILER_HOST=mailer.ci NATIVE_EXPECT_MAILER_HOST=mailer.ci NATIVE_EXPECT_IMAP_PORT=1143 "$root/bin/dev-native-console.sh" app:seed
assert_rc 0 'console runs the command'
assert_contains "$NATIVE_CALLS" 'backend environment correct' 'console passes the native backend environment, never the caller secrets'
assert_contains "$NATIVE_CALLS" 'seed sqlite dev flock' 'console runs with DB=sqlite, APP_ENV=dev, LOCK_DSN=flock'
assert_not_contains "$T_OUT" 'canary-native-secret-4711' 'console prints no secret'
: > "$NATIVE_CALLS"
run env DOCKER_MODE=prod "$root/bin/seed.sh" --native
assert_rc 0 'native seed runs with a production caller mode'
assert_contains "$NATIVE_CALLS" 'backend environment correct' 'native seed selects the native sink and dev mode for safe account provisioning'
assert_contains "$NATIVE_CALLS" 'seed sqlite dev flock' 'native seed uses the native database and runtime'
run env DEV_NATIVE_MAILER_HOST='a b' "$root/bin/dev-native-console.sh" app:seed
assert_rc 1 'console refuses an invalid mail host'
mkdir -p "$T_DIR/own-ini"
printf 'native.own = kept\nmemory_limit = 64M\n' > "$T_DIR/own-ini/own.ini"
run env PHP_INI_SCAN_DIR="$T_DIR/own-ini" "$root/bin/dev-native-console.sh" app:seed
assert_contains "$NATIVE_CALLS" "php memory=$production_memory own=kept bin/console app:seed" 'the PHP_INI_SCAN_DIR of a developer stays, only the memory limit is the native one'
rm -f "$NATIVE_CALLS"
# A script entry and nested admin key do not define an Angular admin project.
printf '{"scripts":{"start:admin":"ng serve admin"}}\n' > "$root/frontend/package.json"
printf '{"projects":{"public":{"admin":{}}}}\n' > "$root/frontend/angular.json"
run /bin/bash -c 'umask 022; exec "$@"' bash env PHP_CLI_SERVER_WORKERS=4 APP_SECRET=caller-secret DATABASE_URL=caller-db MAILER_DSN=caller-mail MAIL_FROM_ADDRESS=caller@example.invalid "$root/bin/dev-native.sh" --detach
assert_rc 0 'detach starts and waits successfully'
assert_file "$root/var/dev-native.pid" 'PID file is created'
assert_contains "$NATIVE_CALLS" 'launcher cache cleared modules=unset' 'ordinary startup clears the cache without a module override'
[ ! -e "$root/var/dev-native.modules.yaml" ] && pass 'ordinary startup writes no module override' || fail 'ordinary startup enabled customers'
assert_contains "$NATIVE_CALLS" 'composer install' 'missing vendor triggers Composer install'
assert_contains "$NATIVE_CALLS" 'composer modules=unset' 'ordinary installer has no module override'
assert_contains "$NATIVE_CALLS" 'composer backend secrets=absent' 'ordinary installer receives no backend secrets'
assert_not_contains "$NATIVE_CALLS" 'composer backend secrets=present' 'caller secrets do not reach the installer'
assert_contains "$NATIVE_CALLS" 'yarn install --immutable' 'missing node_modules triggers immutable install'
assert_contains "$NATIVE_CALLS" 'migration sqlite dev flock' 'migrations receive native configuration'
assert_contains "$NATIVE_CALLS" 'setup-transports sqlite' 'the Messenger table is created natively'
assert_contains "$NATIVE_CALLS" 'seed sqlite dev flock' 'seed receives native configuration'
assert_eq 1 "$(grep -c '^seed ' "$NATIVE_CALLS")" 'without a local mailer seed runs only once'
if grep -Fq NATIVE_MEDIA_ROOT "$T_ROOT/bin/dev-native.sh"; then
  fail 'native launcher cannot select a filesystem media bypass'
else
  pass 'native launcher cannot select a filesystem media bypass'
fi
migration_line=$(grep -n '^migration ' "$NATIVE_CALLS" | head -n 1 | cut -d: -f1)
assert_eq "$(grep -c '^visitor cache clear$' "$NATIVE_CALLS")" 1 'a missing database clears visitor dedupe once'
dedupe_line=$(sed -n '/^visitor cache clear$/=' "$NATIVE_CALLS")
if [ -n "$dedupe_line" ] && [ -n "$migration_line" ] && [ "$dedupe_line" -lt "$migration_line" ]; then
  pass 'visitor dedupe is cleared before migrations'
else
  fail 'visitor dedupe is cleared before migrations'
fi
transports_line=$(grep -n '^setup-transports ' "$NATIVE_CALLS" | head -n 1 | cut -d: -f1)
seed_line=$(grep -n '^seed ' "$NATIVE_CALLS" | head -n 1 | cut -d: -f1)
[ -n "$migration_line" ] && [ -n "$transports_line" ] && [ -n "$seed_line" ] && [ "$transports_line" -gt "$migration_line" ] && [ "$seed_line" -gt "$transports_line" ] &&
  pass 'transport setup runs after the migrations, seed after both' || fail 'migration, transport setup and seed are out of order' "migration=$migration_line transports=$transports_line seed=$seed_line"
assert_contains "$NATIVE_CALLS" 'composer umask 0022' 'private state umask does not affect Composer'
assert_contains "$NATIVE_CALLS" 'yarn umask 0022' 'private state umask does not affect Yarn'
assert_contains "$NATIVE_CALLS" 'backend environment correct' 'backend receives its secrets'
assert_not_contains "$NATIVE_CALLS" 'backend environment incorrect' 'all backend commands receive native secrets'
assert_not_contains "$NATIVE_CALLS" 'frontend secret leak' 'Yarn install and Angular receive no backend or caller secrets'
assert_contains "$NATIVE_CALLS" 'php -S 127.0.0.1:10201 -t public public/index.php' 'PHP actually binds loopback'
assert_contains "$NATIVE_CALLS" 'php workers=2' 'native startup caps the CI PHP pool to two cores'
# The limit of production for every PHP process, also the auto-scripts of the installer (#2854).
assert_eq "$production_memory" "$(env PHP_INI_SCAN_DIR="$T_ROOT/bin/lib/dev-native-php" "$real_php" -r 'echo ini_get("memory_limit");')" 'native PHP and production have the same memory limit'
assert_eq "$production_memory" "$(sed -n 's/^php memory=\([^ ]*\) .*/\1/p' "$NATIVE_CALLS" | sort -u)" 'every PHP process of the native start has the memory limit of production'
assert_contains "$NATIVE_CALLS" "php memory=$production_memory own=unset bin/console cache:clear" 'the container build has the memory limit of production'
assert_contains "$NATIVE_CALLS" 'compiler yarn start:public --host 127.0.0.1 --port 10252 --proxy-config proxy.conf.mjs workers=2' 'native public startup exports the compiler ceiling'
assert_contains "$NATIVE_CALLS" 'yarn start:public --host 127.0.0.1 --port 10252' 'public Angular actually binds loopback'
assert_not_contains "$NATIVE_CALLS" 'yarn start:admin' 'script and nested admin key do not start admin'
assert_contains "$T_OUT" 'Worker skipped:' 'absent transport is explicitly skipped'
assert_contains "$T_OUT" 'http://localhost:10252/en' 'native public endpoint is printed'
assert_not_contains "$T_OUT" 'canary-native-secret-4711' 'startup does not disclose secrets'
before=$(cat "$root/var/dev-native.pid")
run "$root/bin/dev-native.sh" --detach
assert_rc 1 'a second run is refused'
assert_eq "$(cat "$root/var/dev-native.pid")" "$before" 'second run preserves original records'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop succeeds'
[ ! -e "$root/var/dev-native.pid" ] && pass 'stop removes PID file' || fail 'PID file left behind'
child=$(cat "$NATIVE_CALLS.child")
kill -0 "$child" 2>/dev/null && fail 'descendant survived stop' || pass 'stop kills process group descendants'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop is idempotent'
: > "$NATIVE_CALLS"
run "$root/bin/dev-native.sh" --detach
assert_rc 0 'an existing database starts successfully'
assert_not_contains "$NATIVE_CALLS" 'visitor cache clear' 'an existing database preserves visitor dedupe'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'the existing database run stops'
rm "$root/backend/var/data/basic.sqlite"
: > "$NATIVE_CALLS"
run env NATIVE_DEDUPE_FAIL=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'an unavailable visitor cache does not prevent a fresh start'
assert_eq "$(grep -c '^visitor cache clear$' "$NATIVE_CALLS")" 1 'a failing visitor cache clear is attempted once'
assert_contains "$T_ERR" 'WARNING: Visitor cache could not be cleared' 'a failed visitor cache clear is diagnosed'
assert_contains "$NATIVE_CALLS" 'migration sqlite dev flock' 'migrations still run after a visitor cache failure'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'the fresh run with unavailable visitor cache stops'
# The real CI launcher path opts in explicitly, shares its override with console/workers, and tears it down.
rm -rf "$root/var" "$root/backend/vendor" "$root/backend/var/cache"
: > "$NATIVE_CALLS"
run env NATIVE_TRANSPORTS=1 "$root/bin/dev-native.sh" --e2e --detach
assert_rc 0 'explicit E2E startup succeeds'
assert_contains "$root/var/dev-native.modules.yaml" 'modules: { customers: { available: true } }' 'E2E writes only customer availability'
assert_contains "$NATIVE_CALLS" "launcher cache cleared modules=$root/var/dev-native.modules.yaml" \
  'E2E cache rebuild sees the installation override'
first_process=$(sed -n '/^composer auto-script /{p;q;}' "$NATIVE_CALLS")
assert_eq "$first_process" 'composer auto-script cache cleared modules=ready' \
  'fresh E2E first backend process sees the override variable and its file during Composer auto-scripts'
assert_contains "$NATIVE_CALLS" 'composer backend secrets=absent' 'E2E installer receives no backend secrets'
assert_contains "$NATIVE_CALLS" "composer modules=$root/var/dev-native.modules.yaml" 'E2E installer receives the installation override'
assert_not_contains "$NATIVE_CALLS" 'composer backend secrets=present' 'E2E installer has only the module override and ordinary installer environment'
assert_not_contains "$NATIVE_CALLS" 'module process unset' 'every E2E backend process receives the override'
assert_not_contains "$NATIVE_CALLS" 'module process missing' 'every E2E backend process receives an existing module file'
run "$root/bin/dev-native-console.sh" app:seed
assert_rc 0 'a separate console caller adopts the E2E installation override'
assert_not_contains "$NATIVE_CALLS" 'module process unset' 'the console shares the module override'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'E2E stack stops'
[ ! -e "$root/var/dev-native.modules.yaml" ] && pass 'E2E teardown removes the override' || fail 'E2E teardown left the override'
printf '%s\n' 'modules: { customers: { available: true } }' > "$root/var/dev-native.modules.yaml"
run "$root/bin/dev-native-stop.sh"
[ ! -e "$root/var/dev-native.modules.yaml" ] && pass 'teardown removes a crash leftover without a PID file' || fail 'crash override remained'
# With dependencies present, only the launcher can rebuild the container as installation availability changes.
mkdir -p "$root/backend/vendor" "$root/frontend/node_modules"
mkdir -p "$root/fixtures/demo/starter"
printf '{}\n' >"$root/fixtures/demo/starter/set.json"
for mode in ordinary e2e ordinary; do
  : > "$NATIVE_CALLS"
  start_args=(--detach)
  expected_modules=unset
  if [ "$mode" = e2e ]; then
    start_args+=(--e2e)
    expected_modules="$root/var/dev-native.modules.yaml"
  fi
  run "$root/bin/dev-native.sh" "${start_args[@]}"
  assert_rc 0 "$mode restart with installed dependencies succeeds"
  if [ "$mode" = e2e ]; then
    assert_not_contains "$NATIVE_CALLS" starter-blog 'browser stacks skip the starter blog'
  else
    assert_contains "$NATIVE_CALLS" starter-blog 'ordinary startup checks for a fresh starter'
  fi
  assert_not_contains "$NATIVE_CALLS" 'composer install' "$mode restart skips the installed dependencies"
  assert_contains "$NATIVE_CALLS" "launcher cache cleared modules=$expected_modules" "$mode restart rebuilds with its own module availability"
  run "$root/bin/dev-native-stop.sh"
  assert_rc 0 "$mode restart stops"
done
printf '100000 100000\n' > "$CPU_CGROUP_ROOT/cpu.max"
run env PHP_CLI_SERVER_WORKERS=4 "$root/bin/dev-native.sh" --detach
assert_rc 0 'one-core native startup succeeds'
assert_contains "$NATIVE_CALLS" 'php workers=unset' 'one-core native PHP uses single-process mode'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'one-core native startup remains stoppable'
printf '200000 100000\n' > "$CPU_CGROUP_ROOT/cpu.max"
mkdir "$root/var/dev-native.lock"
run "$root/bin/dev-native.sh" --detach
assert_rc 1 'stale lock refuses startup'
assert_contains "$T_ERR" "$root/var/dev-native.lock" 'lock failure names the path to remove'
rmdir "$root/var/dev-native.lock"
# A dead supervisor can leave its FIFO and ping response behind after a crash.
/bin/sleep 120 &
dead=$!
kill -KILL "$dead"
wait "$dead" 2>/dev/null || true
control="$root/var/dev-native.stale"
mkfifo "$control"
: > "$control.alive"
printf '%s|%s\n' "$dead" "$control" > "$root/var/dev-native.pid"
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'dead supervisor with leftover FIFO stops successfully'
[ ! -e "$root/var/dev-native.pid" ] && [ ! -e "$control" ] && [ ! -e "$control.alive" ] &&
  pass 'stale record, FIFO and alive response are removed' || fail 'stale state survived stop'
# The PID may now belong to a live process unrelated to the FIFO; never signal it.
trap ': > "$T_DIR/unrelated-signalled"' TERM
mkfifo "$control"
printf '%s|%s\n' "$$" "$control" > "$root/var/dev-native.pid"
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'live unrelated PID with unread FIFO is discarded'
kill -0 "$$" && [ ! -e "$T_DIR/unrelated-signalled" ] && pass 'unrelated PID received no TERM' || fail 'unrelated PID signalled'
[ ! -e "$root/var/dev-native.pid" ] && [ ! -e "$control" ] &&
  pass 'unrelated record and FIFO are removed' || fail 'unrelated record survived stop'
trap - TERM
# Starting also discards stale FIFO/alive files, before replacing the records.
mkfifo "$control"
: > "$control.alive"
printf '%s|%s\n' "$dead" "$control" > "$root/var/dev-native.pid"
run env NATIVE_BUSY_PORT=10252 "$root/bin/dev-native.sh" --detach
assert_rc 1 'busy native port rejects startup'
assert_contains "$T_ERR" 'port 10252 is unavailable' 'busy port has an actionable error'
[ ! -e "$root/var/dev-native.pid" ] && [ ! -e "$control" ] && [ ! -e "$control.alive" ] &&
  pass 'startup discards stale records and control files' || fail 'startup left stale state'
assert_eq "$(count_files "$root/var" 'dev-native.??????')" 0 'busy port starts no supervisors'
mkdir -p "$root/backend/vendor" "$root/frontend/node_modules"
: > "$NATIVE_CALLS"
run env NATIVE_CURL_EXIT=1 DEV_NATIVE_TIMEOUT=0 "$root/bin/dev-native.sh" --detach
assert_rc 1 'health timeout fails detached start'
[ ! -e "$root/var/dev-native.pid" ] && pass 'failed detached start cleans up' || fail 'failed detached start left PID file'
assert_not_contains "$NATIVE_CALLS" 'install' 'existing dependencies are reused'
# A failing seed stops the start like a failing migration: no server is started.
: > "$NATIVE_CALLS"
run env NATIVE_SEED_FAIL=1 "$root/bin/dev-native.sh" --detach
assert_rc 1 'failing seed fails the start'
assert_contains "$T_ERR" 'simulated seed failure' 'seed error is visible'
assert_not_contains "$NATIVE_CALLS" 'php -S' 'failing seed starts no backend server'
assert_not_contains "$NATIVE_CALLS" 'yarn start:public' 'failing seed starts no frontend server'
[ ! -e "$root/var/dev-native.pid" ] && pass 'failing seed leaves no PID file' || fail 'failing seed left PID file'
# Discovery failures must never be reported as a successfully empty transport list.
for discovery in failed malformed schema; do
  run env NATIVE_DISCOVERY="$discovery" "$root/bin/dev-native.sh" --detach
  assert_rc 0 'receiver discovery failure leaves the other services available'
  assert_contains "$T_ERR" 'WARNING: Messenger receiver discovery failed' 'failed command or parser emits a warning'
  assert_contains "$T_ERR" 'var/dev-native-worker-discovery.log' 'discovery warning names its log'
  assert_not_contains "$T_OUT" 'no Messenger receiver/transport' 'discovery error is not an empty transport list'
  if [ "$discovery" = failed ]; then
    assert_contains "$root/var/dev-native-worker-discovery.log" 'simulated container failure' 'container error is preserved in the log'
  fi
  run "$root/bin/dev-native-stop.sh"
  assert_rc 0 'services stop after failed discovery'
done
# Exercise optional services and the Symfony CLI failure fallback.
printf '{"scripts":{"start:admin":"ng serve admin"}}\n' > "$root/frontend/package.json"
printf '{"projects":{"public":{},"admin":{}}}\n' > "$root/frontend/angular.json"
cat > "$T_DIR/stubs/symfony" <<'STUB'
#!/bin/bash
echo "symfony $*" >> "$NATIVE_CALLS"
echo "$PPID" >> "$NATIVE_CALLS.supervisors"
[ "${NATIVE_SYMFONY_OK:-0}" = 0 ] || exec /bin/sleep 120
exit 1
STUB
cat > "$T_DIR/stubs/smtp4dev" <<'STUB'
#!/bin/bash
[ -z "${APP_SECRET+x}${DATABASE_URL+x}${MAILER_DSN+x}" ] || echo 'mailer secret leak' >> "$NATIVE_CALLS"
echo "mailer $ServerOptions__Port $ServerOptions__ImapPort $ServerOptions__AllowRemoteConnections" >> "$NATIVE_CALLS"
[ -z "${ServerOptions__Users__2__Password:-}" ] || echo "mailer personas ${ServerOptions__AuthenticationRequired:-} ${ServerOptions__SmtpAllowAnyCredentials:-} ${ServerOptions__Users__1__DefaultMailbox:-} ${ServerOptions__Mailboxes__1__Name:-} ${ServerOptions__LockSettings:-}" >> "$NATIVE_CALLS"
echo "smtp4dev $*" >> "$NATIVE_CALLS"
echo "$PPID" >> "$NATIVE_CALLS.supervisors"
exec /bin/sleep 120
STUB
chmod +x "$T_DIR/stubs/symfony" "$T_DIR/stubs/smtp4dev"
before_seeds=$(grep -c '^seed ' "$NATIVE_CALLS")
run env NATIVE_TRANSPORTS=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'optional admin, worker and smtp4dev start with Symfony fallback'
assert_eq "$((before_seeds + 2))" "$(grep -c '^seed ' "$NATIVE_CALLS")" 'local mailer gets a second seed run'
ready_line=$(grep -n '^smtp ready' "$NATIVE_CALLS" | tail -n 1 | cut -d: -f1)
retry_line=$(grep -n '^seed ' "$NATIVE_CALLS" | tail -n 1 | cut -d: -f1)
[ "$retry_line" -gt "$ready_line" ] && pass 'seed retries only after SMTP is reachable' || fail 'seed retried before SMTP was reachable'
for attempt in $(seq 1 50); do
  grep -q 'mailer 10251 10254 false' "$NATIVE_CALLS" &&
    grep -q 'Symfony CLI failed; falling back' "$root/var/dev-native-backend.log" && break
  sleep 0.1
done
assert_contains "$NATIVE_CALLS" 'yarn start:admin' 'admin is started only when defined'
assert_contains "$NATIVE_CALLS" 'yarn start:admin --host 127.0.0.1 --port 10253' 'admin Angular actually binds loopback'
assert_contains "$NATIVE_CALLS" 'compiler yarn start:admin --host 127.0.0.1 --port 10253 workers=2' 'native admin startup exports the compiler ceiling'
assert_contains "$NATIVE_CALLS" 'symfony serve --port=10201 --no-tls --listen-ip=127.0.0.1' 'Symfony CLI actually receives loopback arguments'
assert_contains "$NATIVE_CALLS" 'worker bin/console messenger:consume async scheduler_default' 'configured transports start one worker without the failure transport'
assert_contains "$NATIVE_CALLS" 'messenger:consume async scheduler_default --memory-limit=96M --time-limit=600 --no-debug' 'only the worker has bounded lifetime and disabled debug collection'
assert_contains "$NATIVE_CALLS" 'mailer 10251 10254 false' 'native mail binds loopback on expected ports'
assert_contains "$NATIVE_CALLS" 'smtp4dev --urls=http://127.0.0.1:10250 --nousersettings' 'mailer web actually receives loopback arguments'
assert_not_contains "$NATIVE_CALLS" 'frontend secret leak' 'Angular receives no backend secrets'
assert_not_contains "$NATIVE_CALLS" 'mailer secret leak' 'smtp4dev receives no backend secrets'
assert_not_contains "$NATIVE_CALLS" 'backend environment incorrect' 'worker and backend receive native secrets'
assert_contains "$root/var/dev-native-backend.log" 'Symfony CLI failed; falling back' 'unusable Symfony CLI falls back explicitly'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop cleans up optional services too'
for failure in NATIVE_SEED_RETRY_FAIL NATIVE_SMTP_FAIL; do
  run env "$failure=1" "$root/bin/dev-native.sh" --detach
  assert_rc 0 "$failure never fails the native start"
  assert_contains "$T_ERR" 'WARNING:' "$failure is reported as a warning"
  run "$root/bin/dev-native-stop.sh"
  assert_rc 0 "$failure leaves services stoppable"
done
# Both normal limit exits and failures restart, without a tight retry loop.
for worker_exit in 0 255; do
  before_workers=$(grep -c '^worker ' "$NATIVE_CALLS")
  rm -f "$NATIVE_CALLS.worker-exit"
  run env NATIVE_TRANSPORTS=1 NATIVE_WORKER_EXIT="$worker_exit" "$root/bin/dev-native.sh" --detach
  assert_rc 0 "a worker exit $worker_exit keeps the native service supervised"
  for attempt in $(seq 1 100); do
    [ "$(grep -c '^worker ' "$NATIVE_CALLS")" -ge "$((before_workers + 2))" ] && break
    sleep 0.1
  done
  assert_eq "$((before_workers + 2))" "$(grep -c '^worker ' "$NATIVE_CALLS")" "worker exit $worker_exit starts exactly one replacement"
  assert_contains "$root/var/dev-native-worker.log" "Messenger worker exited ($worker_exit); restarting in 5 seconds." "exit $worker_exit is diagnosed with a bounded restart delay"
  run "$root/bin/dev-native-stop.sh"
  assert_rc 0 "the recycled worker stops with its service group after exit $worker_exit"
done
# Exercise a working Symfony CLI and projects.admin without a package script.
printf '{"scripts":{}}\n' > "$root/frontend/package.json"
run env NATIVE_SYMFONY_OK=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'working Symfony CLI starts successfully'
assert_not_contains "$root/var/dev-native-backend.log" 'falling back' 'working Symfony CLI does not use PHP fallback'
assert_contains "$NATIVE_CALLS" 'yarn ng serve admin --host 127.0.0.1 --port 10253' 'projects.admin starts without a package script'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'working Symfony CLI stops successfully'
# Foreground shutdown uses the same cleanup path as Ctrl+C.
"$root/bin/dev-native.sh" > "$T_DIR/foreground.log" 2>&1 &
launcher=$!
for attempt in $(seq 1 100); do
  grep -q 'Running; Ctrl+C' "$T_DIR/foreground.log" && break
  sleep 0.1
done
kill -TERM "$launcher"
wait "$launcher"
assert_eq "$?" 0 'foreground signal exits cleanly'
[ ! -e "$root/var/dev-native.pid" ] && pass 'foreground signal removes records' || fail 'foreground left records'
# Verify the bounded escalation when a service and its descendants ignore TERM.
run env NATIVE_IGNORE_TERM=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'TERM-resistant service starts'
started=$(date +%s)
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop escalates within its deadline for TERM-resistant descendants'
[ "$(( $(date +%s) - started ))" -le 8 ] && pass 'TERM-resistant shutdown is bounded to eight seconds' || fail 'shutdown exceeded its deadline'
child=$(cat "$NATIVE_CALLS.child")
kill -0 "$child" 2>/dev/null && fail 'TERM-resistant descendant survived stop' || pass 'escalation kills TERM-resistant descendant'
for control in "$root"/var/dev-native.??????; do
  [ ! -p "$control" ] || fail 'supervisor FIFO survived escalation'
done
# Check every supervisor observed by a service from this isolated checkout.
survivor=0
for pid in $(sort -u "$NATIVE_CALLS.supervisors"); do
  kill -0 "$pid" 2>/dev/null && survivor=1
done
[ "$survivor" = 0 ] && pass 'no supervisor from the temp checkout survives' || fail 'supervisor survived stop'
# Without a usable APP_SECRET the launcher generates one development secret per checkout in ignored var/ (#155).
cp "$root/.env.dist" "$root/.env"
printf 'APP_SECRET=\n' >> "$root/.env"
rm -f "$root/var/dev-native.secret"
secret_file="$root/var/dev-native.secret"
file_mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
unique_sums() { grep -o 'sum=[0-9]*' "$NATIVE_CALLS" | sort -u; }
: > "$NATIVE_CALLS"
run env NATIVE_EXPECT_GENERATED=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'start without APP_SECRET in the environment file succeeds'
assert_file "$secret_file" 'generated development secret is stored in var/'
generated=$(cat "$secret_file")
[ "${#generated}" -ge 32 ] && pass 'stored secret has at least 32 characters' || fail 'stored secret is too short'
assert_eq "$(file_mode "$secret_file")" 600 'stored secret is private (0600)'
assert_contains "$NATIVE_CALLS" 'generated secret ok length=' 'backend receives a generated secret of at least 32 characters'
assert_not_contains "$NATIVE_CALLS" 'backend environment incorrect' 'every backend command receives the generated secret'
assert_not_contains "$NATIVE_CALLS" 'frontend secret leak' 'generated secret does not reach Yarn or Angular'
assert_not_contains "$NATIVE_CALLS" 'mailer secret leak' 'generated secret does not reach smtp4dev'
assert_not_contains "$T_OUT" "$generated" 'generated secret is absent from stdout'
assert_not_contains "$T_ERR" "$generated" 'generated secret is absent from stderr'
assert_not_contains "$NATIVE_CALLS" "$generated" 'generated secret is absent from the recorded calls'
for log in "$root"/var/dev-native-*.log; do
  assert_not_contains "$log" "$generated" "generated secret is absent from $(basename "$log")"
done
first_sums=$(unique_sums)
assert_eq "$(printf '%s\n' "$first_sums" | wc -l | tr -d ' ')" 1 'all backend commands share one generated secret'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop after generated-secret start'
: > "$NATIVE_CALLS"
run env NATIVE_EXPECT_GENERATED=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'second start with the stored secret succeeds'
assert_eq "$(cat "$secret_file")" "$generated" 'second start keeps the stored secret'
assert_eq "$(unique_sums)" "$first_sums" 'second start reuses the generated secret'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop after reuse'
# A truncated file is replaced; a loose mode is not an issue because the file is rewritten privately.
printf 'short\n' > "$secret_file"
: > "$NATIVE_CALLS"
run env NATIVE_EXPECT_GENERATED=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'start with a too short stored secret succeeds'
[ "$(wc -c < "$secret_file" | tr -d ' ')" -ge 33 ] && pass 'too short stored secret is regenerated' || fail 'short secret kept'
assert_eq "$(file_mode "$secret_file")" 600 'regenerated secret is private (0600)'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop after regeneration'
# An unusable (shorter than 16 characters) value in the environment file is ignored; a usable one still wins.
printf 'APP_SECRET=tooshort\n' >> "$root/.env"
: > "$NATIVE_CALLS"
run env NATIVE_EXPECT_GENERATED=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'start with a short environment secret succeeds'
assert_contains "$NATIVE_CALLS" 'generated secret ok length=' 'short environment secret falls back to the generated one'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop after short environment secret'
printf 'APP_SECRET=canary-native-secret-4711\n' >> "$root/.env"
: > "$NATIVE_CALLS"
run "$root/bin/dev-native.sh" --detach
assert_rc 0 'start with a usable environment secret succeeds'
assert_contains "$NATIVE_CALLS" 'backend environment correct' 'usable environment secret wins over the generated one'
assert_not_contains "$NATIVE_CALLS" 'backend environment incorrect' 'environment secret reaches every backend command'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop after environment secret'
# A stored secret with loose permissions is made private and keeps its value.
cp "$root/.env.dist" "$root/.env"
loose=$(printf 'a1%.0s' $(seq 1 32))
printf '%s\n' "$loose" > "$secret_file"
chmod 644 "$secret_file"
: > "$NATIVE_CALLS"
run env NATIVE_EXPECT_GENERATED=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'start with a world-readable stored secret succeeds'
assert_eq "$(file_mode "$secret_file")" 600 'reused secret file is made private (0600)'
assert_eq "$(cat "$secret_file")" "$loose" 'reused secret keeps its value'
assert_contains "$NATIVE_CALLS" 'generated secret ok length=64' 'backend receives the reused secret'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'stop after reuse with loose mode'
# Failure paths: no empty secret may ever reach the backend, and nothing may be started.
rm -f "$secret_file"
mkdir "$secret_file"
: > "$NATIVE_CALLS"
run env NATIVE_EXPECT_GENERATED=1 "$root/bin/dev-native.sh" --detach
assert_rc 1 'an unusable secret path fails the start'
assert_contains "$T_ERR" 'var/dev-native.secret is a directory' 'unusable secret path has a clear message'
assert_contains "$T_ERR" 'no usable APP_SECRET' 'launcher states that no backend was started'
assert_not_contains "$NATIVE_CALLS" 'backend environment' 'no backend command runs without a usable secret'
assert_not_contains "$NATIVE_CALLS" 'php -S' 'no server is started without a usable secret'
[ ! -e "$root/var/dev-native.pid" ] && pass 'failed secret start leaves no PID file' || fail 'failed secret start left PID file'
cp "$T_ROOT/bin/seed.sh" "$root/bin/seed.sh"
run "$root/bin/seed.sh" --native
assert_rc 1 'native seed also fails when no secret is usable'
assert_not_contains "$NATIVE_CALLS" 'backend environment' 'native seed runs no backend command without a usable secret'
rmdir "$secret_file"
# Neither openssl nor od is available.
printf '#!/bin/bash\nexit 1\n' > "$T_DIR/stubs/openssl"
cp "$T_DIR/stubs/openssl" "$T_DIR/stubs/od"
chmod +x "$T_DIR/stubs/openssl" "$T_DIR/stubs/od"
: > "$NATIVE_CALLS"
run env NATIVE_EXPECT_GENERATED=1 "$root/bin/dev-native.sh" --detach
assert_rc 1 'start fails when no secret can be generated'
assert_contains "$T_ERR" 'cannot generate a development APP_SECRET' 'generation failure has a clear message'
assert_not_contains "$NATIVE_CALLS" 'backend environment' 'no backend command runs without a generated secret'
[ ! -e "$secret_file" ] && pass 'no secret file is written after a generation failure' || fail 'secret file written'
rm -f "$T_DIR/stubs/openssl" "$T_DIR/stubs/od"
# Persona mailboxes (#1668): one identity and folder contract on the native ports, one private state file kept across
# restarts, readiness only from the shared checker, and the mailbox passwords only where they belong. Readiness is
# retried without a real pause; deadline checks below use a clock advanced by each sample.
export MAIL_PERSONAS=1 NATIVE_EXPECT_PERSONAS=1 NATIVE_PERSONA_READY_PAUSE=0 NATIVE_PERSONA_READY_TIMEOUT=1
cat > "$T_DIR/stubs/date" <<'STUB'
#!/bin/bash
if [ "$*" = +%s ] && [ -n "${NATIVE_PERSONA_TEST_CLOCK:-}" ]; then
  sampled=$(cat "$NATIVE_PERSONA_TEST_CLOCK" 2>/dev/null || echo 0)
  echo "$sampled"
  echo "$((sampled + 1))" > "$NATIVE_PERSONA_TEST_CLOCK"
else
  exec /bin/date "$@"
fi
STUB
chmod +x "$T_DIR/stubs/date"
rm -rf "$root/var"
rm -rf "$root/backend/vendor"
: > "$NATIVE_CALLS"
state="$root/var/dev-native.personas"
run "$root/bin/dev-native.sh" --check
assert_rc 0 'persona plan succeeds'
assert_contains "$T_OUT" 'MAILER_DSN=smtp://[Admin persona login]@127.0.0.1:10251' 'the plan names the login, never a credential'
assert_contains "$T_OUT" 'persona mailboxes (MAIL_PERSONAS=1)' 'the plan names the persona mailboxes and their ports'
[ ! -e "$state" ] && pass 'the plan writes no persona state' || fail 'the plan wrote persona state'
mv "$T_DIR/stubs/smtp4dev" "$T_DIR/smtp4dev.off"
run env NATIVE_TRANSPORTS=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'personas without smtp4dev still start the stack'
assert_contains "$T_OUT" 'Persona mailboxes not ready: smtp4dev is not installed' 'a missing smtp4dev is named'
assert_not_contains "$T_OUT" 'Persona mailboxes ready' 'a missing smtp4dev never yields a mailbox-ready claim'
assert_contains "$NATIVE_CALLS" 'composer backend secrets=absent' 'persona startup runs the installer without backend secrets'
assert_not_contains "$NATIVE_CALLS" 'composer backend secrets=present' 'persona installer receives no mailbox password or backend secret'
assert_not_contains "$NATIVE_CALLS" 'readiness ' 'no readiness check runs without a sink'
assert_file "$state" 'the persona state file is created once'
[ "$(file_mode "$state")" = 600 ] && pass 'the persona state is owner-only' || fail 'the persona state is readable by others'
for attempt in $(seq 1 50); do grep -q 'persona environment correct worker' "$NATIVE_CALLS" && break; sleep 0.1; done
assert_not_contains "$NATIVE_CALLS" 'persona environment incorrect' 'every backend process receives the persona contract'
backend_sum=$(grep -m1 'persona environment correct backend' "$NATIVE_CALLS" | awk '{print $5}')
worker_sum=$(grep -m1 'persona environment correct worker' "$NATIVE_CALLS" | awk '{print $5}')
[ -n "$backend_sum" ] && [ "$backend_sum" = "$worker_sum" ] && pass 'backend and worker share the effective SMTP and IMAP values' || fail 'backend and worker differ'
before_state=$(cksum < "$state")
run "$root/bin/dev-native-stop.sh"
run env NATIVE_TRANSPORTS=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'a repeated persona start succeeds'
assert_eq "$before_state" "$(cksum < "$state")" 'a restart keeps the persona logins and mailbox passwords'
run "$root/bin/dev-native-stop.sh"
mv "$T_DIR/smtp4dev.off" "$T_DIR/stubs/smtp4dev"
: > "$NATIVE_CALLS"
run env NATIVE_TRANSPORTS=1 "$root/bin/dev-native.sh" --detach
assert_rc 0 'personas with a local smtp4dev start'
assert_contains "$NATIVE_CALLS" 'mailer personas true false Editorial Contact true' 'only the mailer receives the persona users, mailboxes and settings lock'
assert_contains "$NATIVE_CALLS" 'readiness local-native 127.0.0.1 127.0.0.1 10251 10254' 'readiness checks the native loopback SMTP and IMAP ports'
assert_contains "$T_OUT" 'Persona mailboxes ready: SMTP AUTH and IMAP LOGIN/LIST passed' 'readiness is reported after the checker passed'
ready_line=$(grep -n '^readiness ' "$NATIVE_CALLS" | tail -n 1 | cut -d: -f1)
retry_line=$(grep -n '^seed ' "$NATIVE_CALLS" | tail -n 1 | cut -d: -f1)
[ "$retry_line" -gt "$ready_line" ] && pass 'the seed verifies the Admin login only after readiness' || fail 'seed ran before readiness'
assert_not_contains "$NATIVE_CALLS" 'frontend secret leak' 'Angular receives no mailbox password'
assert_not_contains "$NATIVE_CALLS" 'persona password on argv' 'no mailbox password is passed as an argument'
assert_not_contains "$NATIVE_CALLS" 'persona password missing from stdin' 'the checker receives the passwords on stdin'
run "$root/bin/dev-native-stop.sh"
run env NATIVE_TRANSPORTS=1 NATIVE_READINESS=fail "$root/bin/dev-native.sh" --detach
assert_rc 1 'a failed persona readiness fails the start'
assert_contains "$T_ERR" 'persona mailboxes not ready' 'the readiness failure is named'
assert_not_contains "$T_OUT" 'Persona mailboxes ready' 'a failed check never claims readiness'
[ ! -e "$root/var/dev-native.pid" ] && pass 'a failed readiness stops what it started' || fail 'a failed readiness left processes'
# The CI job's sink: personas reach its settings API only after the run-unique host name matched, before the first seed.
mv "$T_DIR/stubs/smtp4dev" "$T_DIR/smtp4dev.off"
: > "$NATIVE_CALLS"
external=(env DEV_NATIVE_MAILER_HOST=172.22.0.4 DEV_NATIVE_MAILER_IMAP_PORT=1143 MAILER_EXPECTED_HOSTNAME=e2e-7-1-1 NATIVE_EXPECT_MAILER_HOST=172.22.0.4 NATIVE_EXPECT_IMAP_PORT=1143)
run "${external[@]}" "$root/bin/dev-native.sh" --detach
assert_rc 0 'personas at an external sink start'
users="qa-admin-local-native@example.invalid,qa-editorial-local-native@example.invalid,qa-contact-local-native@example.invalid"
assert_contains "$NATIVE_CALLS" "sink settings 172.22.0.4 8025 e2e-7-1-1 users=$users" 'the external sink receives exactly the three personas, bound to its host name'
assert_contains "$NATIVE_CALLS" 'readiness e2e mailer 172.22.0.4 10251 1143' 'readiness uses the discovered SMTP 10251 and IMAP 1143'
sink_line=$(grep -n '^sink settings' "$NATIVE_CALLS" | head -n 1 | cut -d: -f1)
migration_line=$(grep -n '^migration ' "$NATIVE_CALLS" | head -n 1 | cut -d: -f1)
[ "$sink_line" -lt "$migration_line" ] && pass 'the external sink knows the personas before migrations and the first seed' || fail 'sink provisioned too late'
assert_contains "$T_OUT" '(external sink)' 'external readiness is reported'
run "$root/bin/dev-native-stop.sh"
# A sink that restarts its servers after the settings change refuses the first attempts: readiness is awaited.
: > "$NATIVE_CALLS"; rm -f "$NATIVE_CALLS.attempts"
clock="$T_DIR/persona-clock"
refused_samples=2
restart_samples=$((refused_samples + 1))
rm -f "$clock"
run "${external[@]}" NATIVE_READINESS="flaky$refused_samples" NATIVE_PERSONA_READY_TIMEOUT="$restart_samples" \
  NATIVE_PERSONA_TEST_CLOCK="$clock" "$root/bin/dev-native.sh" --detach
assert_rc 0 'a sink that refuses twice and then accepts starts'
assert_eq "$restart_samples" "$(grep -c '^readiness ' "$NATIVE_CALLS")" 'readiness is checked again after each refusal'
assert_contains "$T_OUT" 'Persona mailboxes ready' 'readiness is claimed only after the passing attempt'
run "$root/bin/dev-native-stop.sh"
for failure in NATIVE_SINK_EXIT=3 NATIVE_READINESS=fail; do
  : > "$NATIVE_CALLS"
  rm -f "$clock"
  run "${external[@]}" "$failure" NATIVE_PERSONA_READY_TIMEOUT="$refused_samples" \
    NATIVE_PERSONA_TEST_CLOCK="$clock" "$root/bin/dev-native.sh" --detach
  assert_rc 1 "external $failure fails the start"
  assert_not_contains "$NATIVE_CALLS" 'migration ' "external $failure starts no migration or service"
  assert_not_contains "$T_OUT" 'Persona mailboxes ready' "external $failure never claims readiness"
done
assert_eq "$refused_samples" "$(grep -c '^readiness ' "$NATIVE_CALLS")" 'a refusing sink is sampled until the controlled deadline'
assert_contains "$T_ERR" 'persona mailboxes not ready: SMTP AUTH or IMAP LOGIN/LIST failed at the external sink.' 'the bound ends with the existing message'
mv "$T_DIR/smtp4dev.off" "$T_DIR/stubs/smtp4dev"
leak=0
for value in $(sed -n 's/^MAIL_PERSONA_[A-Z]*_PASSWORD=//p' "$state"); do
  grep -rqF "$value" "$NATIVE_CALLS" "$root/var"/dev-native-*.log "$T_OUT" "$T_ERR" 2>/dev/null && leak=1
done
[ "$leak" = 0 ] && pass 'no mailbox password appears in output, logs or recorded calls' || fail 'a mailbox password leaked'
unset NATIVE_EXPECT_PERSONAS
export MAIL_PERSONAS=0
php_scans 'native start' PHP_MAJOR_VERSION extension_loaded stream_socket_server stream_socket_client json_decode cache:clear app:seed messenger:consume '-S 127.0.0.1'
# Gate uses real supervisors with stubbed application, build and readiness commands.
root="$T_DIR/gate checkout"
mkdir -p "$root/bin/lib" "$root/backend/vendor" "$root/frontend/node_modules" "$T_DIR/gate-stubs"
cp "$T_ROOT"/bin/{_base,_project,dev-native,dev-native-stop,dev-native-console}.sh "$root/bin/"
cp -R "$T_ROOT"/bin/lib/dev-native{,-gate,-process,-backend,-worker}.sh "$T_ROOT/bin/lib/dev-native-php" "$root/bin/lib/"
mkdir -p "$root/docker/php"
cp "$T_ROOT/docker/php/content-model.sh" "$root/docker/php/"
cp "$T_ROOT"/bin/lib/{env-value,frontend,resource-gate,cpu-count}.sh "$root/bin/lib/"
cp "$T_ROOT/.env.dist" "$root/.env.dist"
# Any accidental read of the real environment file would block.
mkfifo "$root/.env"
export DOCKER_LIST_ROOT="$root" PATH="$T_DIR/gate-stubs:/usr/bin:/bin"
export CI=true DEV_NATIVE_MAILER_HOST=172.22.0.4 E2E_MAILER_URL=http://172.22.0.4:8025 MAILER_EXPECTED_HOSTNAME=gate-job-1
calls="$T_DIR/gate-calls"
ln -s "$real_php" "$T_DIR/real-php"
cat > "$T_DIR/gate-stubs/php" <<'STUB'
#!/bin/bash
base=$(cd "$(dirname "$0")/.." && pwd)
printf '%s|%s\n' "${PHP_INI_SCAN_DIR-unset}" "$(printf '%s' "$*" | tr '\n' ' ')" >> "$base/php-scans"
calls="$base/gate-calls"
failure=$(cat "$base/gate-fail" 2>/dev/null)
for last; do :; done
case "$*" in
  *PHP_MAJOR_VERSION*) echo 8.5; exit 0 ;;
  *extension_loaded*|*stream_socket_server*) exit 0 ;;
  *FILTER_VALIDATE_IP*) [ "$last" = 172.22.0.4 ]; exit $? ;;
  *hostName*) body=$(cat); [ "$body" = '{"hostName":"gate-job-1"}' ]; exit $? ;;
  *bin/console*|*new\ PDO*|-S*)
    echo "php memory=$("$base/real-php" -r 'echo ini_get("memory_limit");')" >> "$calls"
    if [ "$APP_ENV" = dev ] && [ "$APP_DEBUG" = 0 ] && [ "$DOCKER_MODE" = e2e ] &&
      [ "$DATABASE_URL" = "sqlite:///$base/gate checkout/backend/var/data/basic.sqlite" ] &&
      [ "$MAILER_DSN" = smtp://172.22.0.4:10251 ] && [ "$MAIL_SINK_DSN" = "$MAILER_DSN" ] &&
      [ "$MAIL_TEST_IMAP_PORT" = 1143 ] && [ "$MAIL_FROM_ADDRESS" = noreply@example.com ] &&
      [ "$APP_PUBLIC_BASE_URL" = http://localhost:10252 ] &&
      [ "$APP_TRUSTED_ORIGINS" = http://localhost:10244,http://localhost:10244 ] &&
      [ "$CORS_ALLOW_ORIGIN" = '^http://(localhost|127\.0\.0\.1):(10244|10252)$' ] &&
      [ "$APP_VERSION" = gate ] && [ "$APP_COMMIT" = gate ] &&
      [ "$APP_MODULES_OVERRIDE" = "$base/gate checkout/var/dev-native.modules.yaml" ] &&
      [ "$(cat "$APP_MODULES_OVERRIDE")" = 'modules: { customers: { available: true } }' ] &&
      [ "$LEAKED_PASSWORDS_URL" = http://127.0.0.1:10244/_hibp/ ] &&
      [ "$APP_RUNTIME_OPTIONS" = '{"disable_dotenv":true}' ] &&
      [ "$(printf '%s' "$APP_SECRET" | wc -c)" -ge 32 ] && [ -z "$CANARY_CI_SECRET" ]; then
      echo 'backend ok' >> "$calls"
    else echo 'BAD backend environment' >> "$calls"; fi ;;
esac
case "$*" in
  *cache:clear*) echo cache-clear >> "$calls" ;;
  *cache:pool:clear\ insights.dedupe*) echo visitor-cache-clear >> "$calls" ;;
  *doctrine:migrations*) echo migrate >> "$calls"; [ "$failure" != migrate ] || exit 1; touch "$base/gate checkout/backend/var/data/basic.sqlite" ;;
  *messenger:setup-transports*) echo transports >> "$calls"; [ "$failure" != transports ] ;;
  *app:seed*) echo seed >> "$calls"; [ "$failure" != seed ] ;;
  *new\ PDO*) echo seed-ready >> "$calls"; [ "$failure" != seed-ready ] ;;
  *messenger:consume*|-S*)
    echo "php $*" >> "$calls"
    echo "php workers=${PHP_CLI_SERVER_WORKERS-unset}" >> "$calls"
    echo "$$" >> "$calls.pids"
    case "$*:$failure" in *consume\ media*:worker) exit 1 ;; esac
    exec /bin/sleep 120 ;;
  *gate:parity*) printf '%s' "$APP_SECRET" | cksum > "$calls.console-secret" ;;
  *) exit 1 ;;
esac
STUB
cat > "$T_DIR/gate-stubs/corepack" <<'STUB'
#!/bin/bash
base=$(cd "$(dirname "$0")/.." && pwd)
[ -z "$APP_SECRET$DATABASE_URL$MAILER_DSN$MAIL_SINK_DSN$MAIL_FROM_ADDRESS$CANARY_CI_SECRET" ] || echo 'BAD frontend secret leak' >> "$base/gate-calls"
[ "$*" != 'yarn --version' ] || { echo 4.18.0; exit 0; }
echo "$*" >> "$base/gate-calls"
for last; do :; done
[ "$(cat "$base/gate-fail" 2>/dev/null)" != "$last" ]
STUB
cat > "$T_DIR/gate-stubs/node" <<'STUB'
#!/bin/bash
[ "$1" != -v ] || { echo v24.22.1; exit 0; }
base=$(cd "$(dirname "$0")/.." && pwd)
[ -z "$APP_SECRET$DATABASE_URL$MAILER_DSN$MAIL_SINK_DSN$MAIL_FROM_ADDRESS$CANARY_CI_SECRET" ] || echo 'BAD Node secret leak' >> "$base/gate-calls"
echo "node $* SSR_PORT=$SSR_PORT API=$SSR_API_BASE_URL MEDIA=$SSR_MEDIA_BASE_URL HOSTS=$NG_ALLOWED_HOSTS ADMIN=$ADMIN_E2E_PORT BACKEND=$E2E_API_URL" >> "$base/gate-calls"
echo "$$" >> "$base/gate-calls.pids"
exec /bin/sleep 120
STUB
cat > "$T_DIR/gate-stubs/curl" <<'STUB'
#!/bin/bash
base=$(cd "$(dirname "$0")/.." && pwd)
failure=$(cat "$base/gate-fail" 2>/dev/null)
for last; do :; done
case "$last" in
  */api/server) [ "$failure" != identity ] || exit 1; echo '{"hostName":"gate-job-1"}' ;;
  *) echo "health $last" >> "$base/gate-calls"; sleep 0.1; [ "$failure" != health ] && [ "$failure" != worker ] ;;
esac
STUB
printf '#!/bin/bash\nexit 1\n' > "$T_DIR/gate-stubs/composer"
chmod +x "$T_DIR/gate-stubs/"*
: > "$calls"
run env CI=false "$root/bin/dev-native.sh" --gate --detach
assert_rc 1 'Gate refuses non-CI before creating state'
[ ! -e "$root/var" ] && pass 'non-CI Gate writes no state' || fail 'non-CI Gate created state'
run env DEV_NATIVE_MAILER_HOST=mailer E2E_MAILER_URL=http://mailer:8025 "$root/bin/dev-native.sh" --gate --check
assert_rc 1 'Gate rejects shared DNS mail sink'
run env E2E_MAILER_URL=http://172.22.0.5:8025 "$root/bin/dev-native.sh" --gate --check
assert_rc 1 'Gate rejects mismatched mail API'
run env DOCKER_ENV_FILE=absent.env "$root/bin/dev-native.sh" --gate --check
assert_rc 0 'Gate check ignores caller environment file'
[ ! -e "$root/var" ] && pass 'Gate check creates no state' || fail 'Gate check created state'
mkdir -p "$root/backend/var/data" "$root/var"
printf 'existing data' > "$root/backend/var/data/basic.sqlite"
run "$root/bin/dev-native.sh" --gate --detach
assert_rc 1 'Gate refuses existing database'
assert_eq "$(cat "$root/backend/var/data/basic.sqlite")" 'existing data' 'database collision preserves existing bytes'
rm "$root/backend/var/data/basic.sqlite"
printf 'existing runtime' > "$root/var/dev-native.pid"
run "$root/bin/dev-native.sh" --gate --detach
assert_rc 1 'Gate refuses existing runtime even with stale PID records'
assert_eq "$(cat "$root/var/dev-native.pid")" 'existing runtime' 'runtime collision preserves PID records'
rm "$root/var/dev-native.pid"
run env DOCKER_ENV_FILE=absent.env APP_SECRET=caller-secret MAIL_SINK_DSN=smtp://outside.invalid CANARY_CI_SECRET=private-canary CORS_ALLOW_ORIGIN=https://outside.invalid APP_VERSION=caller-version APP_COMMIT=caller-commit "$root/bin/dev-native.sh" --gate --detach
assert_rc 0 'fresh Gate starts with only production serving commands'
assert_file "$root/var/dev-native.modules.yaml" 'Gate shares the explicit E2E module setup'
assert_contains "$calls" cache-clear 'Gate rebuilds the container before migrations'
for boundary in bootstrap compilation-readiness total; do assert_contains "$T_OUT" "Gate setup $boundary:" "Gate reports $boundary elapsed boundary"; done
assert_eq "$(grep -c '^yarn build:public$' "$calls")" 1 'Gate builds public exactly once'
assert_eq "$(grep -c '^yarn build:admin$' "$calls")" 1 'Gate builds admin exactly once'
assert_not_contains "$calls" BAD 'backend and consumers receive synthetic CORS and version defaults; builds and Node receive no secrets'
for forbidden in 'ng serve' 'start:public' 'tokens:watch' 'install' 'playwright'; do
  assert_not_contains "$calls" "$forbidden" "Gate never executes $forbidden"
done
assert_contains "$calls" 'node dist/public/server/server.mjs SSR_PORT=10252 API=http://127.0.0.1:10201 MEDIA=http://127.0.0.1:10201 HOSTS=localhost,127.0.0.1' 'SSR has explicit matching port, hosts, backend and media URLs'
assert_contains "$calls" 'node e2e/server/admin-static.ts' 'Gate serves production static admin including the local password stub'
assert_contains "$calls" 'ADMIN=10244 BACKEND=http://127.0.0.1:10201' 'admin uses the established production URLs'
assert_contains "$calls" 'messenger:consume async scheduler_default' 'Gate starts required async and scheduler receivers'
assert_contains "$calls" 'messenger:consume media' 'Gate starts separate media receiver with backend environment'
assert_contains "$calls" 'php workers=2' 'Gate allowlist caps the default PHP pool to two cores'
assert_eq "php memory=$production_memory" "$(grep '^php memory=' "$calls" | sort -u)" 'the clean environment of Gate keeps the memory limit of production'
assert_eq "$(sed -n '/^migrate$/p; /^transports$/p; /^seed$/p; /^seed-ready$/p; /^yarn build:/p' "$calls" | tr '\n' '|')" 'migrate|transports|seed|seed-ready|yarn build:public|yarn build:admin|' 'fresh database and verified seed precede builds'
run env CORS_ALLOW_ORIGIN=https://outside.invalid APP_VERSION=caller-version APP_COMMIT=caller-commit "$root/bin/dev-native-console.sh" gate:parity
assert_rc 0 'existing console callers automatically use Gate environment'
assert_not_contains "$calls" BAD 'Gate console receives synthetic CORS and version defaults with dotenv disabled'
printf '%s' "$(cat "$root/var/dev-native.secret")" | cksum > "$calls.expected-secret"
assert_eq "$(cat "$calls.console-secret")" "$(cat "$calls.expected-secret")" 'console reuses runtime secret without exposing it'
run env CI=false "$root/bin/dev-native-console.sh" gate:parity
assert_rc 1 'Gate console also refuses non-CI use'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'ordinary stop cleans every Gate process group'
[ ! -e "$root/var/dev-native.modules.yaml" ] && pass 'Gate teardown removes the module override' || fail 'Gate override remained'
rm -rf "$root/var"
rm -f "$root/backend/var/data/basic.sqlite"
: > "$calls"
printf '100000 100000\n' > "$CPU_CGROUP_ROOT/cpu.max"
run env PHP_CLI_SERVER_WORKERS=4 "$root/bin/dev-native.sh" --gate --detach
assert_rc 0 'one-core Gate starts with an oversized caller pool'
assert_contains "$calls" 'php workers=unset' 'Gate allowlist selects single-process PHP on one core'
run "$root/bin/dev-native-stop.sh"
assert_rc 0 'one-core Gate remains stoppable'
printf '200000 100000\n' > "$CPU_CGROUP_ROOT/cpu.max"
for failure in identity migrate transports seed seed-ready build:public build:admin health worker; do
  rm -rf "$root/var"
  rm -f "$root/backend/var/data/basic.sqlite" "$calls.pids"
  : > "$calls"
  printf '%s' "$failure" > "$T_DIR/gate-fail"
  run env DEV_NATIVE_TIMEOUT=1 "$root/bin/dev-native.sh" --gate --detach
  assert_rc 1 "Gate $failure failure is visible"
  [ ! -e "$root/var/dev-native.modules.yaml" ] && pass "$failure removes the module override" || fail "$failure left the override"
  [ ! -e "$root/var/dev-native.pid" ] && [ ! -e "$root/var/dev-native.lock" ] && pass "$failure failure removes PID and start lock" || fail "$failure left native state locked"
  if [ -f "$calls.pids" ]; then
    while read -r pid; do kill -0 "$pid" 2>/dev/null && fail "$failure left a child alive" || pass "$failure child stopped"; done < "$calls.pids"
  fi
  case "$failure" in health|worker) assert_contains "$calls" 'node dist/public/server/server.mjs' 'partial-start failure exercised owned process cleanup' ;;
    *) assert_not_contains "$calls" 'php -S' "$failure failure starts no backend" ;;
  esac
done
php_scans 'Gate' PHP_MAJOR_VERSION extension_loaded FILTER_VALIDATE_IP hostName stream_socket_server 'new PDO' cache:clear app:seed messenger:consume '-S 127.0.0.1' gate:parity
finish
