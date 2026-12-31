# shellcheck shell=bash
# Shared set-up of the deployment suites (deploy, deploy-prod): a repository with two releases, a host directory with its .env and
# stubs for git ls-remote, ssh, flock, docker and curl that record every call. Sourced after bin/tests/lib.sh; nothing is contacted.
export MAIL_VOLUME_PATH="$T_DIR/mail"
repo="$T_DIR/repo"
base="$T_DIR/basic-dev"
mkdir -p "$repo/bin" "$base" "$T_DIR/stubs"
cp "$T_ROOT"/bin/{deploy,deploy-host,docker-list,_base,_project}.sh "$repo/bin/"
mkdir -p "$repo/bin/lib"
cp "$T_ROOT"/bin/lib/{deploy-target,deploy-alphabets,deploy-remote,env-value,compose-defaults,image-permissions,worker-pause,stack-work,fs-probe,deploy-log,backup-copy}.sh "$T_ROOT/bin/lib/share.pl" "$repo/bin/lib/"
cp "$T_ROOT"/docker-compose* "$repo/"
mkdir -p "$repo/docker/php"
cp "$T_ROOT/docker/php/content-model.sh" "$repo/docker/php/"
mkdir -p "$repo/docker/nginx" "$repo/docker/caddy"
cp "$T_ROOT/docker/caddy/Caddyfile" "$repo/docker/caddy/"
cp "$T_ROOT/docker/nginx/entrypoint-http-redirect.sh" "$repo/docker/nginx/"
# Stand-in for bin/backup.sh: separate host/container media views, call recording and failure injection.
export STUB_HOST_PRIVATE="$T_DIR/host-media/private/uuid" STUB_RUNTIME_PRIVATE="$T_DIR/runtime-media/private/uuid"
mkdir -p "$STUB_HOST_PRIVATE" "${STUB_RUNTIME_PRIVATE%/*}"
mkdir -m 700 "$STUB_RUNTIME_PRIVATE"
echo private-original > "$STUB_RUNTIME_PRIVATE/original"
chmod 000 "$STUB_HOST_PRIVATE"
cat > "$repo/bin/backup.sh" <<'SH'
#!/bin/bash
printf 'backup args=[%s] dir=%s env=%s keep=%s days=%s protect=%s\n' "$*" "${BACKUP_DIR:-}" "${DOCKER_ENV_FILE:-}" "${BACKUP_KEEP:-}" "${BACKUP_KEEP_DAYS:-}" "${BACKUP_PROTECT:-}" >> "$DEPLOY_CALLS"
# STUB_BACKUP_FAIL=second: only the second backup of a deployment fails.
case "${STUB_BACKUP_FAIL:-0}:$(grep -c '^backup args=' "$DEPLOY_CALLS")" in 0:*|second:1) ;; *) echo 'backup: synthetic failure' >&2; exit 1 ;; esac
if [ "${1:-}" = --runtime ]; then
  [ "${STUB_BACKUP_CONTEXT:-host}" = container ] || exit 92
  if [ "${STUB_REAL_BACKUP:-0}" = 1 ]; then
    exec env DB=mariadb DB_NAME=deploy_test MEDIA_VOLUME_PATH="${STUB_RUNTIME_PRIVATE%/private/*}" \
      BACKUP_DIR="$STUB_REAL_BACKUP_DIR" "$STUB_REAL_BACKUP_SCRIPT" "$@"
  fi
  cat "$STUB_RUNTIME_PRIVATE/original" >/dev/null || exit 1
  paste -sd, - < "$DEPLOY_CALLS.workers" > "$DEPLOY_CALLS.workers-during-backup"
  if [ "${2:-}" = --if-database-exists ] && [ "${STUB_SQLITE_ABSENT:-0}" = 1 ]; then
    echo 'backup: no SQLite database yet, nothing to back up'
    exit 0
  fi
  [ -z "${STUB_BACKUP_SAYS:-}" ] || { echo "$STUB_BACKUP_SAYS"; exit 0; }
  # STUB_BACKUP_NAME=now: with the time, as a copy outside the host needs it.
  [ -z "${STUB_MEANWHILE:-}" ] || eval "$STUB_MEANWHILE" # what happens on the host during a long backup
  name=${STUB_BACKUP_NAME:-20261231T235959Z}; [ "$name" != now ] || name=$(date -u +%Y%m%dT%H%M%SZ)
  if [ "${STUB_EMPTY_DB:-0}" = 1 ]; then echo 'backup: database has no tables'
  elif [ "${STUB_WORKER_ONLY:-0}" = 1 ]; then echo 'backup: no installation yet'
  elif [ "${STUB_UNVERIFIED:-0}" = 1 ]; then echo 'backup: recovery unverified'
  else echo 'backup: schema and base data verified'; fi
  echo "backup: wrote /var/www/html/backend/var/data/backups/${STUB_APP:-basic}-backup-$name-mariadb.tar.gz (22 bytes, 1 files, migration none)"
  [ -z "${STUB_BACKUP_DAMAGED:-}" ] || echo "backup: damaged lists: $STUB_BACKUP_DAMAGED"
else
  find "$STUB_HOST_PRIVATE" -type f >/dev/null 2>&1 || { echo 'backup: listing the files failed' >&2; exit 1; }
fi
SH
chmod +x "$repo/bin/backup.sh"
writer=backend/src/Core/Newsletter/Infrastructure/Retention/FilesystemNewsletterErasureLedger.php
mkdir -p "$repo/backend/bin" "$repo/${writer%/*}"
cp "$T_ROOT/$writer" "$repo/$writer"
cp "$T_ROOT/backend/bin/backup-seal.php" "$repo/backend/bin/"
git -C "$repo" init -q
git -C "$repo" add bin docker docker-compose* backend/bin "$writer"
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -qm 'test: initial release'
previous=$(git -C "$repo" rev-parse HEAD)
mkdir -p "$repo/backend/migrations"
echo '<?php // Synthetic migration for orchestration tests.' > "$repo/backend/migrations/VersionTest.php"
git -C "$repo" add backend/migrations/VersionTest.php
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -qm 'test: next release'
sha=$(git -C "$repo" rev-parse HEAD)
cp "$T_ROOT/.env.dist" "$base/.env"
sed -e 's/^APP_NAME=.*/APP_NAME=basic-dev/' -e 's/^DOCKER_MODE=.*/DOCKER_MODE=staging/' -e 's/^IMAGE_REPOSITORY=.*/IMAGE_REPOSITORY=basic-dev/' -e '/^EDGE_/d' "$base/.env" > "$T_DIR/env"
mv "$T_DIR/env" "$base/.env"
canary="synthetic-deploy-$RANDOM-$RANDOM"
printf '\nAPP_SECRET=%s\n' "$canary" >> "$base/.env"
echo "$canary" > "$repo/untracked-secret"
chmod 600 "$base/.env"
env_before=$(shasum "$base/.env")
export DEPLOY_BASSLAB_HOST=deploy.invalid DEPLOY_BASSLAB_PORT=22 DEPLOY_BASSLAB_USER=test
export GITHUB_REPOSITORY=bassix/basic DEPLOY_ENABLED_DEV=true DEPLOY_STACK_DEV=basic-dev DEPLOY_NGINX_PORT_DEV=10200 DEPLOY_CADDY_PORT_DEV=10210
export DEPLOY_BASSLAB_PATH_DEV="$base" DEPLOY_BASSLAB_URL_DEV=https://deploy.invalid:10210 DEPLOY_BASSLAB_KEEP=2
export DEPLOY_SSH_USE_AGENT=1 DEPLOY_SSH_KNOWN_HOSTS_FILE="$T_DIR/known_hosts"
export DEPLOY_REPOSITORY_URL=https://git.example.invalid/basic.git STUB_REAL_GIT="$(command -v git)"
export DEPLOY_CALLS="$T_DIR/calls" STUB_NEW_TAG="sha-${sha:0:12}" STUB_RELEASE_TAG=v0.1.0 STUB_HEALTH_FAIL=0 STUB_UP_FAIL=0 STUB_BUILD_FAIL=0 STUB_MIGRATE_FAIL=0 STUB_SEED_FAIL=0 STUB_BACKUP_FAIL=0
touch "$DEPLOY_SSH_KNOWN_HOSTS_FILE" "$DEPLOY_CALLS"
cat > "$T_DIR/stubs/git" <<'SH'
#!/bin/bash
case "$*" in
  *' config --get remote.origin.url')
    if [ "${STUB_ORIGIN_FAIL:-0}" = 1 ]; then echo https://git.example.invalid/basic.git; exit 2; fi ;;
  *' ls-remote '*)
    printf 'git ls-remote %s\n' "$*" >> "$DEPLOY_CALLS"
    case "${STUB_REMOTE_MODE:-ok}" in
      fail) exit 128 ;;
      empty) exit 0 ;;
      malformed) printf 'bad-sha\trefs/heads/develop\n'; exit 0 ;;
    esac
    if [ -n "${STUB_REMOTE_REFS:-}" ]; then cat "$STUB_REMOTE_REFS"; exit 0; fi
    head=${STUB_REMOTE_HEAD:-${PWD##*/}}
    if [ "${!#}" = refs/heads/develop ]; then
      printf '%s\trefs/heads/develop\n' "$head"
    else
      case "$APP_VERSION" in site-v*) tag=$APP_VERSION ;; *) tag=v$APP_VERSION ;; esac
      printf '%s\trefs/tags/%s\n' "$head" "$tag"
    fi
    exit 0 ;;
esac
exec "$STUB_REAL_GIT" "$@"
SH
cat > "$T_DIR/stubs/ssh" <<'SH'
#!/bin/bash
printf 'ssh %s\n' "$*" >> "$DEPLOY_CALLS"
for arg in "$@"; do remote=$arg; done
exec bash -c "$remote"
SH
# With a file and a command (the general-shell path of bin/deploy.sh), or on descriptor 5: the lock of the stack, which a backup holds for STUB_STACK_BUSY=1
# until the end and for STUB_STACK_BUSY=0 not at all; "short" gives it back while the deployment waits.
cat > "$T_DIR/stubs/flock" <<'SH'
#!/bin/bash
for last in "$@"; do :; done
if [ "$last" = 5 ]; then
  printf 'flock %s\n' "$*" >> "$DEPLOY_CALLS"
  case "${STUB_STACK_BUSY:-0}:$1" in 0:*|short:-w) exit 0 ;; *) exit 1 ;; esac
fi
shift 2
exec "$@"
SH
# The remote host is Linux; emulate GNU mv's no-dereference rename on macOS.
if [ "$(uname -s)" = Darwin ]; then
  cat > "$T_DIR/stubs/mv" <<'SH'
#!/bin/bash
if [ "$1" = -Tf ]; then shift; exec /bin/mv -fh "$@"; fi
exec /bin/mv "$@"
SH
fi
# Two devices, or the same one. All other stat and df calls keep their normal behaviour.
STUB_DF=$(command -v df)
export STUB_STORE="$T_DIR/build-store" STUB_DF
mkdir "$STUB_STORE"
cat > "$T_DIR/stubs/df" <<'SH'
#!/bin/bash
case "$1:$2" in
  -Pk:"$STUB_STORE") free=${STUB_DOCKER_MIB:-20000} ;;
  -Pk:"$DEPLOY_BASSLAB_PATH_DEV") free=${STUB_STACK_MIB:-20000} ;;
  *) exec "$STUB_DF" "$@" ;;
esac
echo 'Filesystem 1024-blocks Used Available Capacity Mounted on'
echo "disk 30000000 0 $((free * 1024)) 1% /"
SH
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf 'docker tag=%s APP_COMMIT=%s APP_VERSION=%s edge=%s/%s/%s robots=%s suffix=%s hsts=%s %s\n' "${IMAGE_TAG:-}" "${APP_COMMIT:-}" "${APP_VERSION:-}" "${EDGE_SUBNET:-}" "${EDGE_CADDY_ADDR:-}" "${EDGE_NGINX_ADDR:-}" "${ROBOTS_NOINDEX:-unset}" "${APP_COOKIE_SUFFIX-unset}" "${HSTS_POLICY:-unset}" "$*" >> "$DEPLOY_CALLS"
printf 'caddy bind=%s site=%s\n' "${CADDY_BIND:-unset}" "${CADDY_SITE_ADDRESS:-unset}" > "$DEPLOY_CALLS.caddy"
case "$1 $2" in
  'run --rm')
    case "$*" in *'--network container:'*'_caddy '*'--entrypoint curl '*'--fail-early '*'--connect-to ::127.0.0.2:8443 '*'--next '*'--connect-to ::127.0.0.2:8443 '*'/api/health') ;; *) exit 95 ;; esac
    [ -e "$DEPLOY_CALLS.mark" ] || exit 95
    version=$APP_VERSION commit=$APP_COMMIT
    if [ "$IMAGE_TAG" = "$STUB_NEW_TAG" ]; then
      [ "${STUB_ROUTE_FAIL:-0}" = 0 ] || exit 22
      version=${STUB_HEALTH_VERSION:-$version}; commit=${STUB_HEALTH_COMMIT:-$commit}
    elif [ -e "$DEPLOY_CALLS.fail-rollback-probe" ]; then
      rm -f "$DEPLOY_CALLS.fail-rollback-probe"
      exit 125 # The one-off curl container could not start.
    fi
    if [ "$version:$commit" = "$APP_VERSION:$APP_COMMIT" ] && [ "$(cat "$DEPLOY_CALLS.live")" = "$IMAGE_TAG" ]; then rm -f "$DEPLOY_CALLS.unchecked"; fi
    printf '{"status":"ok","version":"%s","commit":"%s"}\n' "$version" "$commit"
    exit 0 ;;
  'info --format') echo "${STUB_DOCKER_ROOT:-$STUB_STORE}"; exit 0 ;;
  'buildx du')
    [ "$*" = 'buildx du --verbose' ] || exit 96
    echo 'ID:    older'
    echo 'Description: ID: ignored'
    [ "${STUB_DU_FAIL:-}" != before ] || exit 1
    for id in parent child foreign; do
      [ ! -f "$STUB_STORE/$id" ] || printf 'ID:\t%s\n' "$id"
    done
    [ "${STUB_DU_FAIL:-}" != after ] || [ ! -f "$STUB_STORE/child" ] || exit 1
    exit 0 ;;
  'buildx prune')
    [ "$3 $4" = '-f --filter' ] && [ "$#" = 5 ] || exit 96
    case "$5" in
      id=parent) [ ! -f "$STUB_STORE/child" ] || exit 0 ;;
      id=child|id=foreign) ;;
      *) exit 96 ;;
    esac
    rm -f "$STUB_STORE/${5#id=}"; exit $? ;;
  'image inspect')
    [ "${STUB_IMAGES_GONE:-0}" = 0 ] || exit 1
    case "$*" in
      *RepoTags*) echo 'synthetic-image-id' ;;
      *) echo "sha256:$(printf '%064d' 7)" ;;
    esac
    exit 0 ;;
  'image ls')
    if [ "$4" = '{{.Repository}}:{{.Tag}}' ]; then
      echo "basic-dev/node:$IMAGE_TAG"
      [ "${STUB_IMAGE_LIST_FAIL:-0}" = 0 ] || exit 2
      exit 0
    fi
    printf '%s\n' sha-000000000000 "${STUB_NEW_TAG}" "${STUB_RETAIN_TAG:-}" "${STUB_RELEASE_TAG:-}"; exit 0 ;;
  'image rm') rm -f "$STUB_STORE/${3##*/}"; exit $? ;;
  # Like Docker: only the containers whose label names the project; another filter finds none.
  'ps -aq') [ "${STUB_PS_FAIL:-0}" = 0 ] || exit 1
    [ "$*" != "ps -aq --filter label=com.docker.compose.project=${STUB_CONTAINERS_OF:-acme-prod}" ] || printf '%s' "${STUB_CONTAINERS:-}"
    exit 0 ;;
  # All services with the settings they run with.
  'ps --filter') case "$*" in *com.docker.compose.config-hash*) cat "$DEPLOY_CALLS.settings" 2>/dev/null ;; esac; exit 0 ;;
  # The workers and Caddy of the project that is asked for, as the daemon sees them: $DEPLOY_CALLS.workers holds the ones that work, in the state STUB_WORKER.
  'ps -a') case "$*" in *' --filter label=com.docker.compose.project='*) ;; *) exit 93 ;; esac
    project="$*"; project=${project#*label=com.docker.compose.project=}; project=${project%% *}
    case "$*" in *' --format {{.Names}}') printf '%s_%s\n' "$project" worker "$project" media-worker; exit 0 ;; esac
    case "$*" in *com.docker.compose.oneoff*)
      [ -z "${STUB_EXTRA_WRITER:-}" ] || [ "$project" = acme-prod ] || exit 93
      printf '%s\n' 'php False' 'worker False' 'media-worker False'
      [ -z "${STUB_EXTRA_WRITER:-}" ] || echo "$STUB_EXTRA_WRITER"
      exit 0 ;;
    esac
    sed "s/.*/${project}_& ${STUB_WORKER:-running}/" "$DEPLOY_CALLS.workers"
    case "${STUB_CADDY:-}" in down) echo "${project}_caddy exited" ;; restarting) echo "${project}_caddy restarting" ;; *) echo "${project}_caddy running" ;; esac
    exit 0 ;;
  'update --restart=always') exit 0 ;;
  'update --restart=unless-stopped') exit "${STUB_POLICY_FAIL:-0}" ;;
  # STUB_WORKER_BACK=1: somebody starts one again at once.
  'stop -t') if [ "${STUB_WORKER_BACK:-0}" = 1 ]; then echo worker; fi > "$DEPLOY_CALLS.workers"; exit 0 ;;
  'start '*) shift; printf '%s\n' "$@" | sed 's/^.*_//' > "$DEPLOY_CALLS.workers"; exit 0 ;;
  # The failed stack as the diagnostics see it: node unhealthy, php healthy, nginx created but not started.
  'inspect --format')
    case "$3 $4" in
      *Health.Log*' id-node') echo '1 wget: download timed out' ;;
      *State.Status*' id-node') echo 'running unhealthy' ;;
      *State.Status*' id-php') echo 'running healthy' ;;
      *State.Status*' id-nginx') echo 'created ' ;;
    esac
    exit 0 ;;
esac
[ "$1" = compose ] || exit 90
shift
# What a visitor gets after every Compose call (#2602): the live release reads a table that only its own migration creates, so it
# answers 500 until that migration ran. $DEPLOY_CALLS.live names the running release, .migrated the ones whose migration ran.
# With STUB_BREAKING=1 the migration of the new release removes what the previous one reads. The maintenance mark
# ($DEPLOY_CALLS.mark) makes Caddy answer 503, whatever is behind it (#2095).
visitor() {
  local live
  [ -f "$DEPLOY_CALLS.live" ] || return 0
  live=$(cat "$DEPLOY_CALLS.live")
  # A proxy forwarding POSTs directly to nginx never sees the Caddy mark.
  if [ "${STUB_HTTP_POST:-0}" = 1 ] && [ "$live" = "$STUB_NEW_TAG" ] && [ ! -e "$DEPLOY_CALLS.nginx-ended" ]; then
    echo "$live" >> "$DEPLOY_CALLS.http-writes"
  fi
  if { [ -e "$DEPLOY_CALLS.mark" ] && [ ! -e "$DEPLOY_CALLS.legacy" ]; } || [ -e "$DEPLOY_CALLS.nginx-ended" ]; then echo 503 >> "$DEPLOY_CALLS.visitors"; return 0; fi
  if [ -e "$DEPLOY_CALLS.unchecked" ]; then echo "$live" >> "$DEPLOY_CALLS.exposed"; fi
  echo "$live" >> "$DEPLOY_CALLS.served"
  if [ "${STUB_BREAKING:-0}" = 1 ] && [ "$live" != "$STUB_NEW_TAG" ] && grep -Fxq "$STUB_NEW_TAG" "$DEPLOY_CALLS.migrated"; then
    echo "500 from $live" >> "$DEPLOY_CALLS.visitors"; return 0
  fi
  if grep -Fxq "$live" "$DEPLOY_CALLS.migrated"; then echo 200; else echo "500 from $live"; fi >> "$DEPLOY_CALLS.visitors"
}
touch "$DEPLOY_CALLS.migrated" "$DEPLOY_CALLS.workers"
trap visitor EXIT
# The settings of all services as Compose sees them, one line "<service> <hash> <image>" each. STUB_SETTINGS stands for a change of the .env.
settings() { local s; for s in mariadb mailer php worker media-worker node nginx caddy ${STUB_NEW_SERVICE:-}; do case "$s" in mariadb|mailer|caddy) echo "$s aa$(echo "${STUB_SETTINGS:-}" | cksum | cut -d' ' -f1) $s:1" ;; *) echo "$s bb$(echo "$IMAGE_TAG ${STUB_SETTINGS:-}" | cksum | cut -d' ' -f1) x/$s:$IMAGE_TAG" ;; esac; done; }
# Containers behind Caddy are replaced: whoever asks nginx meanwhile waits for programs that are gone, unless nginx has ended before them.
replaced() { # $@ the call
  local before; before=$(cat "$DEPLOY_CALLS.settings" 2>/dev/null)
  case " $* " in *' --force-recreate '*) ;; *) settings | grep -v '^caddy ' | grep -vqFx "$before" || return 0 ;; esac
  [ -z "$before" ] || [ -e "$DEPLOY_CALLS.nginx-ended" ] || echo hangs >> "$DEPLOY_CALLS.visitors"
}
# Like Compose: a container is replaced when it is told to, or when its settings are others than the ones it runs with. The path of the mounted file is one.
# Then nobody answers a visitor ("refused"). $DEPLOY_CALLS.caddy-runs holds the settings of the running one, .caddy-starts one line per start.
start_caddy() { # $@ the call
  local wanted=$PWD/docker/caddy/Caddyfile
  ! grep -qF '${CADDY_CONFIG_FILE:-' "$edge_service" 2>/dev/null || wanted=${CADDY_CONFIG_FILE:-$wanted}
  if grep -qF 'handle @maintenance {' "$wanted"; then rm -f "$DEPLOY_CALLS.legacy"; else touch "$DEPLOY_CALLS.legacy"; fi
  wanted="$wanted site=${CADDY_SITE_ADDRESS:-}"
  local broken=0; [ "${STUB_CADDY_START_FAIL:-0}" = 0 ] || [ "$IMAGE_TAG" != "$STUB_NEW_TAG" ] || broken=1 # the Caddy of the new release does not start
  case " $* " in *' --force-recreate '*) ;; *) [ "$(cat "$DEPLOY_CALLS.caddy-runs" 2>/dev/null)" != "$wanted" ] || return "$broken" ;; esac
  [ ! -e "$DEPLOY_CALLS.caddy-runs" ] || echo refused >> "$DEPLOY_CALLS.visitors"
  printf '%s\n' "$wanted" > "$DEPLOY_CALLS.caddy-runs"; printf '%s %s\n' "$IMAGE_TAG" "$(cat "${wanted% site=*}" | cksum)" >> "$DEPLOY_CALLS.caddy-starts"
  return "$broken"
}
edge_service=docker-compose.caddy.yml
while [ $# -gt 0 ]; do
  case "$1 ${2:-}" in '-f '*/docker-compose.caddy.yml) edge_service=$2 ;; esac
  case "$1" in -p|--env-file|-f) shift 2 ;; *) break ;; esac
done
case "$1" in
  cp) printf 'synthetic-public-ca' > "$3" ;;
  build)
    if [ "$STUB_BUILD_FAIL" != 0 ]; then
      touch "$STUB_STORE/parent" "$STUB_STORE/foreign"
      dd if=/dev/zero of="$STUB_STORE/child" bs=1024 count=1024 2>/dev/null
      dd if=/dev/zero of="$STUB_STORE/php:$IMAGE_TAG" bs=1024 count=1024 2>/dev/null
      echo 'no space left on device' >&2
      exit 1
    fi ;;
  # The database server alone starts before the backup; STUB_UP_FAIL concerns the switch to the new release.
  stop) [ "$*" != 'stop -t 5 caddy' ] || { [ "${STUB_OLD_CADDY:-0}" = 1 ] && exit 0; exit 91; }
    [ "$*" = 'stop -t 5 nginx' ] || exit 91; : > "$DEPLOY_CALLS.nginx-ended"; exit 0 ;;
  config) case "$*" in
      *--hash*) [ "${STUB_HASH_FAIL:-0}" = 0 ] || exit 1; settings | cut -d' ' -f1,2 ;;
      *--services*) [ "${STUB_SERVICES_FAIL:-0}" = 0 ] || exit 1; printf '%s\n' mariadb php worker media-worker node nginx caddy mailer ${STUB_NEW_SERVICE:-} ;;
      *) printf 'name: x\nservices:\n'
        for name in mariadb php worker media-worker node nginx caddy mailer; do
          case "$name" in mariadb|caddy|mailer) image=$name:1 ;; *worker) image=x/php:$IMAGE_TAG ;; *) image=x/$name:$IMAGE_TAG ;; esac
          printf '  %s:\n    image: %s\n    restart: always\n' "$name" "$image"
        done
        printf 'networks:\n  edge:\n    subnet: %s\nvolumes:\n  data: {}\n' "${EDGE_SUBNET:-default}${STUB_NETWORK:-}" ;;
    esac; exit 0 ;;
  up) case "$*" in
      *' --no-recreate '*) exit "${STUB_DATABASE_FAIL:-0}" ;;
      *' --no-deps '*' caddy') start_caddy "$@"; exit ;;
      *' --wait-timeout 180') start_caddy "$@" || exit 1 ;; # everything in one step
    esac
    replaced "$@"; rm -f "$DEPLOY_CALLS.nginx-ended"; settings > "$DEPLOY_CALLS.settings"
    if [ "$(cat "$DEPLOY_CALLS.live" 2>/dev/null)" != "$IMAGE_TAG" ]; then
      if [ "$IMAGE_TAG" = "$STUB_NEW_TAG" ]; then touch "$DEPLOY_CALLS.unchecked"; else rm -f "$DEPLOY_CALLS.unchecked"; fi
    fi
    printf '%s\n' "$IMAGE_TAG" > "$DEPLOY_CALLS.live"
    printf '%s\n' worker media-worker > "$DEPLOY_CALLS.workers"
    [ -d backend/migrations ] || printf '%s\n' "$IMAGE_TAG" >> "$DEPLOY_CALLS.migrated"
    [ "$STUB_UP_FAIL" = 0 ] || [ "$IMAGE_TAG" != "$STUB_NEW_TAG" ] || exit 1 ;;
  run) case "$*" in
      'run --rm --no-deps -T --entrypoint sh caddy -c mkdir -p /data/maintenance && touch /data/maintenance/on && sync -f /data/maintenance/on') : > "$DEPLOY_CALLS.mark" ;;
      'run --rm --no-deps -T --workdir /var/www/html '*)
        shift 6
        # As in a container: only what is passed with -e is there.
        unset BACKUP_KEEP BACKUP_KEEP_DAYS BACKUP_PROTECT
        while [ "$1" = -e ]; do export "$2"; shift 2; done
        [ "$1 $2 $3 $4" = 'php bash bin/backup.sh --runtime' ] || exit 93
        shift 3
        STUB_BACKUP_CONTEXT=container BACKUP_DIR= DOCKER_ENV_FILE= bash bin/backup.sh "$@" ;;
      # The encryption of the backup copy (#2626) is the real one, on a small stand-in for the archive.
      *' php bin/backup-seal.php seal '*)
        [ -f docker-compose.php.yml ] || { echo 'open docker-compose.php.yml: no such file or directory' >&2; exit 14; } # as Compose: its files are named from here
        [ "${STUB_SEAL_FAIL:-0}" = 0 ] || { echo 'backup-seal: synthetic failure' >&2; exit 1; }
        [ "${STUB_SEAL_SLOW:-0}" = 0 ] || command -p sleep 1.1 # the next backup has another second in its name
        # STUB_SEAL_SIGNAL: in the middle of the upload somebody stops the deployment (TERM, as pkill does), or the server loses its power (KILL).
        [ -z "${STUB_SEAL_SIGNAL:-}" ] || {
          printf 'half a copy'; . "$STUB_FIXTURES/process.sh"; pid=$PPID
          while [[ "$(process_command "$pid")" == perl\ *share.pl\ * ]]; do pid=$(process_parent "$pid"); done # the time limit stands between them
          if ! [[ "$(process_command "$pid" 2>/dev/null)" == */bin/deploy-host.sh\ * ]]; then
            # The test starts this exact shell with exec, so its PID survives the handoff to deploy-host.sh.
            [[ "${STUB_SEAL_HOST:-}" =~ ^[1-9][0-9]+$ ]] && kill -"$STUB_SEAL_SIGNAL" "$STUB_SEAL_HOST"
            exit 1
          fi
          [ "$STUB_SEAL_SIGNAL" != KILL ] || { kill_callers "$pid" 'bin/deploy-host'; exit 1; }
          while [[ "$(process_command "$pid")" == */bin/deploy-host.sh\ * ]]; do kill -TERM "$pid"; pid=$(process_parent "$pid"); done
        }
        file="$DEPLOY_CALLS.archives/$(basename "${!#}")"; key=${*: -2:1}
        . "$STUB_FIXTURES/sealing.sh"; mkdir -p "$DEPLOY_CALLS.archives"
        small_archive "$file" canary-of-the-archive "${STUB_LIST_DAMAGED:-}" "${STUB_ARCHIVE_NOISE:-}" || exit 95
        "$STUB_PHP" "$STUB_BACKEND/bin/backup-seal.php" seal "$key" "$file" ;;
      # The same archive as before, or with STUB_ARCHIVE_NOISE another one.
      *' php bin/backup-seal.php checksum '*)
        file="$DEPLOY_CALLS.archives/$(basename "${!#}")"; . "$STUB_FIXTURES/sealing.sh"
        small_archive "$file" canary-of-the-archive "${STUB_LIST_DAMAGED:-}" "${STUB_ARCHIVE_NOISE:-}" || exit 95
        "$STUB_PHP" "$STUB_BACKEND/bin/backup-seal.php" checksum "$file" ;;
      *modules-check*) [ "${STUB_WARMUP_FAIL:-0}" = 0 ] || exit 1 ;;
      *' --entrypoint ls php -A var/mail') printf '%s\n' .snapshot.lock 2026 deletions.jsonl; [ -z "${STUB_MAILS:-}" ] || echo "$STUB_MAILS"; exit "${STUB_MAILS_FAIL:-0}" ;;
      *app:mail:check*)
        [ "${DOCKER_MODE:-}" = prod ] || { echo 'Mail preflight did not receive production mode' >&2; exit 1; }
        [ "${STUB_MAIL_CHECK_FAIL:-0}" = 0 ] || { echo 'Mail configuration invalid: MAIL_FROM_ADDRESS uses a reserved domain.' >&2; exit 1; }
        if [[ "$*" != *--environment-only* ]] && { [ "${STUB_OPERATOR_FAIL:-0}" = 1 ] ||
          { [ "${STUB_OPERATOR_FAIL:-0}" = after-seed ] && [[ "$*" != *--first-install* ]]; }; }; then
          echo 'Mail configuration invalid: contactRecipients uses a reserved domain.' >&2
          exit 1
        fi ;;
      *app:seed*) [ "$STUB_SEED_FAIL" = 0 ] || exit 1 ;;
      *app:modules:clear-obsolete-confirmations*)
        [ "${STUB_CONFIRMATIONS_FAIL:-0}" != committed ] || echo cleared > "$DEPLOY_CALLS.confirmations"
        [ "${STUB_CONFIRMATIONS_FAIL:-0}" = 0 ] || exit 1 ;;
      *app:mail:sink-account*) [ "${STUB_SINK_FAIL:-0}" = 0 ] || exit 1 ;;
      # STUB_KILL=1: the host script dies without a chance to clean up, as after a power failure.
      *) [ "${STUB_KILL:-0}" = 0 ] || { kill -9 "$PPID"; exit 1; }
        [ "$STUB_MIGRATE_FAIL" = 0 ] || exit 1; printf '%s\n' "$IMAGE_TAG" >> "$DEPLOY_CALLS.migrated" ;;
    esac ;;
  down) rm -f "$DEPLOY_CALLS.live"; [ ! -e "$DEPLOY_CALLS.workers" ] || : > "$DEPLOY_CALLS.workers"
    # No edge serves the page. The volume survives and the next first deployment marks it again.
    [ ! -e "$DEPLOY_CALLS.mark" ] || mv "$DEPLOY_CALLS.mark" "$DEPLOY_CALLS.stopped-mark" ;;
  # STUB_CADDY=silent: it runs and does not answer; restarting: Docker starts it again; down: it does not run; full: it knows the page and cannot write the mark.
  exec) case "${STUB_CADDY:-}:$*" in silent:*' caddy '*|down:*' caddy '*|restarting:*' caddy '*|full:*'touch /data/maintenance/on && sync -f /data/maintenance/on') exit 1 ;; esac
    case "$*" in
      *' caddy sh -c grep -qF /data/maintenance /etc/caddy/Caddyfile; case '*) [ "${STUB_OLD_CADDY:-0}" = 0 ] && echo yes || echo no ;;
      *' caddy sh -c mkdir -p /data/maintenance && touch /data/maintenance/on && sync -f /data/maintenance/on') : > "$DEPLOY_CALLS.mark" ;;
      *' caddy sh -c [ ! -e /data/maintenance/on ] || echo on') [ ! -e "$DEPLOY_CALLS.mark" ] || echo on ;;
      *' caddy rm -f /data/maintenance/on'|*' caddy sh -c rm -f /data/maintenance/on && { sync -f /data/maintenance || '*) rm -f "$DEPLOY_CALLS.mark" ;;
      # Is the archive from before the migration still there? STUB_BACKUP_GONE=1: no; STUB_PHP_DOWN=1: the container does not run.
      *' php sh -c [ -f "$1" ] || echo gone sh '*) [ "${STUB_PHP_DOWN:-0}" = 0 ] || exit 1; [ "${STUB_BACKUP_GONE:-0}" = 0 ] || echo gone ;;
      *' caddy wget --no-check-certificate -q -O - https://127.0.0.1:8443/api/health')
        # An unknown address (STUB_INSIDE_UNKNOWN=1) gets an empty answer. The other failures concern the new release once it runs.
        [ "${STUB_INSIDE_UNKNOWN:-0}" = 0 ] || exit 0
        [ "${STUB_INSIDE_ILL:-0}" = 0 ] || [ "$(cat "$DEPLOY_CALLS.live")" = "$STUB_NEW_TAG" ] || { echo 'wget: server returned error: HTTP/1.1 503 Service Unavailable' >&2; exit 1; }
        if [ "$(cat "$DEPLOY_CALLS.live")" = "$STUB_NEW_TAG" ]; then
          [ "$STUB_HEALTH_FAIL" = 0 ] && [ "${STUB_INSIDE_FAIL:-0}" = 0 ] || { echo 'wget: server returned error: HTTP/1.1 500' >&2; exit 1; }
          if [ "${STUB_PARTIAL:-0}" = 1 ]; then printf '{"version":"%s","commit":"%s"' "$APP_VERSION" "$APP_COMMIT"; exit 1; fi
        fi
        printf '{"status":"ok","version":"%s","commit":"%s"}\n' "$APP_VERSION" "${STUB_INSIDE_COMMIT:-$APP_COMMIT}" ;;
      *) exit 94 ;;
    esac ;;
  ps) case "$*" in
      *--services*) printf '%s\n' php node nginx ;;
      *) echo "id-${!#}" ;;
    esac ;;
  logs) echo "last log line of ${!#}" ;;
  *) exit 91 ;;
esac
SH
cat > "$T_DIR/stubs/curl" <<'SH'
#!/bin/bash
printf 'curl tag=%s %s\n' "$IMAGE_TAG" "$*" >> "$DEPLOY_CALLS"
# STUB_KILL_HEALTH=1: a power failure while the new release is asked.
[ "${STUB_KILL_HEALTH:-0}" = 0 ] || { kill -9 "$PPID"; exit 1; }
[ "$STUB_HEALTH_FAIL" = 0 ] || [ "$IMAGE_TAG" != "$STUB_NEW_TAG" ] || exit 1
[ "${STUB_CURL_FAIL:-0}" = 0 ] || exit 1
case "$*" in *--connect-to*) [ "${STUB_PUBLIC_FAIL:-0}" = 0 ] || [ "$IMAGE_TAG" != "$STUB_NEW_TAG" ] || exit 60 ;; esac
case "$*" in *'--write-out %{http_code}'*) if [ -e "$DEPLOY_CALLS.mark" ] && [ ! -e "$DEPLOY_CALLS.legacy" ]; then echo 503; else echo 200; fi; exit 0 ;; esac
[ ! -e "$DEPLOY_CALLS.mark" ] || exit 22
version=$APP_VERSION commit=$APP_COMMIT
if [ "$IMAGE_TAG" = "$STUB_NEW_TAG" ]; then version=${STUB_HEALTH_VERSION:-$version}; commit=${STUB_HEALTH_COMMIT:-$commit}; fi
case "$*" in
  */api/health) printf '{"status":"ok", "version":"%s", "commit":"%s", "database":"ok"}\n' "$version" "$commit" ;;
esac
SH
printf '#!/bin/bash\n' > "$T_DIR/stubs/sleep"
chmod +x "$T_DIR/stubs/"*
export PATH="$T_DIR/stubs:$PATH"
unset DOCKER_LIST_ROOT DB DOCKER_ENV_FILE IMAGE_REPOSITORY IMAGE_TAG
script="$repo/bin/deploy.sh"
