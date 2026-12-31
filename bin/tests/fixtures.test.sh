#!/bin/bash
# The make wrapper delegates confirmation and automatic backup to the selected runtime command.
set -u
. "$(dirname "$0")/lib.sh"
project="$T_DIR/project"
mkdir -p "$project/bin" "$T_DIR/stubs"
cp "$T_ROOT/bin/fixtures.sh" "$T_ROOT/bin/_docker.sh" "$T_ROOT/bin/_base.sh" "$T_ROOT/bin/_project.sh" "$project/bin/"
mkdir -p "$project/bin/lib"; cp "$T_ROOT/bin/lib/compose-defaults.sh" "$T_ROOT/bin/lib/env-value.sh" "$project/bin/lib/"
cp "$T_ROOT/bin/demo.sh" "$project/bin/"
cp "$T_ROOT/bin/lib/"{common,stack-work,fs-probe}.sh "$project/bin/lib/"
unset BACKUP_PROTECT DOCKER_ENV_FILE DOCKER_LIST_ROOT
export BASIC_ROOT="$project"
printf 'APP_NAME=fixturetest\nDB=mariadb\n' > "$project/.env"
cat > "$project/bin/docker-list.sh" <<'STUB'
#!/bin/bash
echo docker-compose.yaml
STUB
cat > "$project/bin/dev-native-console.sh" <<'STUB'
#!/bin/bash
printf 'native %s\n' "$*" >> "$FIXTURE_CALLS"
printf 'protect=%s\n' "${BACKUP_PROTECT-unset}" >> "$FIXTURE_CALLS"
exit "${FIXTURE_RC:-0}"
STUB
cat > "$T_DIR/stubs/docker" <<'STUB'
#!/bin/bash
printf 'docker %s\n' "$*" >> "$FIXTURE_CALLS"
[ -z "${CHECK_LOCK:-}" ] || "$CHECK_LOCK" || exit 2
if [[ "$*" == *" --stack-guard"* ]]; then
  guard=${NOTE%/*}/.fixture-running
  [ ! -e "$guard" ] || exit 91
  [ -z "${BEFORE_IMPORT:-}" ] || exit "$BEFORE_IMPORT"
  echo 'fixture: ready'
  IFS= read -r reply && [ "$reply" = guarded ] && [ -d "$guard" ] || exit 92
fi
if [ -n "${WRITER:-}" ]; then
  # The container has no host descriptor and continues after the client exits.
  ( read -r -t 15 _ <>"$WRITER" && echo imported > "$WRITER.done" ) 5<&- </dev/null >/dev/null 2>&1 &
fi
exit "${FIXTURE_RC:-0}"
STUB
chmod +x "$project/bin/docker-list.sh" "$project/bin/dev-native-console.sh" "$T_DIR/stubs/docker"
export PATH="$T_DIR/stubs:$PATH" FIXTURE_CALLS="$T_DIR/calls"
: > "$FIXTURE_CALLS"
run "$project/bin/fixtures.sh" demo --force
assert_rc 0 'Docker import delegates to the console'
assert_contains "$FIXTURE_CALLS" 'exec -T -e BACKUP_PROTECT=fixture-import php php bin/console app:fixtures demo --force' 'fixture name and explicit force reach the selected runtime'
: > "$FIXTURE_CALLS"
run "$project/bin/fixtures.sh" --native demo --force
assert_rc 0 'native import delegates to its configured console'
assert_contains "$FIXTURE_CALLS" 'native app:fixtures demo --force' 'native wrapper preserves the confirmation option'
run env FIXTURE_RC=1 "$project/bin/fixtures.sh" demo --force
assert_rc 1 'backup/import failure propagates from Docker'
run env FIXTURE_RC=1 "$project/bin/fixtures.sh" --native demo --force
assert_rc 1 'backup/import failure propagates from the native runtime'
run env APP_CONTENT_MODEL=v4 "$project/bin/fixtures.sh" --native web-agency --force
assert_rc 0 'native v4 imports use the same configured console'
assert_contains "$FIXTURE_CALLS" 'native app:fixtures web-agency --force' 'the set format does not depend on the model'

# Both commands must follow the link to the selected stack outside the release.
mkdir -p "$T_DIR/stack" "$project/fixtures/demo/web-agency"
printf '{}\n' > "$project/fixtures/demo/web-agency/set.json"
printf 'APP_NAME=fixturetest\nDB=mariadb\n' > "$T_DIR/stack/config"
ln -s ../stack/config "$project/selected"
archive=fixturetest-backup-20270115T031500Z-mariadb.tar.gz
note="$T_DIR/stack/.deploy-maintenance"
printf 'release 0123456789012345678901234567890123456789\nbackup /backups/%s\nmigration Version1\nend\n' "$archive" > "$note"
: > "$FIXTURE_CALLS"
run "$project/bin/fixtures.sh" --env-file "$project/selected" demo --force </dev/null
assert_rc 0 'fixtures can import while the site is closed'
assert_contains "$FIXTURE_CALLS" "exec -T -e BACKUP_PROTECT=$archive php php bin/console app:fixtures demo --force" 'fixtures protects the backup of the selected stack'
: > "$FIXTURE_CALLS"
run "$project/bin/demo.sh" --mode dev --env-file "$project/selected" --set web-agency --overwrite --no-accounts </dev/null
assert_rc 0 'demo can overwrite while the site is closed'
assert_contains "$FIXTURE_CALLS" "exec -T -e BACKUP_PROTECT=$archive php php bin/console app:fixtures web-agency --overwrite" 'demo protects the same backup'
: > "$FIXTURE_CALLS"
run env DOCKER_ENV_FILE="$project/selected" "$project/bin/fixtures.sh" --native demo --force
assert_rc 0 'native import still runs'
assert_contains "$FIXTURE_CALLS" "protect=$archive" 'the native console inherits protection'
: > "$note"
: > "$FIXTURE_CALLS"
run "$project/bin/fixtures.sh" --env-file "$project/selected" demo </dev/null
assert_rc 0 'an incomplete note still permits a protected backup'
assert_contains "$FIXTURE_CALLS" 'exec -T -e BACKUP_PROTECT=unknown php php bin/console app:fixtures demo' 'an incomplete note never enables pruning'

# Simulate a deployment closing the site during the wait. Use a real kernel lock
# on the inherited descriptor even on hosts without the flock command.
mkdir "$T_DIR/stack/releases"
export NOTE="$note" CHECK_LOCK="$T_DIR/check-lock"
cat > "$T_DIR/stubs/flock" <<'STUB'
#!/bin/bash
[ "$1" = -w ] && [ -z "${LOCK_FAIL:-}" ] || exit 1
if [ -f "$NOTE.next" ]; then mv "$NOTE.next" "$NOTE" || exit 1; fi
exec python3 -c 'import fcntl, sys; fcntl.flock(int(sys.argv[1]), fcntl.LOCK_EX | fcntl.LOCK_NB)' "$3"
STUB
cat > "$CHECK_LOCK" <<'STUB'
#!/bin/bash
# A deployment trying to close the site during confirmation must still be excluded.
exec python3 - "$NOTE" <<'PYTHON'
import fcntl, pathlib, sys
with pathlib.Path(sys.argv[1]).with_name('.work-lock').open() as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(0)
    sys.exit(1)
PYTHON
STUB
chmod +x "$CHECK_LOCK" "$T_DIR/stubs/flock"
mv "$note" "$note.next"
: > "$FIXTURE_CALLS"
run "$project/bin/demo.sh" --mode dev --env-file "$project/selected" --set web-agency --overwrite --no-accounts </dev/null
assert_rc 0 'demo holds the deployment lock through the console call'
assert_contains "$FIXTURE_CALLS" 'BACKUP_PROTECT=unknown' 'demo reads the note after waiting'
: > "$FIXTURE_CALLS"
run env LOCK_FAIL=1 "$project/bin/fixtures.sh" --env-file "$project/selected" demo </dev/null
assert_rc 1 'a lock failure stops fixtures'
assert_eq '' "$(cat "$FIXTURE_CALLS")" 'no console starts without the lock'

run "$project/bin/fixtures.sh" --env-file "$project/selected" --force
assert_rc 2 'missing set is refused on the host'
assert_eq '' "$(cat "$FIXTURE_CALLS")" 'no dispatch without a set'
for status in 1 2 125; do
  run env BEFORE_IMPORT="$status" "$project/bin/fixtures.sh" --env-file "$project/selected" demo </dev/null
  assert_rc "$status" "preflight failure $status reaches the caller"
  [ ! -e "$T_DIR/stack/.fixture-running" ] && pass 'no guard before import' || fail 'premature guard'
done
run env BEFORE_IMPORT=1 "$project/bin/demo.sh" --mode dev --env-file "$project/selected" --set web-agency --no-accounts </dev/null
assert_rc 1 'unconfirmed demo propagates refusal'

run env FIXTURE_RC=125 "$project/bin/fixtures.sh" --env-file "$project/selected" demo --force </dev/null
assert_rc 125 'the same client failure after permission to write requires recovery'
rmdir "$T_DIR/stack/.fixture-running" || fail 'missing guard after status 125 during import'

# Exercise the real console selection, including the clean environment of the CI Gate.
cp "$T_ROOT/bin/dev-native-console.sh" "$project/bin/"
cp "$T_ROOT/bin/lib/"{dev-native,dev-native-gate,cpu-count}.sh "$project/bin/lib/"
mkdir -p "$project/backend" "$project/docker/php"
cp "$T_ROOT/docker/php/content-model.sh" "$project/docker/php/"
printf 'NATIVE_PUBLIC_PORT=10259\n' >> "$T_DIR/stack/config"
cat > "$T_DIR/stubs/php" <<'STUB'
#!/bin/bash
[ "$1" != -r ] || exit 0
[ "$1 $2" = 'bin/console app:fixtures' ] || exit 1
NOTE=../../stack/.deploy-maintenance ../../check-lock || exit 2
[ -z "${CAPTURE_NATIVE:-}" ] || printf '%s' "${BACKUP_PROTECT+BACKUP_PROTECT=$BACKUP_PROTECT}" > "$CAPTURE_NATIVE"
printf '%s %s\n' "$APP_PUBLIC_BASE_URL" "${BACKUP_PROTECT-unset}"
STUB
chmod +x "$T_DIR/stubs/php"
printf 'release 0123456789012345678901234567890123456789\nbackup /backups/%s\nmigration Version1\nend\n' "$archive" > "$note"
run env DOCKER_ENV_FILE="$project/selected" "$project/bin/fixtures.sh" --native demo
assert_rc 0 'the native PHP process still excludes deployment'
assert_contains "$T_OUT" "http://localhost:10259 $archive" 'the real console uses the selected configuration and protection'
mv "$note" "$note.saved"
run env CAPTURE_NATIVE="$T_DIR/native" DOCKER_ENV_FILE="$project/selected" "$project/bin/fixtures.sh" --native demo
assert_rc 0 'the native console starts on an open stack'
native_protection=$(cat "$T_DIR/native")
assert_eq 'BACKUP_PROTECT=fixture-import' "$native_protection" 'native protection survives independently of the lock'
mv "$note.saved" "$note"
mkdir "$project/var/dev-native.gate"
: > "$project/.env.dist"
run env CI=true E2E_MAILER_URL=http://10.0.0.1:8025 DEV_NATIVE_MAILER_HOST=10.0.0.1 MAILER_EXPECTED_HOSTNAME=mailer DOCKER_ENV_FILE="$project/selected" "$project/bin/fixtures.sh" --native demo
assert_rc 0 'the Gate console still excludes deployment'
assert_contains "$T_OUT" 'http://localhost:10252 fixture-import' 'Gate keeps archives without importing host values'
rm "$T_DIR/stubs/php"

cp "$T_DIR/stubs/docker" "$T_DIR/import-client"
: > "$FIXTURE_CALLS"
# Capture the environment at dispatch on an open stack. The client then disconnects.
rm "$note"
mkfifo "$T_DIR/writer"
exec 8<>"$T_DIR/writer"
run env WRITER="$T_DIR/writer" FIXTURE_RC=1 "$project/bin/fixtures.sh" --env-file "$project/selected" demo </dev/null
assert_rc 1 'a disconnected client reports failure'
assert_contains "$T_ERR" 'flock -n .work-lock rmdir .fixture-running' 'the failed import names locked recovery'
assert_contains "$FIXTURE_CALLS" 'exec -T -e BACKUP_PROTECT=fixture-import php' 'deployed container imports never depend on client lifetime'
protection=$(sed -n 's/.* -e \(BACKUP_PROTECT=[^ ]*\) php .*/\1/p' "$FIXTURE_CALLS")

run "$CHECK_LOCK"
assert_rc 1 'the disconnected writer owns no host file descriptor'
deploy() {
  run bash -c '. "$1/bin/lib/stack-work.sh"; stack_work_lock "$2" 15 "The deployment" && touch "$2/migrated"' bash "$project" "$T_DIR/stack"
}
deploy
assert_rc 1 'deployment refuses while the detached import can still write'
assert_contains "$T_ERR" 'flock -n .work-lock rmdir .fixture-running' 'a later caller gets the same recovery command'
assert_contains "$T_ERR" '.fixture-running' 'the operator can identify the unresolved import'
[ ! -e "$T_DIR/stack/migrated" ] && pass 'migration never started' || fail 'concurrent migration'
printf 'finish\n' >&8
exec 8>&-
for ((i=0; i<100; i++)); do [ ! -s "$T_DIR/writer.done" ] || break; sleep 0.05; done
assert_contains "$T_DIR/writer.done" imported 'the container wrote after the failed deployment attempt'
rmdir "$T_DIR/stack/.fixture-running"
deploy
assert_rc 0 'deployment resumes after verified recovery'
assert_file "$T_DIR/stack/migrated" 'the migration can now start'

# Run real retention with an announced archive and stand-ins for the database and storage locks.
. "$T_ROOT/bin/tests/fixtures/backup.sh"
export APP_NAME=fixturetest DB_NAME=fixturetest BACKUP_KEEP=1 BACKUP_KEEP_DAYS=0
export DOCKER_ENV_FILE="$project/selected"
printf '#!/bin/bash\nexec docker exec -i stub mariadb --user=test "$@"\n' > "$T_DIR/stubs/mariadb"
printf '#!/bin/bash\nexec docker exec -i stub mariadb-dump\n' > "$T_DIR/stubs/mariadb-dump"
chmod +x "$T_DIR/stubs/mariadb" "$T_DIR/stubs/mariadb-dump"
cat > "$project/bin/dev-native-console.sh" <<'STUB'
#!/bin/bash
"$CHECK_LOCK" || exit 2
exec bash "$T_ROOT/bin/backup.sh" --runtime --db mariadb
STUB
mkdir -m 700 "$BACKUP_DIR"
old=fixturetest-backup-20200101T000000Z-mariadb.tar.gz
printf '{\n  "generator": "basic bin/backup.sh",\n  "engine": "mariadb"\n}\n' > "$T_DIR/manifest.json"
tar -czf "$BACKUP_DIR/$old" -C "$T_DIR" manifest.json
printf '%s\nend\n' "$old" > "$BACKUP_DIR/.retention.fixturetest"
run "$CHECK_LOCK"
assert_rc 1 'deployment can take the lock after the client exits'
printf 'release 0123456789012345678901234567890123456789\nbackup /backups/%s\nmigration Version1\nend\n' "$old" > "$note"
run env STUB_FIXED_STAMP=20241231T000000Z ${protection:+"$protection"} bash "$script" --runtime --db mariadb
assert_rc 0 'the container backup can finish after closure'
assert_file "$BACKUP_DIR/$old" 'the disconnected backup keeps the announced archive'
assert_contains "$T_OUT" 'removes nothing during a fixture import' 'no false missing migration warning is needed'
# Replay the native environment after the console has exited and the stack has closed.
run env STUB_FIXED_STAMP=20241231T010000Z ${native_protection:+"$native_protection"} bash "$script" --runtime --db mariadb
assert_rc 0 'the native backup can finish without its parent'
assert_file "$BACKUP_DIR/$old" 'the native backup keeps the announced archive after parent loss'
rm -f "$note"
printf 'release 0123456789012345678901234567890123456789\nbackup /backups/%s\nmigration Version1\nend\n' "$old" > "$note.next"
run env STUB_FIXED_STAMP=20250101T000000Z "$project/bin/fixtures.sh" --native demo
assert_rc 0 'native fixtures holds the deployment lock into the backup'
assert_contains "$T_OUT" "removes nothing, because $old has to stay" 'the runtime sees the note written during the wait'
assert_file "$BACKUP_DIR/$old" 'the announced archive survives'
rm -f "$note"
run env STUB_FIXED_STAMP=20250102T000000Z "$project/bin/fixtures.sh" --native demo
assert_rc 0 'the next import can lock the reopened stack'
assert_file "$BACKUP_DIR/$old" 'deployed native imports leave pruning to regular backups'
run env STUB_FIXED_STAMP=20250103T000000Z bash "$script" --runtime --db mariadb
assert_rc 0 'a regular backup can finish after reopening'
assert_contains "$T_OUT" "backup: removed $old" 'ordinary retention removes that same archive after reopening'

mv "$T_DIR/stubs/docker" "$T_DIR/backup-client"
cp "$T_DIR/import-client" "$T_DIR/stubs/docker"
run env BEFORE_IMPORT=1 "$project/bin/fixtures.sh" demo </dev/null
assert_rc 1 'fixture refusal reaches the caller'
mv "$T_DIR/backup-client" "$T_DIR/stubs/docker"
run bash "$script" --container
assert_rc 0 'the next host backup runs after refusal'
assert_contains "$T_OUT" 'backup: wrote' 'backup reaches the container'

# A failed guard lookup must reach the caller's error handler, even before Docker starts.
export REAL_GREP
REAL_GREP=$(command -v grep)
cat > "$T_DIR/stubs/grep" <<'STUB'
#!/bin/bash
[ "$*" != '-qxF -- .fixture-running' ] || exit 2
exec "$REAL_GREP" "$@"
STUB
chmod +x "$T_DIR/stubs/grep"
: > "$STUB_CALLS"
run bash "$script" --container
assert_rc 1 'a failed guard lookup stops the host backup'
assert_contains "$T_ERR" '.fixture-running' 'the failed lookup identifies the fixture guard'
assert_contains "$T_ERR" 'backup: ' 'the backup reports its own failure'
assert_eq '' "$(cat "$STUB_CALLS")" 'no container starts after a failed lookup'
finish
