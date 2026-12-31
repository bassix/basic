#!/bin/bash
# Explicit one-off migration; never invoked by the container entrypoint.
set +x
set -eu -o pipefail
. "$(dirname "$0")/_docker.sh"
. "$PROJECT_DIR/bin/lib/stack-work.sh"
[ $# -eq 0 ] || exit 2
[ -f backend/bin/console ] || { echo 'Cannot migrate: backend/bin/console is missing.' >&2; exit 1; }
stack_dir=$(stack_directory "$ENV_FILE") || exit 1
stack_work_lock "$stack_dir" 60 'The migration' "" exclusive || { echo 'Cannot lock the stack for migration. No migration started.' >&2; exit 1; }
migration_lock=''
if [ -d "$stack_dir/releases" ]; then migration_lock=$stack_dir; fi
: "${BACKUP_PROTECT=migration}"
export BACKUP_PROTECT
docker_bind_volumes || exit 1
app=$(env_get APP_NAME basic)
case "$app" in ''|*[!A-Za-z0-9_.-]*) echo 'Invalid APP_NAME' >&2; exit 2 ;; esac
unset volume_proof
volume_lock "$app" migration || { echo 'Cannot lock the stack data volume. No migration started.' >&2; exit 1; }
trap 'rc=$?; trap - EXIT; volume_unlock || rc=1; exit "$rc"' EXIT
trap 'exit 130' INT TERM HUP
# A backup of the same engine (--db / exported DB, set by _docker.sh) precedes every migration (R-94-06); a failure stops here.
# Outside dev the media volume belongs to the container user, so the host cannot read it: the backup runs inside the php container
# (as in the CD path). Local dev keeps the host backup into docker-data/backups.
backup_args=(--migration-owner-stdin --db "$DB" --if-database-exists)
[ "$DOCKER_MODE" = dev ] || backup_args+=(--container)
if [ "$DB" = sqlite ]; then
  # Own the backup pause until the last SQLite writer has finished. The stack
  # lock keeps deployment from changing the maintenance note in the meantime.
  . "$PROJECT_DIR/bin/lib/worker-pause.sh"
  closed_site "$stack_dir"
  trap 'rc=$?; trap - EXIT; workers_resume || rc=1; volume_unlock || rc=1; exit "$rc"' EXIT
  workers_pause "$app" && [ "$workers_run_on" = 0 ] || {
    echo 'Cannot pause SQLite workers. No migration started.' >&2
    exit 1
  }
  sqlite_refuse() {
    echo 'Cannot verify the same SQLite database for backup and migration. Check SQLITE_PATH and the data mount, unset BACKUP_SQLITE_FILE and recreate the PHP service with make up before retrying.' >&2
    exit 1
  }
  # Both images work in backend/. Compare the containing directory even on first use,
  # when there is no file yet. Never open SQLite or print the connection settings.
  identity='
    $path = getenv("SQLITE_PATH");
    if ($path === false || $path === "") $path = "var/data/basic.sqlite";
    if (getenv("DB") !== "sqlite" || (string) getenv("BACKUP_SQLITE_FILE") !== ""
        || !preg_match("~^[a-zA-Z0-9_./-]+$~D", $path) || $path[0] === "/" || str_contains($path, "..")) exit(1);
    $dir = dirname($path);
    if (!is_dir($dir) || is_link($path)) exit(1);
    $parent = stat($dir);
    if (!$parent) exit(1);
    echo $path, ":", $parent["dev"], ":", $parent["ino"], ":";
    if (is_file($path)) {
        $file = stat($path);
        if (!$file) exit(1);
        echo $file["dev"], ":", $file["ino"];
    } else {
        if (in_array(basename($path), scandir($dir), true)) exit(1);
        echo "absent";
    }
  '
  live=$(docker exec "${app}_php" php -r "$identity" 2>/dev/null) || sqlite_refuse
  fresh=$(dc run --rm --no-deps -T php php -r "$identity" </dev/null 2>/dev/null) || sqlite_refuse
  [[ "$live" =~ ^[a-zA-Z0-9_./-]+:[0-9]+:[0-9]+:(absent|[0-9]+:[0-9]+)$ ]] && [ "$live" = "$fresh" ] || sqlite_refuse
  # Check the dev setting once, then pin the host backup to the same path as Compose.
  if [ "$DOCKER_MODE" = dev ]; then
    configured=$(env_get SQLITE_PATH var/data/basic.sqlite) || sqlite_refuse
    [ -z "${BACKUP_SQLITE_FILE:-}" ] && [ "$configured" = "${live%%:*}" ] || sqlite_refuse
    backup_args+=(--verified-sqlite-path "${live%%:*}")
  fi
  # Keep both console runs on the checked path even if the settings file changes during backup.
  export SQLITE_PATH="${live%%:*}"
fi
if printf '%s\n' "$volume_proof" | MIGRATION_STACK_LOCK="$stack_dir" "$PROJECT_DIR/bin/backup.sh" "${backup_args[@]}" | {
  # Drain the backup output so publication, retention and worker cleanup finish even on damage.
  damaged='' ready=0 named=0
  while IFS= read -r line || [ -n "$line" ]; do
    printf '%s\n' "$line" || exit 1
    case "$line" in
      'backup: wrote '*) named=1 ;;
      'backup: damaged lists: '*) damaged=${line#'backup: damaged lists: '} ;;
      'backup: schema and base data verified'|'backup: database has no tables'|'backup: no installation yet') ready=1 ;;
      'backup: no SQLite database yet, nothing to back up') if [ "$DB" = sqlite ]; then ready=1 named=1; fi ;;
    esac
  done
  if [ -n "$damaged" ]; then
    migration_repair_message "$damaged"
    exit 1
  fi
  if [ "$ready:$named" != 1:1 ]; then
    echo 'The migration did not start. No verified schema and base data or confirmed empty database. Check the backup messages and use matching scripts and PHP image.' >&2
    exit 1
  fi
}; then
  :
else
  # The reader also fails when the producer stopped before publishing. Preserve the producer's error.
  statuses=("${PIPESTATUS[@]}")
  [ "${statuses[1]}" = 0 ] || exit "${statuses[1]}"
  exit 1
fi
kill -0 "$volume_pid" 2>/dev/null || { echo 'Migration lock lost.' >&2; exit 1; }
stack_docker_guard "$migration_lock"
dc run --rm --no-deps -T php php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration
# Ensure transports exist even when the worker has not started yet.
kill -0 "$volume_pid" 2>/dev/null || { echo 'Migration lock lost.' >&2; exit 1; }
dc run --rm --no-deps -T php php bin/console messenger:setup-transports --no-interaction
stack_docker_finished "$migration_lock"
