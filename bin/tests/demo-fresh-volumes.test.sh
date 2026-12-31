#!/bin/bash
# bin/demo-fresh.sh on a Docker environment with plain named volumes (#994, CD: dev, stage, production). A docker stub
# maps the container paths onto a temporary folder, so the media and mail storage exist only "inside the php container".
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/release"
fake="$T_DIR/container-var"
mkdir -p "$root" "$T_DIR/stubs"
root=$(cd "$root" && pwd -P) # PROJECT_DIR is resolved with pwd -P
cp -R "$T_ROOT/bin" "$root/bin"
cp "$T_ROOT"/docker-compose*.y*ml "$root/"
cp "$T_ROOT/.env.dist" "$root/.env"
printf 'APP_NAME=basicvol\nDB=mariadb\nDB_NAME=volume_demo\nSQLITE_PATH=var/data/basic.sqlite\nDOCKER_MODE=prod\n' >> "$root/.env"
calls="$T_DIR/calls"
cat > "$root/bin/backup.sh" <<'STUB'
#!/bin/bash
printf 'backup %s (db: %s)\n' "$*" "$(cat "$DEMO_DB" 2>/dev/null)" >> "$DEMO_CALLS"
[ "${BACKUP_RC:-0}" = 0 ] || exit 1
while [ $# -gt 0 ]; do [ "$1" = --result-file ] && out=$2; shift; done
mkdir -p "$BACKUP_DIR" "$DEMO_DIR/m"
printf 'keep=%s days=%s protect=%s\n' "${BACKUP_KEEP:-}" "${BACKUP_KEEP_DAYS:-}" "${BACKUP_PROTECT:-}" >> "$DEMO_CALLS"
files='[{"path":"db/dump.sql"},{"path":"media/public/x/img.webp"}]'
[ "${BACKUP_NO_MEDIA:-0}" = 0 ] || files='[{"path":"db/dump.sql"}]'
printf '{"generator":"basic bin/backup.sh","engine":"mariadb","files":%s,"finished_at":"2026-11-11T00:00:00Z"}\n' "$files" > "$DEMO_DIR/m/manifest.json"
tar -czf "$BACKUP_DIR/backup.tar.gz" -C "$DEMO_DIR/m" manifest.json
if [ "${VOL_MODE:-}" = missing ]; then
	[ "${MIGRATION_STACK_LOCK:-}" = "$RELEASE" ] && : <&5 || exit 1
	printf '%s/backup.tar.gz\n' "$BACKUP_DIR" > "$out"
else
	printf '/var/www/html/backend/var/data/backups/backup.tar.gz\n' > "$out"
fi
STUB
cat > "$T_DIR/stubs/docker" <<'STUB'
#!/bin/bash
# volume inspect: plain named volumes (no device); inspect: container state; exec: runs the command with container paths mapped
case "$1" in
volume)
	name=${3}; kind=${name##*_}
	case "$kind:${VOL_MODE:-plain}" in
	media:missing | mail:missing | mail:single) exit 1 ;;
	esac
	[ "$2 $4" = "inspect --format" ] || exit 0
	case "$kind:${VOL_MODE:-plain}" in
	*:outside | mail:mixed) printf '%s' "/srv/svc/./docker-data/$kind" ;;
	*:inside | media:mixed) printf '%s' "$RELEASE/./docker-data/$kind" ;;
	*:canary) printf '%s' "$CANARY" ;;
	esac
	exit 0 ;;
inspect) echo "${PHP_RUNNING:-true}"; exit 0 ;;
exec)
	shift; [ "$1" = -i ] && shift
	unset BACKUP_KEEP BACKUP_KEEP_DAYS BACKUP_PROTECT # as in a container: only what is passed with -e is there
	while [ "$1" = -e ]; do export "$2"; shift 2; done
	case "$*" in
	*'bash bin/backup.sh --runtime'*)
		if [ "${DISCONNECT:-}" = 1 ]; then
			printf '%s' "${BACKUP_PROTECT-}" > "$DEMO_DIR/protection"
			exit 1
		fi ;;
	esac
	target=$1; shift
	if [ "${CHECK_GUARD:-}" = 1 ]; then
		case "$target $*" in
		*_mariadb*|*'bin/console doctrine:migrations:migrate'*|*'bin/console app:seed'*)
			[ -d "$RELEASE/.fixture-running" ] && : <&5 || exit 1 ;;
		esac
	fi
	printf 'exec %s %s\n' "$target" "$*" >> "$DEMO_CALLS"
	case "$target" in
	*_mariadb) echo dropped > "$DEMO_DB"; exit 0 ;;
	*_php) if [ "$1 $2" = "php bin/console" ]; then
		[ "${CONSOLE_FAIL:-0}" = 0 ] || exit 1
		if [ "$3" = cache:pool:clear ]; then
			[ "$4" = insights.dedupe ] || exit 1
			exit "${DEDUPE_FAIL:-0}"
		fi
		case "$3" in doctrine:migrations:migrate) echo migrated > "$DEMO_DB" ;; app:seed) echo seed >> "$DEMO_DB" ;; esac
		printf 'console %s\n' "$3" >> "$DEMO_CALLS"; exit 0
	fi ;;
	esac
	args=()
	for a in "$@"; do a=${a//\/var\/www\/html\/backend\/var\//$FAKE_VAR/}; a=${a//\/var\/www\/html/$RELEASE}; args+=("$a"); done
	exec "${args[@]}" ;;
compose)
	if [ "${CHECK_GUARD:-}" = 1 ]; then
		case "$*" in
		*doctrine:migrations:migrate*|*app:seed*)
			[ -d "$RELEASE/.fixture-running" ] && : <&5 || exit 1
			[ "${DISCONNECT:-}" != 1 ] || exit 125 ;;
		esac
	fi
	printf 'compose-run %s\n' "${*#*bin/console }" >> "$DEMO_CALLS"
	[ "${CONSOLE_FAIL:-0}" = 0 ] || exit 1
	case "$*" in *doctrine:migrations:migrate*) echo migrated > "$DEMO_DB" ;; *app:seed*) echo seed >> "$DEMO_DB" ;; esac
	exit 0 ;;
esac
STUB
chmod +x "$root/bin/"*.sh "$T_DIR/stubs/docker"
export BASIC_ROOT="$root" PATH="$T_DIR/stubs:$PATH" DEMO_CALLS="$calls" DEMO_DB="$T_DIR/db" DEMO_DIR="$T_DIR" FAKE_VAR="$fake/" RELEASE="$root" BACKUP_DIR="$fake/data/backups"
unset BACKUP_PROTECT CI DOCKER_MODE MEDIA_VOLUME_PATH MAIL_VOLUME_PATH
reset() {
	: > "$calls"; echo junk > "$DEMO_DB"; rm -rf "$fake" "$root/docker-data"
	mkdir -p "$fake/media/public/x" "$fake/media/private/y" "$fake/media/protected" "$fake/mail/2026/11" "$fake/data" "$root/docker-data/media"
	: > "$fake/media/public/x/img.webp"; : > "$fake/media/private/y/p.bin"; : > "$fake/media/keep.txt"
	: > "$fake/mail/2026/11/outbox.eml"; : > "$root/docker-data/media/host-sentinel"
	for log in deletions newsletter-erasures account-erasures; do printf '%s-entry\n' "$log" > "$fake/mail/$log.jsonl"; done
}
only_logs() { # $1: message; the mail store holds the three erasure logs with their content and nothing else (#2601)
	assert_eq "$(cd "$fake/mail" && find . -mindepth 1 | sort | tr '\n' ' ')$(cat "$fake/mail/"*.jsonl | tr '\n' ' ')" \
		'./account-erasures.jsonl ./deletions.jsonl ./newsletter-erasures.jsonl account-erasures-entry deletions-entry newsletter-erasures-entry ' "$1"
}
fresh=("$root/bin/demo-fresh.sh" --environment dev --env-file "$root/.env" --mode prod)

reset
run "${fresh[@]}"
assert_rc 3 'the dry run stops with exit 3'
assert_contains "$T_OUT" 'named Docker volumes, reached through the container basicvol_php' 'it names the real storage'
assert_contains "$T_OUT" '/var/www/html/backend/var/media' 'the media storage is the container path'
assert_not_contains "$T_OUT" "$root/docker-data" 'and not a folder in the release dir'
[ -f "$fake/media/public/x/img.webp" ] && [ -f "$fake/mail/2026/11/outbox.eml" ] && pass 'nothing was deleted' || fail 'dry run deleted files'
assert_eq "$(cat "$DEMO_DB")" junk 'the database is untouched'

reset
run "${fresh[@]}" --yes
assert_rc 0 'a fresh run on named volumes succeeds'
dedupe_call='exec basicvol_php php bin/console cache:pool:clear insights.dedupe --no-interaction'
assert_eq "$(grep -cx "$dedupe_call" "$calls")" 1 'fresh volumes clear visitor dedupe once'
dedupe_line=$(sed -n '/^exec basicvol_php php bin\/console cache:pool:clear insights.dedupe /=' "$calls")
migrate_line=$(sed -n '/^console doctrine:migrations:migrate$/=' "$calls")
if [ -n "$dedupe_line" ] && [ -n "$migrate_line" ] && [ "$dedupe_line" -lt "$migrate_line" ]; then
	pass 'fresh volumes clear visitor dedupe before migrations'
else
	fail 'fresh volumes clear visitor dedupe before migrations'
fi
assert_contains "$calls" 'bin/backup.sh --runtime' 'the runtime backup ran inside the php container'
assert_contains "$calls" 'backup --runtime --result-file' 'with the shared backup script'
[ -f "$fake/data/backups/backup.tar.gz" ] && pass 'the archive is in the data volume' || fail 'no archive in the data volume'
[ ! -e "$root/docker-data/backups" ] && pass 'nothing is backed up into the release folder' || fail 'a backup folder appeared in the release folder'
assert_eq "$(grep -c '^backup ' "$calls")" 1 'one backup'
assert_contains "$T_OUT" 'BACKUP /var/www/html/backend/var/data/backups/backup.tar.gz (in container basicvol_php)' 'the container path is verified in the container and printed with the container'
[ ! -e "$fake/media/public" ] && [ ! -e "$fake/media/private" ] && pass 'media parts are emptied in the container' || fail 'media parts remain'
[ -f "$fake/media/keep.txt" ] && pass 'files beside the media parts stay' || fail 'a foreign media file was deleted'
only_logs 'the mail store is emptied except for the erasure logs'
[ -f "$root/docker-data/media/host-sentinel" ] && pass 'the host folder of the release is untouched' || fail 'the host folder was used'
assert_eq "$(tr '\n' ' ' < "$DEMO_DB")" 'migrated seed ' 'the database was rebuilt after the backup'
assert_contains "$calls" 'console doctrine:migrations:migrate' 'the migrations run through docker exec'
assert_not_contains "$calls" 'compose-run' 'container mode never uses compose run for the console'
grep '^backup ' "$calls" | head -1 | grep -q 'db: junk' && pass 'the backup saw the old database' || fail 'the backup came late'

reset
run env DEDUPE_FAIL=1 "${fresh[@]}" --yes
assert_rc 0 'fresh volumes continue when the visitor cache is unavailable'
assert_eq "$(grep -cx "$dedupe_call" "$calls")" 1 'fresh volumes attempt the failed clear once'
assert_contains "$T_ERR" 'WARNING: Visitor cache could not be cleared' 'fresh volumes diagnose the cache failure'
assert_eq "$(tr '\n' ' ' < "$DEMO_DB")" 'migrated seed ' 'fresh volumes finish rebuilding after the cache failure'

reset
run env BACKUP_RC=1 "${fresh[@]}" --yes
assert_rc 1 'a failed runtime backup aborts'
[ -f "$fake/media/public/x/img.webp" ] && [ -f "$fake/mail/2026/11/outbox.eml" ] && assert_eq "$(cat "$DEMO_DB")" junk 'nothing was deleted' || fail 'something was deleted after a failed backup'
reset
run env BACKUP_NO_MEDIA=1 "${fresh[@]}" --yes
assert_rc 1 'a backup without media entries aborts although the volume holds media'
[ -f "$fake/media/public/x/img.webp" ] && assert_eq "$(cat "$DEMO_DB")" junk 'nothing was deleted' || fail 'media deleted'

reset
run env BACKUP_KEEP=5 BACKUP_KEEP_DAYS=2 "${fresh[@]}" --yes
assert_contains "$calls" 'keep=5 days=2 protect=' 'the retention settings reach the runtime backup'
assert_contains "$calls" 'exec basicvol_php bash -c' 'it is passed to the container'
printf 'release 0123456789012345678901234567890123456789\nbackup /var/www/html/backend/var/data/backups/basicvol-backup-20270115T031500Z-mariadb.tar.gz\nmigration Version20270115120000\nend\n' > "$root/.deploy-maintenance"
reset
run "${fresh[@]}" --yes
assert_contains "$calls" 'protect=basicvol-backup-20270115T031500Z-mariadb.tar.gz' 'on a closed site it spares the backup from before the migration'
rm "$root/.deploy-maintenance"; reset
for m in missing mixed single; do
	reset
	run env VOL_MODE=$m "${fresh[@]}"
	case $m in
	mixed) assert_rc 1 'volumes bound partly inside, partly outside the project are refused'; assert_contains "$T_ERR" 'ambiguous' 'as ambiguous' ;;
	single) assert_rc 1 'only one existing volume is refused'; assert_contains "$T_ERR" 'ambiguous' 'as ambiguous' ;;
	*) assert_rc 3 "$m volumes stay on host paths (dry run)"; assert_not_contains "$T_OUT" 'reached through the container' 'and do not use the container' ;;
	esac
	assert_eq "$(grep -c '^exec ' "$calls")" 0 "no container access ($m)"
done
# Stores bound inside the project belong to the container user too (#2067): the host user may not even enter them. Simulated
# without root: the host folders get mode 000 (the container is the stub, which does not care); the host must neither enter
# them nor misread them as the home folder, and the php container empties its own storage.
reset
mkdir -p "$root/docker-data/mail"; : > "$root/docker-data/media/host-sentinel"; chmod 000 "$root/docker-data/mail"
run env VOL_MODE=inside "${fresh[@]}"
assert_rc 3 'storage bound inside the project is reached through the container (dry run)'
assert_contains "$T_OUT" 'reached through the container basicvol_php' 'and says so'
run env VOL_MODE=inside "${fresh[@]}" --yes
assert_rc 0 'a mail store the host user cannot enter is emptied through the container'
assert_not_contains "$T_ERR" 'contains' 'the guard does not misfire'
assert_not_contains "$T_ERR" '/home' 'and names no home folder'
[ ! -e "$fake/media/public" ] && only_logs 'the container storage is emptied except for the erasure logs' || fail 'container storage remains'
[ -f "$root/docker-data/media/host-sentinel" ] && pass 'the host folders are never touched by the host user' || fail 'the host folder was used'
chmod 755 "$root/docker-data/mail"
# the guard on the bound folder: canary paths are refused before any container access or deletion
export HOME="$T_DIR/home"; mkdir -p "$HOME/proj"; ln -s "$HOME" "$T_DIR/link-home"; ln -s "$root" "$T_DIR/link-root"; ln -s / "$T_DIR/link-slash"
for canary in "$HOME" "$root" / "$(dirname "$root")" "$T_DIR/link-home" "$T_DIR/link-root" "$T_DIR/link-slash" "$root/../release" "$root/docker-data/../.."; do
	reset
	run env VOL_MODE=canary CANARY="$canary" "${fresh[@]}" --yes
	assert_rc 1 "a storage folder that is or contains the home folder or the project is refused ($canary)"
	assert_contains "$T_ERR" 'nothing was deleted' 'with the reason'
	assert_eq "$(grep -c '^exec ' "$calls")" 0 'before any container access'
	[ -f "$fake/media/public/x/img.webp" ] && [ -f "$fake/mail/2026/11/outbox.eml" ] && assert_eq "$(cat "$DEMO_DB")" junk 'and nothing was deleted' || fail 'something was deleted'
done
reset
ln -s "$T_DIR/loop" "$T_DIR/loop"
run env VOL_MODE=canary CANARY="$T_DIR/loop" "${fresh[@]}" --yes
assert_rc 1 'a symlink loop is refused'
assert_contains "$T_ERR" 'cannot be resolved' 'as unresolvable, not as a home folder'
assert_eq "$(cat "$DEMO_DB")" junk 'and nothing was deleted'
reset
run env CONSOLE_FAIL=1 "${fresh[@]}" --yes
assert_rc 1 'a console that does not work refuses before the backup'
assert_contains "$T_ERR" 'nothing was backed up or deleted' 'with the reason'
assert_not_contains "$calls" 'backup' 'no backup'
assert_not_contains "$calls" 'mariadb' 'no database drop'
[ -f "$fake/media/public/x/img.webp" ] && [ -f "$fake/mail/2026/11/outbox.eml" ] && assert_eq "$(cat "$DEMO_DB")" junk 'no file removed and the database untouched' || fail 'something was deleted'
reset
run env CONSOLE_FAIL=1 "${fresh[@]}"
assert_rc 3 'the dry run does not probe the console and stays read-only'
reset
run env VOL_MODE=outside MEDIA_VOLUME_PATH=/a:b "${fresh[@]}" --yes
assert_rc 1 'a path with a colon is refused'
assert_contains "$T_ERR" 'colon' 'with the reason'
# a bind to a folder outside the project (CD dev and stage, owned by the container user): container mode, no host paths
reset
run env VOL_MODE=outside "${fresh[@]}" --yes
assert_rc 0 'a volume bound outside the project takes the container branch'
assert_contains "$calls" 'bin/backup.sh --runtime' 'with the runtime backup'
[ ! -e "$fake/media/public" ] && [ ! -e "$fake/mail/2026" ] && pass 'and the wipe inside the container' || fail 'container storage remains'
assert_not_contains "$T_OUT" '/srv/svc' 'the device path is not used'
reset
run env VOL_MODE=outside MEDIA_VOLUME_PATH=/elsewhere/media "${fresh[@]}" --yes
assert_rc 1 'an explicit path that differs from the bound folder is refused'
assert_contains "$T_ERR" 'differs from the folder' 'with the reason'
[ -f "$fake/media/public/x/img.webp" ] && assert_eq "$(cat "$DEMO_DB")" junk 'and nothing was deleted' || fail 'something was deleted'
reset
run env VOL_MODE=outside MEDIA_VOLUME_PATH=/srv/svc/docker-data/media "${fresh[@]}"
assert_rc 3 'an explicit path equal to the bound folder is accepted'
reset
run env PHP_RUNNING=false "${fresh[@]}" --yes
assert_rc 1 'an unreachable container refuses the run'
assert_contains "$T_ERR" 'nothing was deleted' 'with the reason'
assert_not_contains "$calls" 'backup' 'before any backup'
assert_eq "$(cat "$DEMO_DB")" junk 'and before any change'
reset
: > "$fake/mail/notes.txt"
run "${fresh[@]}" --yes
assert_rc 1 'a foreign file in the mail store refuses the run'
assert_contains "$T_ERR" 'not part of a mail store' 'with the reason'
[ -f "$fake/media/public/x/img.webp" ] && assert_eq "$(cat "$DEMO_DB")" junk 'and nothing was deleted' || fail 'something was deleted'
# inside the container too: a name that reads like two logs is one unknown file, and a failed listing refuses (#2601)
reset
both='account-erasures.jsonl deletions.jsonl'
: > "$fake/mail/$both"
run "${fresh[@]}" --yes
assert_rc 1 'a file named like two logs refuses the run'
[ -f "$fake/mail/$both" ] && [ -f "$fake/mail/2026/11/outbox.eml" ] && assert_eq "$(cat "$DEMO_DB")" junk 'and it stays, like everything else' || fail 'something was deleted'
reset
printf '#!/bin/bash\ncase "$1" in */mail/) exit 1 ;; esac\nexec %q "$@"\n' "$(command -v find)" > "$T_DIR/stubs/find"
chmod +x "$T_DIR/stubs/find"
run "${fresh[@]}" --yes
assert_rc 1 'a mail store that cannot be listed in the container refuses the run'
assert_contains "$T_ERR" 'nothing was deleted' 'with the reason'
[ -f "$fake/mail/2026/11/outbox.eml" ] && assert_eq "$(cat "$DEMO_DB")" junk 'and nothing was deleted' || fail 'something was deleted'
rm "$T_DIR/stubs/find"
reset
run env APP_CONTENT_MODEL=v4 "${fresh[@]}" --yes --no-accounts
assert_rc 0 'a Docker volume rebuild also accepts the v4 model'
assert_contains "$calls" 'console cache:clear' 'the running container clears its selected model cache'
assert_contains "$calls" 'console cache:warmup' 'the migrated schema is warmed before seeding'
reset
run "${fresh[@]}"
assert_rc 3 'the deployed host command previews without --yes'
assert_contains "$T_OUT" 'Compose project: basicvol' 'the preview identifies the selected installation'
assert_contains "$T_OUT" 'Database: volume_demo in basicvol_mariadb' 'the preview identifies the exact database and container'
assert_contains "$T_OUT" '/var/www/html/backend/var/media' 'the preview identifies media storage'
assert_contains "$T_OUT" '/var/www/html/backend/var/mail' 'the preview identifies mail storage'
run "${fresh[@]}" --db sqlite
assert_rc 3 'the Docker SQLite selection also stays a preview'
assert_contains "$T_OUT" 'Database: /var/www/html/backend/var/data/basic.sqlite in basicvol_data' 'the preview identifies the exact SQLite file and volume'
reset
mkdir -p "$root/fixtures/demo/web-agency"
printf '{}\n' > "$root/fixtures/demo/web-agency/set.json"
cat > "$root/bin/fixtures.sh" <<'STUB'
#!/bin/bash
printf 'fixtures %s\n' "$*" >> "$DEMO_CALLS"
STUB
chmod +x "$root/bin/fixtures.sh"
run "$root/bin/demo.sh" --set web-agency --fresh --environment dev --env-file "$root/.env" --no-accounts --yes --force
assert_rc 0 'the documented deployed reset and load command works with named volumes'
assert_contains "$calls" 'backup --runtime' 'the host reset backs up through its running PHP container'
assert_contains "$calls" 'app:seed' 'the host reset seeds the selected model'
assert_contains "$calls" 'fixtures --env-file' 'the host import preserves the environment selection'
assert_not_contains "$calls" 'ensure-role-accounts' 'the host command leaves private accounts to the operator'

# A deployed stack can close after docker exec loses its connection.
mkdir "$root/releases"
cat > "$T_DIR/stubs/flock" <<'STUB'
#!/bin/bash
[ "${LOCK_FAIL:-}" != 1 ] && [ "$1" = -n ] && [ "$2" = 5 ] && : <&5
STUB
chmod +x "$T_DIR/stubs/flock"
reset
run env LOCK_FAIL=1 "${fresh[@]}" --yes
assert_rc 1 'a busy deployment lock stops the fresh load'
assert_not_contains "$calls" 'bin/backup.sh' 'the backup waits for the deployment lock'
assert_eq "$(cat "$DEMO_DB")" junk 'lock failure leaves the database alone'

# Simulate a read error after the initial environment selection.
cat >> "$root/bin/lib/stack-work.sh" <<'STUB'
if [ "${SETTINGS_FAIL:-}" = 1 ]; then
  env_get() { return 1; }
fi
STUB
reset
run env SETTINGS_FAIL=1 BACKUP_KEEP= "${fresh[@]}" --yes
assert_rc 1 'unreadable backup settings stop the reset'
assert_contains "$T_ERR" 'settings of the backup cannot be read' 'the settings read failed'
assert_not_contains "$calls" 'bin/backup.sh' 'no backup was dispatched'
assert_eq "$(cat "$DEMO_DB")" junk 'settings failure leaves the database alone'
[ ! -e "$root/.fixture-running" ] && pass 'settings failure allows retry' || fail 'guard left before dispatch'

reset
run env CHECK_GUARD=1 "${fresh[@]}" --yes
assert_rc 0 'the lock descriptor and guard cover the drop, migration and seed'
assert_contains "$DEMO_DB" seed 'the rebuild reached the base seed'
[ ! -e "$root/.fixture-running" ] && pass 'success releases the guard' || fail 'guard left after success'

reset
run env CHECK_GUARD=1 VOL_MODE=missing "${fresh[@]}" --yes
assert_rc 0 'without volumes the host backup shares the lock and Docker writes have a guard'
assert_contains "$DEMO_DB" seed 'Compose reached the seed'
[ ! -e "$root/.fixture-running" ] && pass 'Compose success releases the guard' || fail 'Compose guard left behind'
reset
run env CHECK_GUARD=1 VOL_MODE=missing DISCONNECT=1 "${fresh[@]}" --yes
assert_rc 1 'a disconnected Compose migration stops the rebuild'
assert_eq "$(cat "$DEMO_DB")" dropped 'the guarded drop ran before disconnect'
run env VOL_MODE=missing "${fresh[@]}" --yes
assert_rc 1 'a second reset without volumes refuses while Docker may still write'
assert_contains "$T_ERR" '.fixture-running' 'recovery is required after Compose disconnect'
rmdir "$root/.fixture-running" || fail 'missing Compose recovery guard'

reset
run env DISCONNECT=1 "$root/bin/demo.sh" --set web-agency --fresh --environment stage --yes --no-accounts
assert_rc 1 'a disconnected fresh backup stops the reset'
assert_eq "$(cat "$DEMO_DB")" junk 'no wipe after disconnect'
run "${fresh[@]}" --yes
assert_rc 1 'a retry on the immediate lock path refuses an unresolved reset'
assert_contains "$T_ERR" '.fixture-running' 'the operator gets recovery guidance'
assert_eq "$(cat "$DEMO_DB")" junk 'the retry never wipes the database'
protection=$(cat "$T_DIR/protection")
assert_eq "$protection" fixture-import 'the runtime gets protection before the site closes'

# Replay the dispatched protection through real retention with an announced archive.
. "$T_ROOT/bin/tests/fixtures/backup.sh"
export APP_NAME=basicvol DB_NAME=volume_demo BACKUP_KEEP=1 BACKUP_KEEP_DAYS=0
printf '#!/bin/bash\nexec docker exec -i stub mariadb --user=test "$@"\n' > "$T_DIR/stubs/mariadb"
printf '#!/bin/bash\nexec docker exec -i stub mariadb-dump\n' > "$T_DIR/stubs/mariadb-dump"
chmod +x "$T_DIR/stubs/mariadb" "$T_DIR/stubs/mariadb-dump"
mkdir -m 700 "$BACKUP_DIR"
old=basicvol-backup-20200101T000000Z-mariadb.tar.gz
printf '{\n  "generator": "basic bin/backup.sh",\n  "engine": "mariadb"\n}\n' > "$T_DIR/manifest.json"
tar -czf "$BACKUP_DIR/$old" -C "$T_DIR" manifest.json
printf '%s\nend\n' "$old" > "$BACKUP_DIR/.retention.basicvol"
printf 'release 0123456789012345678901234567890123456789\nbackup /backups/%s\nmigration Version1\nend\n' "$old" > "$root/.deploy-maintenance"
run env STUB_FIXED_STAMP=20250101T000000Z ${protection:+"BACKUP_PROTECT=$protection"} bash "$script" --runtime --db mariadb
assert_rc 0 'the fresh backup can finish after closure'
assert_file "$BACKUP_DIR/$old" 'the announced archive survives the fresh backup'
finish
