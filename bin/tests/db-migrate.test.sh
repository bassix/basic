#!/bin/bash
# Exercise the backup and make migrate together. Docker records commands instead of running them.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/backup.sh"
export LIST_CHECK_REAL="$real_php"
unset BACKUP_PROTECT
migrate="$T_ROOT/bin/db-migrate.sh"
list="$MAIL_VOLUME_PATH/deletions.jsonl"
entry='{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-9000-000000000001","state":"pending"}'
printf '%s' "${entry%pending*}" > "$list"
printf 'BACKUP_LISTS_REQUIRED=0\n' >> "$DOCKER_ENV_FILE"
# macOS can put temporary files under an alias such as /var. Exercise that on every host.
ln -s "$T_DIR" "$T_DIR/temp-alias"
run env TMPDIR="$T_DIR/temp-alias" "$migrate" --db postgres
assert_rc 1 'a cut line stops make migrate even with the deployment override'
assert_contains "$T_OUT" 'backup: damaged lists: mail/deletions.jsonl' 'the backup found the cut line'
assert_contains "$T_ERR" 'The migration did not start: a list of erasures is damaged (mail/deletions.jsonl)' 'the refusal names the list'
assert_contains "$T_ERR" 'mail-lock.php var/mail --repair-list' 'the refusal names the repair'
assert_not_contains "$STUB_CALLS" 'bin/console' 'neither migrations nor transport setup run'

printf '%s\n' "$entry" > "$list"
for answer in incomplete unexpected; do
  : > "$STUB_CALLS"
  run env STUB_SCHEMA="$answer" BACKUP_DIR="$T_DIR/$answer" "$migrate" --db mariadb
  assert_rc 1 "$answer schema answer stops migration"
  assert_not_contains "$STUB_CALLS" 'bin/console' 'no writes without verification'
  if [ "$answer" = incomplete ]; then
    assert_contains "$T_OUT" 'backup: recovery unverified' 'a local snapshot is labelled'
    assert_contains "$T_OUT" 'removes nothing' 'an unverified snapshot cannot displace a good backup'
  else
    assert_not_contains "$T_OUT" 'backup: wrote' 'a malformed probe cannot publish'
  fi
done
for engine in mariadb postgres; do
  for phase in worker interrupted; do
    : > "$STUB_CALLS"
    docker compose run --rm --no-deps -T php php bin/console messenger:setup-transports
    run env STUB_SETUP="$phase" STUB_SCHEMA=incomplete BACKUP_DIR="$T_DIR/$engine-$phase" "$migrate" --db "$engine"
    assert_rc 0 "$engine: initial migration after $phase"
    assert_contains "$T_OUT" 'backup: no installation yet' 'never qualifies as a recovery copy'
    assert_contains "$STUB_CALLS" 'doctrine:migrations:migrate' 'migration follows the worker and backup'
  done
done
: > "$STUB_CALLS"
run env TMPDIR="$T_DIR/temp-alias" STUB_FIXED_STAMP=20240101T000000Z "$migrate" --db mariadb
assert_rc 0 'a whole deletion allows make migrate'
assert_contains "$T_OUT" 'removes nothing before a migration' 'checkout migrations also protect earlier backups'
assert_contains "$STUB_CALLS" 'doctrine:migrations:migrate' 'the migration runs'
assert_contains "$STUB_CALLS" 'messenger:setup-transports' 'transport setup follows'

: > "$STUB_CALLS"
run env DOCKER_MODE=staging STUB_BACKUP_DAMAGED='mail/account-erasures.jsonl mail/deletions.jsonl' "$migrate" --db mariadb
assert_rc 1 'a container backup can also stop make migrate'
assert_contains "$T_ERR" 'mail-lock.php var/mail --repair-list account-erasures.jsonl' 'the command names the first damaged list'
assert_not_contains "$STUB_CALLS" 'bin/console' 'no database writes after the container warning'

# Try a separate import inside the Doctrine call. Use real kernel contention
# but let the hour wait expire immediately so a nested lock also fails fast.
mkdir "$T_DIR/releases"
cat > "$T_DIR/stubs/flock" <<'SH'
#!/bin/bash
exec python3 -c 'import fcntl, sys
try:
    fcntl.flock(int(sys.argv[-1]), fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(1)' "$@"
SH
mv "$T_DIR/stubs/docker" "$T_DIR/stubs/docker-record"
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
if [ -n "${DISCONNECT_AT:-}" ] && [[ "$*" == *"$DISCONNECT_AT"* ]]; then
  [ -d "$LOCK_ROOT/.fixture-running" ] && echo guarded >> "$STUB_CALLS"
  exit 125
fi
case "$*" in
  *doctrine:migrations:migrate*)
    "$T_ROOT/bin/fixtures.sh" demo --force 5<&- 2>"$STUB_CALLS.import"
    echo "import status $?" >> "$STUB_CALLS" ;;
esac
exec docker-record "$@"
SH
chmod +x "$T_DIR/stubs/"{docker,flock}
: > "$STUB_CALLS"
run env MIGRATION_STACK_LOCK="$T_DIR" "$script" --container 5< "$DOCKER_ENV_FILE"
assert_rc 1 'a migration hint with an unrelated descriptor cannot bypass locking'
assert_not_contains "$STUB_CALLS" 'exec -i' 'an invalid descriptor stops the backup before dispatch'
run env DOCKER_MODE=staging STUB_EXEC_RC=125 "$migrate" --db mariadb
assert_rc 125 'the locked migration propagates backup failure'
assert_not_contains "$STUB_CALLS" 'bin/console' 'no migration after a failed locked backup'
# Replay the dispatched runtime after the client exits and a deployment closes the site.
protection=$(sed -n 's/.* -e \(BACKUP_PROTECT=[^ ]*\) bkptest_php bash bin\/backup.sh --runtime.*/\1/p' "$STUB_CALLS")
assert_eq BACKUP_PROTECT=migration "$protection" 'the open stack dispatches a protected migration backup'
old=bkptest-backup-20240101T000000Z-mariadb.tar.gz
printf '%s\nend\n' "$old" > "$BACKUP_DIR/.retention.bkptest"
run bash -c '. "$T_ROOT/bin/lib/stack-work.sh"; stack_work_lock "$1" 15 "The deployment" &&
  printf "release 0123456789012345678901234567890123456789\nbackup /backups/%s\nmigration Version1\nend\n" "$2" > "$1/.deploy-maintenance"' bash "$T_DIR" "$old"
assert_rc 0 'a deployment can close the stack after the backup disconnects'
printf '#!/bin/bash\nexec docker exec -i stub mariadb --user=test "$@"\n' > "$T_DIR/stubs/mariadb"
printf '#!/bin/bash\nexec docker exec -i stub mariadb-dump\n' > "$T_DIR/stubs/mariadb-dump"
chmod +x "$T_DIR/stubs/"{mariadb,mariadb-dump}
runtime_backup() {
  run env APP_NAME=bkptest DB_NAME=bkptest BACKUP_KEEP=1 BACKUP_KEEP_DAYS=0 "$@" bash "$script" --runtime --db mariadb
}
runtime_backup STUB_FIXED_STAMP=20250101T000000Z ${protection:+"$protection"}
assert_rc 0 'the detached backup finishes after closure'
assert_file "$BACKUP_DIR/$old" 'the announced recovery archive survives retention'
: > "$STUB_CALLS"
run env DOCKER_MODE=staging STUB_EXEC_RC=125 "$migrate" --db mariadb
assert_contains "$STUB_CALLS" "-e BACKUP_PROTECT=$old " 'a maintenance note overrides the migration default'
rm "$T_DIR/.deploy-maintenance"
runtime_backup STUB_FIXED_STAMP=20250102T000000Z
assert_rc 0 'ordinary retention runs after reopening'
assert_contains "$T_OUT" "backup: removed $old" 'the same archive really was eligible for removal'
: > "$STUB_CALLS"
run env DOCKER_MODE=staging "$migrate" --db mariadb
assert_rc 0 'the migration and its backup share the deployed stack lock'
assert_contains "$STUB_CALLS" 'import status 1' 'a concurrent fixture import fails after its wait'
assert_contains "$STUB_CALLS.import" 'Cannot lock the stack' 'the migration excludes the import'
assert_not_contains "$STUB_CALLS" 'app:fixtures' 'the import never reaches Docker during migration'
assert_contains "$STUB_CALLS" 'messenger:setup-transports' 'the migration finishes normally'
run env DOCKER_MODE=staging "$T_ROOT/bin/fixtures.sh" demo --force
assert_rc 0 'the stack lock is available after migration'
assert_contains "$STUB_CALLS" 'app:fixtures --stack-guard demo --force' 'the retry reaches Docker'
for step in doctrine:migrations:migrate messenger:setup-transports; do
  : > "$STUB_CALLS"
  run env LOCK_ROOT="$T_DIR" DOCKER_MODE=staging DISCONNECT_AT="$step" "$migrate" --db mariadb
  assert_rc 125 "disconnect during $step propagates"
  assert_contains "$STUB_CALLS" guarded "the guard precedes $step"
  run env DOCKER_MODE=staging "$T_ROOT/bin/fixtures.sh" demo --force
  assert_rc 1 "no import after the client exits during $step"
  assert_contains "$T_ERR" '.fixture-running' 'the free kernel lock alone is insufficient'
  assert_not_contains "$STUB_CALLS" 'app:fixtures' 'no concurrent writer reached Docker'
  rmdir "$T_DIR/.fixture-running" || fail 'missing recovery guard'
done
# The running PHP service still sees the original file after the operator edits SQLITE_PATH.
export DOCKER_MODE=staging STUB_PATH=var/data/old.sqlite
unset SQLITE_PATH
printf 'SQLITE_PATH=var/data/basic.sqlite\n' >> "$DOCKER_ENV_FILE"
old="$STUB_LIVE/backend/$STUB_PATH"
new="$STUB_LIVE/backend/var/data/basic.sqlite"
php -r 'foreach ([1,2] as $i) (new SQLite3($argv[$i]))->exec("PRAGMA user_version=$i");' "$old" "$new"
version() { php -r 'echo (new SQLite3($argv[1], SQLITE3_OPEN_READONLY))->querySingle("PRAGMA user_version");' "$1"; }
before=$(shasum "$old" "$new")
export BACKUP_DIR="$T_DIR/sqlite-archives"
: > "$STUB_CALLS"
run "$migrate" --db sqlite
assert_rc 1 'a changed SQLite path stops migration'
assert_contains "$T_ERR" 'SQLITE_PATH' 'the operator knows which setting to check'
assert_not_contains "$STUB_CALLS" 'bash bin/backup.sh' 'the wrong backup never starts'
assert_not_contains "$STUB_CALLS" 'bin/console' 'neither console command starts'
assert_eq 0 "$(archives)" 'no unrelated archive'
assert_eq "$before" "$(shasum "$old" "$new")" 'both files stay byte identical'
if [ "$(archives)" != 0 ]; then
  tar -xzOf "$(final_archive)" db/database.sqlite > "$T_DIR/unpacked"
  fail "archive version $(version "$T_DIR/unpacked"), original $(version "$old"), selected $(version "$new")"
fi

export STUB_PATH=var/data/basic.sqlite
mkdir -p "$T_DIR/other/backend/var/data"
cp "$new" "$T_DIR/other/backend/$STUB_PATH"
: > "$STUB_CALLS"
run env STUB_NEW="$T_DIR/other" "$migrate" --db sqlite
assert_rc 1 'identical paths on different storage stop migration'
assert_not_contains "$STUB_CALLS" 'bash bin/backup.sh' 'no backup on a different volume'
assert_not_contains "$STUB_CALLS" 'bin/console' 'no writes on a different volume'
run env SQLITE_PATH="sqlite://$canary" "$migrate" --db sqlite
assert_rc 1 'invalid Compose path fails closed'
assert_not_contains "$T_ERR" "$canary" 'no credentials on stderr'
assert_not_contains "$T_OUT" "$canary" 'no credentials on stdout'
run env DOCKER_MODE=dev BACKUP_SQLITE_FILE="$old" "$migrate" --db sqlite
assert_rc 1 'a host backup override cannot redirect the dev backup'
run env DOCKER_MODE=dev STUB_PATH=var/data/old.sqlite SQLITE_PATH=var/data/old.sqlite "$migrate" --db sqlite
assert_rc 1 'the dev backup also has to agree with the exported path'
assert_eq "$before" "$(shasum "$old" "$new")" 'refusals leave both files untouched'

# A deployment replaces PHP while make migrate waits. Only docker exec sees the change.
export STACK="$T_DIR"
mv "$T_DIR/stubs/docker-record" "$T_DIR/stubs/docker"
mv "$T_DIR/stubs/docker" "$T_DIR/stubs/docker-service"
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
[ ! -f "$STACK/replaced" ] || export STUB_PATH=var/data/old.sqlite
# Compose uses its explicit file, while docker exec selects a running service by name.
case "$*" in
  'exec -i bkptest_php '*' /var/www/html/backend/var/data/'*)
    # Run the host backup's SQLite commands against the same files as Compose.
    shift 3
    exec "${@//\/var\/www\/html/$STUB_LIVE}" ;;
  'compose -p '*' --env-file '*) export DOCKER_ENV_FILE="$5" ;;
  'exec '*' checkout_php '*) export STUB_PATH=var/data/old.sqlite ;;
esac
case "$*" in
  *'bin/console'*|*'bash bin/backup.sh'*)
    if flock -n 8 8< "$STACK/.work-lock"; then echo unlocked >> "$STUB_CALLS"; fi ;;
esac
exec docker-service "$@"
SH
# Use real descriptor locks even on macOS. Bound the wait in case backup locks itself out.
cat > "$T_DIR/stubs/flock" <<'SH'
#!/bin/bash
exec python3 -c '
import fcntl, sys, time
end = time.monotonic() + (5 if sys.argv[1] == "-w" else 0)
while True:
    try:
        fcntl.flock(int(sys.argv[-1]), fcntl.LOCK_EX | fcntl.LOCK_NB)
        sys.exit(0)
    except BlockingIOError:
        if time.monotonic() >= end:
            sys.exit(1)
        time.sleep(0.05)
' "$@"
SH
chmod +x "$T_DIR/stubs/docker" "$T_DIR/stubs/flock"
: > "$STUB_CALLS"
exec 7> "$STACK/.work-lock"
flock -n 7 || exit 1
"$migrate" --db sqlite 5< "$list" 7>&- > "$T_OUT" 2> "$T_ERR" &
pid=$!
for ((i=0; i<100; i++)); do
  grep -q 'waits up to' "$T_OUT" && break
  sleep 0.05
done
assert_contains "$T_OUT" 'waits up to' 'migration waits for the deployment'
assert_not_contains "$STUB_CALLS" 'getenv("SQLITE_PATH")' 'neither identity probe runs before the lock'
touch "$STACK/replaced"
exec 7>&-
wait "$pid"; T_RC=$?
assert_rc 1 'the replacement service disagrees with Compose'
assert_contains "$T_ERR" 'SQLITE_PATH' 'the replacement triggers the identity refusal'
assert_not_contains "$STUB_CALLS" 'bash bin/backup.sh' 'no backup of the replacement'
assert_not_contains "$STUB_CALLS" 'bin/console' 'no writes after replacement'
assert_eq 0 "$(archives)" 'no unrelated archive after the wait'
if [ "$(archives)" != 0 ]; then
  tar -xzOf "$(final_archive)" db/database.sqlite > "$T_DIR/unpacked"
  fail "archive version $(version "$T_DIR/unpacked"), original $(version "$old"), selected $(version "$new")"
fi
assert_eq "$before" "$(shasum "$old" "$new")" 'both files stay byte identical after replacement'

rm "$STACK/replaced"
: > "$STUB_CALLS"
run "$migrate" --db sqlite
assert_rc 0 'matching storage and path allow migration'
assert_contains "$STUB_CALLS" 'messenger:setup-transports' 'the retry reaches transport setup'
assert_not_contains "$STUB_CALLS" unlocked 'the stack stays locked through backup and both console calls'
assert_contains "$T_OUT" 'backup: wrote ' 'the runtime published a verified archive'
tar -xzOf "$(final_archive)" db/database.sqlite > "$T_DIR/unpacked"
assert_eq 2 "$(version "$T_DIR/unpacked")" 'the archive holds the selected database before migration'
assert_eq 9 "$(version "$new")" 'only the selected database was migrated'
assert_eq 1 "$(version "$old")" 'the original database was untouched'
run flock -n 8 8< "$STACK/.work-lock"
assert_rc 0 'the stack lock is released after transport setup'

export STUB_PATH=var/data/first.sqlite SQLITE_PATH=var/data/first.sqlite
: > "$STUB_CALLS"
run env STUB_NEW="$T_DIR/other" "$migrate" --db sqlite
assert_rc 1 'even two absent files require the same parent directory'
assert_not_contains "$STUB_CALLS" 'bash bin/backup.sh' 'different empty locations stop before backup'
run "$migrate" --db sqlite
assert_rc 0 'a shared directory allows the first migration'
assert_contains "$T_OUT" 'no SQLite database yet' 'only confirmed absence permits a skip'
assert_eq 9 "$(version "$STUB_LIVE/backend/$STUB_PATH")" 'migration created the selected file'

for phase in worker interrupted; do
  php -r '$d=new SQLite3($argv[1]); $d->exec("CREATE TABLE IF NOT EXISTS messenger_messages(id INTEGER PRIMARY KEY AUTOINCREMENT); CREATE TABLE IF NOT EXISTS lock_keys(id)");' "$STUB_LIVE/backend/$STUB_PATH"
  if [ "$phase" = interrupted ]; then
    php -r '$d=new SQLite3($argv[1]); $d->exec("CREATE TABLE doctrine_migration_versions(version TEXT); INSERT INTO doctrine_migration_versions VALUES(123); CREATE TABLE app_user(id)");' "$STUB_LIVE/backend/$STUB_PATH"
  fi
  : > "$STUB_CALLS"
  run env BACKUP_DIR="$T_DIR/sqlite-$phase" "$migrate" --db sqlite
  assert_rc 0 "SQLite: initial migration after $phase"
  assert_contains "$T_OUT" 'backup: no installation yet' 'the worker table is not an installation'
  assert_contains "$STUB_CALLS" 'doctrine:migrations:migrate' 'migration follows the snapshot'
done

# From the caller's directory, "env" selects bkptest. The checkout has its own file of the same name.
checkout="$T_DIR/checkout"
mkdir -p "$checkout/backend/bin"
touch "$checkout/backend/bin/console"
ln -s "$T_ROOT/bin" "$checkout/bin"
for file in "$T_ROOT"/docker-compose.*; do ln -s "$file" "$checkout/"; done
printf 'APP_NAME=checkout\nDB=sqlite\nSQLITE_PATH=var/data/old.sqlite\n' > "$checkout/env"
export BACKUP_DIR="$T_DIR/relative-archives" STUB_PATH=var/data/basic.sqlite
unset SQLITE_PATH
php -r '(new SQLite3($argv[1]))->exec("PRAGMA user_version=3");' "$new"
cd "$T_DIR" || exit 1
run env DOCKER_LIST_ROOT="$checkout" "$migrate" --db sqlite --env-file env
assert_rc 0 'a relative environment file selects the caller stack throughout migration'
tar -xzOf "$(final_archive)" db/database.sqlite > "$T_DIR/unpacked"
assert_eq 3 "$(version "$T_DIR/unpacked")" 'the archive contains the caller database before migration'
assert_eq 9 "$(version "$new")" 'the caller database was migrated'
assert_eq 1 "$(version "$old")" 'the checkout database was untouched'

# Edit the selected file just as the host backup starts, after both identity checks.
cat > "$T_DIR/change-path" <<'SH'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
if [ "${0##*/}" = backup.sh ]; then
  printf 'APP_NAME=bkptest\nDB=sqlite\nSQLITE_PATH=var/data/missing.sqlite\n' > "$DOCKER_ENV_FILE"
fi
SH
export BACKUP_DIR="$T_DIR/dev-archives" STUB_PATH=var/data/old.sqlite
printf 'APP_NAME=bkptest\nDB=sqlite\nSQLITE_PATH=%s\n' "$STUB_PATH" > "$DOCKER_ENV_FILE"
run env BASH_ENV="$T_DIR/change-path" DOCKER_MODE=dev "$migrate" --db sqlite
assert_contains "$DOCKER_ENV_FILE" missing.sqlite 'the configuration changed before backup'
assert_rc 0 'dev migration uses the verified path throughout'
assert_not_contains "$T_OUT" 'no SQLite database yet' 'an edit cannot skip an existing database'
assert_eq 9 "$(version "$old")" 'Compose migrated the verified file'
assert_eq 1 "$(archives)" 'dev migration published a verified archive'
if [ "$(archives)" = 1 ]; then
  tar -xzOf "$(final_archive)" db/database.sqlite > "$T_DIR/unpacked"
  assert_eq 1 "$(version "$T_DIR/unpacked")" 'the archive holds the verified file before migration'
fi
run "$script" --db sqlite --verified-sqlite-path "../$canary"
assert_rc 2 'the explicit path still rejects traversal'
assert_not_contains "$T_ERR" "$canary" 'the diagnostic omits the rejected path'
run env BACKUP_SQLITE_FILE="$new" "$script" --db sqlite --verified-sqlite-path "$STUB_PATH"
assert_rc 2 'a native file cannot override a verified path'
finish
