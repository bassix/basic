#!/bin/bash
# bin/backup.sh with a docker stub (no server): arguments, manifest, verification, stop on failure, secrets, bin/db-migrate.sh and
# bin/content-upgrade.sh, SQLite, runtime mode. Which archives go and which stay is in backup-retention.test.sh. The stand is in fixtures/backup.sh;
# the locks of the storages are backend/bin/media-lock.php and mail-lock.php.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/backup.sh"

run "$script" --bogus
assert_rc 2 'an unknown argument is refused'
run "$script" --db
assert_rc 2 '--db needs a value'
run "$script" --db oracle
assert_rc 2 'an unknown engine is refused'
run env BACKUP_KEEP=0 "$script"
assert_rc 2 'BACKUP_KEEP must be positive'
run env BACKUP_KEEP=x "$script"
assert_rc 2 'BACKUP_KEEP must be numeric'
for days in x -1 1.5 99999; do
  run env BACKUP_KEEP_DAYS="$days" "$script"
  assert_rc 2 "BACKUP_KEEP_DAYS=$days is refused"
done
assert_eq 0 "$(archives)" 'refused calls write nothing'
run env STUB_DOWN=1 "$script"
assert_rc 1 'a stopped database container stops the backup'
assert_contains "$T_ERR" 'is not running' 'the stopped container is named'

# Free space: the run ends before it writes what does not fit, because the volume can also hold the live SQLite database.
run env STUB_DF=1000 "$script"
assert_rc 1 'a backup that does not fit is refused'
assert_contains "$T_ERR" 'not enough free space for the backup' 'the reason is named'
assert_not_contains "$STUB_CALLS" 'mariadb-dump' 'and the dump is not even started'
: > "$STUB_CALLS.df"
run env STUB_DF='900000 1000' "$script"
assert_rc 1 'a database that turns out too large is refused before the archive is written'
assert_contains "$T_ERR" 'not enough free space for the backup' 'the reason is the same'
assert_eq 0 "$(ls -A "$BACKUP_DIR" | wc -l | tr -d ' ')" 'neither an archive nor a work directory remains'
# A dump that is larger than the free space: no more than what fits beside the reserve of 256 MiB is written, and the dump still comes to its end.
for engine in mariadb postgres; do
  : > "$STUB_CALLS.df"; rm -f "$STUB_CALLS.ended"
  run env STUB_DUMP_BIG=1 STUB_DF="$((262144 + 1200)) 900000 900000 900000" "$script" --db "$engine"
  assert_rc 1 "$engine: a dump that is larger than the free space is refused"
  assert_contains "$T_ERR" 'not enough free space for the backup: the dump has 3 MiB, and 1 MiB are free for it' "$engine: with both sizes"
  written=$(cat "$STUB_CALLS.written")
  [ "$written" -gt 0 ] && [ "$written" -le $((1200 * 1024)) ] && pass "$engine: the reserve stays free" || fail "$engine: $written bytes were written, more than the 1200 KiB beside the reserve"
  assert_file "$STUB_CALLS.ended" "$engine: the dump is read to its end, so it does not hang in the container"
  assert_eq 0 "$(ls -A "$BACKUP_DIR" | wc -l | tr -d ' ')" "$engine: nothing of it remains"
done
: > "$STUB_CALLS.df"
run env STUB_DUMP_BIG=1 STUB_DF='900000 900000 900000 266000' "$script"
assert_rc 0 'control: the same dump with enough space'
assert_eq 3145728 "$(tar -xzOf "$(final_archive)" db/dump.sql | grep -c '^$' | tr -d ' ')" 'is in the archive to the last byte'
assert_contains "$T_ERR" 'Warning: the next backup needs about 262 MiB and will not fit' 'the word about the next one counts the database twice, as dump and in the archive'
rm -rf "$BACKUP_DIR"

mkdir "$T_DIR/elsewhere"; run env STUB_ELSEWHERE="$T_DIR/elsewhere" "$script"
assert_rc 1 'a folder that is not the one of the application is refused'
assert_contains "$T_ERR" "$T_DIR/media is not the media storage of bkptest_php: use --container" 'and named'
assert_eq '' "$(ls -A "$T_DIR/elsewhere"; ls -A "$BACKUP_DIR"; find "$T_DIR/media" "$T_DIR/mail" -name '.backup.*')" 'nothing is left of the question, and nothing is published'

run "$script" --result-file "$T_DIR/result-path"
assert_rc 0 'MariaDB backup succeeds'
if grep -Eq '^backup: 1 archives here, [0-9]+ MiB together; [0-9]+ MiB free$' "$T_OUT"; then pass 'the run says how many archives there are, their size and the free space'; else fail 'no word about the space'; fi
assert_not_contains "$T_OUT" removes 'nothing goes, so nothing is announced'
a=$(final_archive)
assert_eq "$a" "$(cat "$T_DIR/result-path")" 'structured result names the verified published archive'
[ -n "$a" ] && pass 'an archive exists under the final name' || fail 'no archive'
case "$(ls -l "$a")" in -rw-------*) pass 'archive mode is 600' ;; *) fail 'archive mode' "$(ls -l "$a")" ;; esac
mkdir "$T_DIR/x" && tar -xzf "$a" -C "$T_DIR/x"
m="$T_DIR/x/manifest.json"
for needle in '"engine": "mariadb"' '"schema_version": 3' 'DoctrineMigrations\\Version3' '"app_version": "1.2.3"' '"app_commit": "abcdef123456"' '"started_at"' '"finished_at"' '"path": "db/dump.sql"' '"path": "media/public/2026/a.txt"' '"path": "media/private/original/o.bin"' '"path": "media/contact-attachments/01890000-0000-7000-8000-0000000000a1"'; do
  assert_contains "$m" "$needle" "manifest has $needle"
done
assert_contains "$m" 'mail/2026/11/business.eml' 'private MIME and its sidecar are included in the verified archive'
assert_contains "$m" 'mail/newsletter-erasures.jsonl' 'the newsletter erasure ledger travels with the backup'
assert_not_contains "$T_ERR" 'is damaged' 'a whole list gets no warning'
assert_not_contains "$a.sha256" damaged 'and no note'
assert_eq true "$(jq -c .records_withdrawals "$m")" 'the running PHP image records withdrawals'
assert_eq 'v4 records' "$(jq -r '"\(.content_model) \(.modules_available)"' "$m")" 'the manifest names the content model and the modules, which are in no table'
run cmp "$MAIL_VOLUME_PATH/2026/11/business.eml" "$T_DIR/x/mail/2026/11/business.eml"
assert_rc 0 'archived business MIME is byte-identical'
run bash -c '! grep -q .snapshot.lock "$1"' bash "$m"
assert_rc 0 'the snapshot lease is excluded from the archive'
expected=$(shasum -a 256 "$T_DIR/media/public/2026/a.txt" | cut -d' ' -f1)
assert_contains "$m" "$expected" 'manifest carries the SHA-256 of a media file'
assert_eq 0 "$(ls -a "$BACKUP_DIR" | grep -c '^\.\(work\|part\|basic\)')" 'no work or part files remain'
if grep -rqF "$canary" "$T_OUT" "$T_ERR" "$STUB_CALLS" "$m"; then fail 'secret canary leaked'; else pass 'no secret in output, docker arguments or manifest'; fi

# A line that is whole and that the application does not take stops a restore as well as a cut one.
cp "$MAIL_VOLUME_PATH/newsletter-erasures.jsonl" "$T_DIR/newsletter.kept"; echo '{}' >> "$MAIL_VOLUME_PATH/newsletter-erasures.jsonl"
for status in 1 2; do
  STUB_WRITER_RC=$status run "$script"
  assert_rc 1 "a failed container probe ($status) stops the backup"
  assert_contains "$T_ERR" 'cannot check newsletter withdrawals' 'the writer probe is named'
  assert_eq 1 "$(archives)" 'no new archive on probe failure'
done
STUB_LEDGER="$T_DIR/missing.php" run "$script"
assert_rc 1 'missing writer source stops backup'
assert_contains "$T_ERR" 'cannot check newsletter withdrawals' 'the missing writer is named'
echo '<?php' > "$T_DIR/former.php"
sleep 1; STUB_LEDGER="$T_DIR/former.php" run "$script"
assert_rc 0 'a backup with a list that the application refuses is made'
assert_eq false "$(tar -xOzf "$(final_archive)" manifest.json | jq -c .records_withdrawals)" 'a readable former writer cannot certify history'
assert_contains "$T_ERR" 'Warning: the list mail/newsletter-erasures.jsonl is damaged (an empty object)' 'with a warning and the reason'
assert_eq '# damaged mail/newsletter-erasures.jsonl' "$(tail -n 1 "$(final_archive).sha256")" 'and with a note beside the archive'
assert_eq 'backup: damaged lists: mail/newsletter-erasures.jsonl' "$(grep 'damaged lists' "$T_OUT")" 'and with a line for the deployment'
assert_contains "$STUB_CALLS" 'exec -i bkptest_php php /var/www/html/backend/bin/erasure-list-check.php newsletter-erasures' 'the application in the container was asked'
cp "$T_DIR/newsletter.kept" "$MAIL_VOLUME_PATH/newsletter-erasures.jsonl"
sleep 1; run "$script"; assert_rc 0 'the next backup, with the list repaired'
assert_contains "$T_ERR" 'stays and does not count: a list of erasures in it is damaged, so it cannot be restored' 'the archive with such a note stays and does not count'
assert_not_contains "$T_OUT" 'damaged lists' 'and the deployment hears nothing of a damage'
# A restore that died before it had erased again whoever came back with the database has left its list. Every deployment and "again" begin with a backup.
before=$(archives); : > "$MAIL_VOLUME_PATH/.restore-deletions-run.Ab12Cd.jsonl"
sleep 1; run "$script"; assert_rc 1 'after a restore that was not finished there is no backup'
assert_contains "$T_ERR" 'a restore was not finished: its list .restore-deletions-run.Ab12Cd.jsonl lies in the mail storage' 'and the message says why'
assert_eq "$before" "$(archives)" 'no archive is written'
rm "$MAIL_VOLUME_PATH/.restore-deletions-run.Ab12Cd.jsonl"
before=$(archives)
for answer in fails odd; do
  sleep 1; run env STUB_LIST_CHECK="$answer" "$script"
  assert_rc 1 "a check of a list that $answer stops the backup"
  assert_contains "$T_ERR" 'cannot check the list mail/newsletter-erasures.jsonl' 'and is not taken for a whole list'
  assert_eq "$before" "$(archives)" 'no archive is written'
done
for var in STUB_LOCK_FAIL STUB_LOCK_EXPIRE; do
  sleep 1
  run env "$var=1" "$script"
  assert_rc 1 "$var refuses a backup without a live media-write lease"
  assert_eq "$before" "$(archives)" "$var publishes no archive"
done
for var in STUB_DUMP_FAIL STUB_DUMP_EMPTY STUB_DUMP_BAD; do
  sleep 1
  run env "$var=1" "$script"
  assert_rc 1 "$var stops the backup"
  assert_eq "$before" "$(archives)" "$var leaves no new archive"
  assert_eq 0 "$(ls -a "$BACKUP_DIR" | grep -c '^\.\(work\|part\|basic\)')" "$var leaves no half archive or work directory"
done

sleep 1
run env STUB_META=missing "$script"
assert_rc 0 'a database without the migrations table is backed up with 0 migrations'
sleep 1
before=$(archives)
run env STUB_META=error "$script"
assert_rc 1 'a failing migration-state query is not mistaken for an empty database'
assert_eq "$before" "$(archives)" 'no archive after a failed migration-state query'
printf 'APP_NAME=bkptest\nDB=postgres\n' > "$T_DIR/env"
sleep 1
run "$script"
assert_rc 0 'PostgreSQL backup succeeds'
assert_contains "$T_OUT" 'postgres dump started' 'the engine comes from DB in the env file'
assert_contains "$STUB_CALLS" 'pg_restore --file=-' 'the dump is read to its end: --list takes half of one for a whole one'
sleep 1
run env STUB_RESTORE_FAIL=1 "$script"
assert_rc 1 'an unreadable PostgreSQL dump (pg_restore fails) stops the backup'

# The manifest is escaped JSON and is parsed during verification.
printf 'APP_NAME=bkptest\nDB=mariadb\n' > "$T_DIR/env"
sleep 1
run env APP_VERSION='1.0 "q" \back' "$script"
assert_rc 0 'a double quote and a backslash in APP_VERSION are escaped'
rm -rf "$T_DIR/q"; mkdir "$T_DIR/q" && tar -xzf "$(final_archive)" -C "$T_DIR/q"
assert_eq '1.0 "q" \back' "$(jq -r .app_version "$T_DIR/q/manifest.json")" 'the manifest parses and keeps the value'
assert_eq 3 "$(jq -r .schema_version "$T_DIR/q/manifest.json")" 'the manifest is valid JSON with typed numbers'
assert_eq number "$(jq -r '.files[0].size|type' "$T_DIR/q/manifest.json")" 'file sizes are numbers'

# A file added after the storage was copied stops the publication (tar stub injects it when the archive is written). STUB_STAGED changes the copy
# itself between its manifest and the archive: \$4 is its folder.
cat > "$T_DIR/stubs/tar" <<SH
#!/bin/bash
if [ "\${STUB_TAR_INJECT:-0}" != 0 ] && [ "\$1" = -czf ]; then echo late > "$T_DIR/media/public/late.txt"; fi
if [ -n "\${STUB_STAGED:-}" ] && [ "\$1" = -czf ]; then (cd "\$4" && eval "\$STUB_STAGED") && echo done > "$T_DIR/staged"; fi
exec /usr/bin/tar "\$@"
SH
chmod +x "$T_DIR/stubs/tar"
sleep 1; before=$(archives)
run env STUB_TAR_INJECT=1 "$script"
assert_rc 1 'a file added after the copy stops the backup'
assert_contains "$T_ERR" 'a file of the storage changed during the backup' 'the change is named'
assert_eq "$before" "$(archives)" 'no archive after the file set changed'
rm -f "$T_DIR/media/public/late.txt"
while IFS='|' read -r change what; do
  rm -f "$T_DIR/staged"
  run env STUB_STAGED="$change" "$script"
  assert_file "$T_DIR/staged" "$what: the copy was changed before the archive was made"
  assert_rc 1 "$what: the archive that differs from its manifest is refused"
  assert_contains "$T_ERR" 'the archive content differs from the manifest' "$what: the mismatch is named"
  assert_eq "$before" "$(archives)" "$what: nothing is published"
done <<'ROWS'
echo late > media/public/late.txt|a file too many
: > mail/.late|a file too many beside the journals
rm media/public/2026/a.txt|a file too few
printf x >> media/public/2026/a.txt|a longer file
printf '%s' "$(tr '[:print:]' x < media/public/2026/a.txt)" > one; dd if=one of=media/public/2026/a.txt conv=notrunc 2>/dev/null; rm one|other bytes of the same size
echo '-- one line more' >> db/dump.sql|another dump
ROWS
sleep 1; run "$script"
assert_rc 0 'the same backup without the injected file succeeds'

# A click after the snapshot must not invalidate it or enter its manifest.
journal="$MAIL_VOLUME_PATH/newsletter-withdrawals.jsonl"
printf '%s\n' '{"id":"018f0000-0000-7000-8000-000000000001","at":"2026-11-01T10:00:00+00:00","withdrawn":"018f0000-0000-7000-8000-000000000002","version":"v1","locale":"en"}' > "$journal"
chmod 600 "$journal"
sleep 1
run env STUB_STAGED='sed s/000000000002/000000000003/ mail/newsletter-withdrawals.jsonl >> "$MAIL_VOLUME_PATH/newsletter-withdrawals.jsonl"' "$script"
assert_rc 0 'a concurrent withdrawal does not interrupt publication'
assert_eq 1 "$(tar -xzOf "$(final_archive)" mail/newsletter-withdrawals.jsonl | wc -l | tr -d ' ')" 'the archive retains the captured prefix'
assert_eq 2 "$(wc -l < "$journal" | tr -d ' ')" 'the new withdrawal stays live'
sleep 1; run env STUB_STAGED=': > "$MAIL_VOLUME_PATH/newsletter-withdrawals.jsonl"' "$script"
assert_rc 1 'a truncated journal is never treated as growth'
assert_contains "$T_ERR" 'withdrawal journal changed' 'a changed prefix is named'
rm -f "$journal"

# The backup directory is closed to group and others (#518): a created one is 700, a wider existing one is refused.
case "$(ls -ld "$BACKUP_DIR" | cut -c1-10)" in d???------) pass 'the backup directory is mode 700' ;; *) fail 'backup directory mode' ;; esac
chmod 755 "$BACKUP_DIR"; before=$(archives); sleep 1; run "$script"
assert_rc 1 'a group- or world-accessible backup directory is refused'
assert_contains "$T_ERR" 'accessible to group or others' 'the refusal names the problem'
assert_eq "$before" "$(archives)" 'no archive is written into a wide directory'
chmod 700 "$BACKUP_DIR"; sleep 1; run "$script"
assert_rc 0 'the same directory works again at mode 700'
ln -s "$BACKUP_DIR" "$T_DIR/linked"; sleep 1; BACKUP_DIR="$T_DIR/linked" run "$script"
assert_rc 0 'a symlink to a mode 700 directory is accepted'

# A project named like the starter keeps the historical file names.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
printf 'APP_NAME=basic\nDB=mariadb\n' > "$T_DIR/env"; sleep 1
run "$script"
assert_rc 0 'backup of the starter project succeeds'
assert_eq 1 "$(ls "$BACKUP_DIR" | grep -c '^basic-backup-2.*mariadb\.tar\.gz$')" 'APP_NAME=basic still writes basic-backup-<time>'
printf 'APP_NAME=bkptest\nDB=mariadb\n' > "$T_DIR/env"
# The mail root is never symlinked into the staging area: removing such a link makes Docker Desktop lose the bind source of
# the volume (#1030). The wrapper therefore sees a real directory whose entries are the links.
rm -rf "$BACKUP_DIR"; sleep 1
cat > "$T_DIR/stubs/ln" <<'SH'
#!/bin/bash
for a in "$@"; do [ "$a" != "$MAIL_VOLUME_PATH" ] || { echo "ln to the mail root: $*" >> "$STUB_CALLS.ln"; exit 1; }; done
exec /bin/ln "$@"
SH
chmod +x "$T_DIR/stubs/ln"
run "$script"
assert_rc 0 'backup succeeds without linking the mail root'
[ ! -e "$STUB_CALLS.ln" ] && pass 'the mail root is never the target of a symlink' || fail 'mail root symlinked' "$(cat "$STUB_CALLS.ln")"
rm -f "$T_DIR/stubs/ln"
tar -tzf "$(ls "$BACKUP_DIR"/bkptest-backup-*.tar.gz | tail -n 1)" > "$T_DIR/mail-list"
assert_contains "$T_DIR/mail-list" 'mail/2026/11/business.eml' 'the mail files are still in the archive'

# make migrate backs up the engine it migrates (--db wins over .env, an exported DB wins too).
mkdir -p "$T_DIR/mig"; : > "$STUB_CALLS"
printf 'APP_NAME=bkptest\nDB=mariadb\n' > "$T_DIR/env"
run env DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/db-migrate.sh" --db postgres
assert_rc 0 'db-migrate with --db postgres succeeds'
assert_contains "$STUB_CALLS" 'inspect --format {{.State.Running}} bkptest_postgres' 'the backup targets postgres'
assert_eq 0 "$(grep -c 'bkptest_mariadb' "$STUB_CALLS")" 'MariaDB (from .env) is not backed up'
assert_contains "$STUB_CALLS" 'doctrine:migrations:migrate' 'the migration runs after the backup'
assert_eq 1 "$(ls "$BACKUP_DIR" | grep -c 'postgres\.tar\.gz$')" 'a postgres archive was written'

# Outside dev, db-migrate backs up inside the php container (the host cannot read the container user's media, #1222).
: > "$STUB_CALLS"; before=$(archives)
run env DOCKER_MODE=staging BACKUP_KEEP=3 BACKUP_KEEP_DAYS=7 DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/db-migrate.sh" --db mariadb
assert_rc 0 'db-migrate in staging mode succeeds'
assert_contains "$STUB_CALLS" 'exec -i -w /var/www/html -e BACKUP_KEEP=3 -e BACKUP_KEEP_DAYS=7 -e BACKUP_PROTECT=migration bkptest_php bash bin/backup.sh --runtime --db mariadb --if-database-exists --migration-owner-stdin' 'the backup runs in the php container from /var/www/html'
assert_eq "$before" "$(archives)" 'no host archive is written in staging mode'
assert_contains "$STUB_CALLS" 'doctrine:migrations:migrate' 'the migration follows the container backup'
: > "$STUB_CALLS"
run env DOCKER_MODE=staging STUB_EXEC_RC=125 DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/db-migrate.sh" --db mariadb
assert_rc 125 'a failing container backup stops db-migrate in staging mode'
assert_eq 0 "$(grep -c 'doctrine:migrations:migrate' "$STUB_CALLS")" 'no migration without the container backup'
# bin/content-upgrade.sh (R-32-71): a writing run backs up first and stops when that fails; a dry run needs no backup; dev backs up on the host.
: > "$STUB_CALLS"
run env DOCKER_MODE=staging DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/content-upgrade.sh" --commit --db mariadb
assert_rc 2 'content-upgrade refuses an unknown option'
run env DOCKER_MODE=staging DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/content-upgrade.sh" --commit --rollback
assert_rc 2 'content-upgrade refuses two modes'
run env DOCKER_MODE=staging DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/content-upgrade.sh" --dry-run
assert_rc 0 'content-upgrade --dry-run succeeds'
assert_eq 0 "$(grep -c 'backup.sh' "$STUB_CALLS")" 'a dry run takes no backup'
assert_contains "$STUB_CALLS" 'app:content:upgrade --dry-run' 'the dry run reaches the command'
: > "$STUB_CALLS"
run env DOCKER_MODE=staging DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/content-upgrade.sh" --commit
assert_rc 0 'content-upgrade --commit in staging mode succeeds'
assert_contains "$STUB_CALLS" 'bash bin/backup.sh --runtime --db mariadb' 'the backup runs in the php container first'
assert_contains "$STUB_CALLS" 'app:content:upgrade --commit' 'the command follows the backup'
: > "$STUB_CALLS"
run env DOCKER_MODE=staging STUB_EXEC_RC=125 DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/content-upgrade.sh" --commit
assert_rc 125 'a failing backup stops content-upgrade'
assert_eq 0 "$(grep -c 'app:content:upgrade' "$STUB_CALLS")" 'no upgrade without the backup'
: > "$STUB_CALLS"
run env DOCKER_MODE=staging DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/content-upgrade.sh" --skip-backup
assert_eq 0 "$(grep -c 'backup.sh' "$STUB_CALLS")" '--skip-backup takes no backup'

run "$script" --container --runtime
assert_rc 2 '--container and --runtime exclude each other'

# Two concurrent runs in the same second: exactly one archive is published, the other fails cleanly, nothing half-written remains.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
export STUB_FIXED_STAMP=20300101T000000Z
"$script" > "$T_DIR/c1.out" 2> "$T_DIR/c1.err" & p1=$!
"$script" > "$T_DIR/c2.out" 2> "$T_DIR/c2.err" & p2=$!
wait $p1; r1=$?; wait $p2; r2=$?
unset STUB_FIXED_STAMP
assert_eq 1 "$(( (r1 == 0) + (r2 == 0) ))" 'exactly one of two concurrent backups succeeds'
assert_eq 1 "$(archives)" 'exactly one archive is published'
assert_eq 0 "$(ls -a "$BACKUP_DIR" | grep -c '^\.\(work\|part\|basic\)')" 'concurrent runs leave no temporary files'
rm -rf "$T_DIR/cc"; mkdir "$T_DIR/cc" && tar -xzf "$(final_archive)" -C "$T_DIR/cc" && jq -e .files "$T_DIR/cc/manifest.json" >/dev/null && pass 'the published archive is complete and verified' || fail 'published archive unreadable'

# Existence probes: present, absent or error; only a confirmed absence skips (SQLite file under --if-database-exists).
printf 'APP_NAME=bkptest\nDB=sqlite\n' > "$T_DIR/env"
for eng in sqlite mariadb postgres; do
  : > "$STUB_CALLS"; before=$(archives); sleep 1
  run env STUB_EXEC_RC=125 "$script" --db "$eng" --if-database-exists
  assert_rc 1 "$eng: a failing docker exec is an error, never an absence"
  assert_eq "$before" "$(archives)" "$eng: no archive after the failed probe"
  run env STUB_EXEC_RC=125 "$T_ROOT/bin/db-migrate.sh" --db "$eng"
  assert_rc 1 "$eng: db-migrate stops when the backup probe fails"
  assert_eq 0 "$(grep -c 'doctrine:migrations:migrate' "$STUB_CALLS")" "$eng: no migration without a backup"
done
: > "$STUB_CALLS"
run env STUB_INSPECT_FAIL=1 "$script" --db sqlite --if-database-exists
assert_rc 1 'a failing docker inspect is an error, not "not running" and not an absence'
assert_contains "$T_ERR" 'cannot inspect' 'the inspect error is named'
: > "$STUB_CALLS"
run env STUB_SQLITE_FILE=absent "$script" --db sqlite --if-database-exists
assert_rc 0 'a confirmed absent SQLite file skips the backup'
assert_contains "$T_OUT" 'nothing to back up' 'the skip is announced'
run env STUB_SQLITE_FILE=absent DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/db-migrate.sh" --db sqlite
assert_rc 0 'with the file really absent the migration runs'
assert_contains "$STUB_CALLS" 'doctrine:migrations:migrate' 'the migration ran after the skipped backup'
run env STUB_SQLITE_FILE=garbage "$script" --db sqlite --if-database-exists
assert_rc 1 'an unexpected probe answer is an error'
sleep 1
run env STUB_META=error "$script" --db mariadb --if-database-exists
assert_rc 1 'mariadb: a failing migrations probe is an error'
printf 'APP_NAME=bkptest\nDB=mariadb\n' > "$T_DIR/env"

# A media ancestor the backup user cannot traverse is an error, never an absent folder.
if [ "$(id -u)" = 0 ]; then
  echo '  skip unreadable media ancestor: running as root, permissions are not enforced'
else
  mkdir -p "$T_DIR/m2/private/original" "$T_DIR/m2/public"; echo o > "$T_DIR/m2/private/original/o.bin"; echo p > "$T_DIR/m2/public/p.txt"
  chmod 000 "$T_DIR/m2/private"
  rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"; : > "$STUB_CALLS"
  run env MEDIA_VOLUME_PATH="$T_DIR/m2" "$script"
  assert_rc 1 'an inaccessible media ancestor stops the backup'
  grep -qE '^backup: cannot read the media storage: find: .*private.*: Permission denied' "$T_ERR" && pass 'the unreadable folder is named' || fail 'the unreadable folder is named' "$(cat "$T_ERR")"
  assert_eq 0 "$(archives)" 'no archive when a media folder cannot be checked'
  run env MEDIA_VOLUME_PATH="$T_DIR/m2" DOCKER_ENV_FILE="$T_DIR/env" "$T_ROOT/bin/db-migrate.sh"
  assert_rc 1 'db-migrate stops on the unreadable media'
  assert_eq 0 "$(grep -c 'doctrine:migrations:migrate' "$STUB_CALLS")" 'no migration without a complete backup'
  chmod 755 "$T_DIR/m2/private"
  # Private UUID directories may be owned by the container user while the host can traverse private/ itself (#775).
  mkdir -p "$T_DIR/m2/private/uuid"
  echo private-original > "$T_DIR/m2/private/uuid/original"
  chmod 000 "$T_DIR/m2/private/uuid"
  run env MEDIA_VOLUME_PATH="$T_DIR/m2" "$script"
  assert_rc 1 'a host-unreadable private UUID stops the backup'
  grep -qE '^backup: cannot read the media storage: find: .*private/uuid.*: Permission denied' "$T_ERR" && pass 'a private UUID listing failure is reported' || fail 'a private UUID listing failure is reported' "$(cat "$T_ERR")"
  assert_eq 0 "$(archives)" 'no archive is published with unreadable private UUID content'
  chmod 700 "$T_DIR/m2/private/uuid"
  run env MEDIA_VOLUME_PATH="$T_DIR/m2" "$script"
  assert_rc 0 'the same tree is backed up once it is readable'
  chmod 000 "$T_DIR/m2/private"
  rm -rf "$T_DIR/m3"; mkdir -p "$T_DIR/m3/public"
  sleep 1; run env MEDIA_VOLUME_PATH="$T_DIR/m3" "$script"
  assert_rc 0 'media folders that really do not exist are skipped'
  chmod 755 "$T_DIR/m2/private"
fi

# The copies of private data go while the locks are held: afterwards the next backup would find them.
for fails in 0 1; do
  : > "$STUB_CALLS.at-unlock"; sleep 1; run env STUB_DUMP_FAIL=$fails "$script"
  assert_rc $fails "a backup, its dump fails: $fails"
  assert_eq '' "$(cat "$STUB_CALLS.at-unlock")" 'when the locks are given back no copy lies there any more'
done
# A word before the space runs out: this run still fitted, the next one will not.
: > "$STUB_CALLS.df"; sleep 1
run env STUB_DF='900000 900000 900000 1000' "$script"
assert_rc 0 'a backup that just fitted succeeds'
assert_contains "$T_ERR" 'Warning: the next backup needs about' 'and warns that the next one will not'
: > "$STUB_CALLS.df"; sleep 1
run env STUB_DF='900000 900000 900000 900000' "$script"
assert_not_contains "$T_ERR" 'the next backup needs' 'control: enough space, no warning'
# The image copies single library files: what the script needs in every mode must be among them, otherwise no container can make a backup.
for file in $(sed -nE 's/^\. "\$\(dirname "\$0"\)\/(.*)"$/\1/p' "$script"); do
  grep -E '^COPY .*bin/' "$T_ROOT/docker/php/Dockerfile" | tr ' ' '\n' | grep -Fxq "bin/$file" && pass "the image contains bin/$file" || fail "bin/$file is not in the image, but bin/backup.sh always needs it"
done

# SQLite with a real database (host php stands in for the php container).
if command -v php >/dev/null 2>&1 && php -r 'exit(class_exists("SQLite3")?0:1);'; then
  php -r '$d=new SQLite3($argv[1]);$d->exec("CREATE TABLE doctrine_migration_versions(version TEXT);INSERT INTO doctrine_migration_versions VALUES(\"DoctrineMigrations\\\\Version1\");CREATE TABLE t(a)");' "$T_DIR/app.sqlite"
  printf 'APP_NAME=bkptest\nDB=sqlite\n' > "$T_DIR/env"
  rm -rf "$BACKUP_DIR"
  run env BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" "$script"
  assert_rc 0 'SQLite backup succeeds'
  mkdir "$T_DIR/s" && tar -xzf "$(final_archive)" -C "$T_DIR/s"
  assert_contains "$T_DIR/s/manifest.json" '"engine": "sqlite"' 'SQLite manifest names the engine'
  assert_contains "$T_DIR/s/manifest.json" '"schema_version": 1' 'SQLite manifest counts migrations'
  assert_eq ok "$(php -r 'echo (new SQLite3($argv[1]))->querySingle("PRAGMA integrity_check");' "$T_DIR/s/db/database.sqlite")" 'the SQLite copy passes integrity_check'
  mkdir "$T_DIR/keeps"; printf '#!/bin/bash\n[ "$1" != -r ] || { code=${2//@rmdir(/!is_dir(}; shift 2; set -- -r "$code" "$@"; }\nexec %q "$@"\n' "$(command -v php)" > "$T_DIR/keeps/php"; chmod +x "$T_DIR/keeps/php"
  sleep 1; run env PATH="$T_DIR/keeps:$PATH" BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" "$script"
  assert_rc 1 'a temporary copy of the database that cannot be removed ends the backup'
  assert_contains "$T_ERR" 'its temporary copy, .app.sqlite.basic-backup beside the database, could not be removed' 'and the message names it'
  assert_contains "$T_ERR" "backup: cannot remove $T_DIR/.app.sqlite.basic-backup, a copy of the database" 'the trap cannot remove it either, and says where it is'
  run env BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" "$script"
  assert_rc 0 'as soon as it can be removed the next backup succeeds'
  [ ! -e "$T_DIR/.app.sqlite.basic-backup" ] && pass 'and has removed it' || fail 'the copy stays'
  # The copies of the database have one fixed place beside it. The folder around it can be shared, so the place only goes when it is as this script makes it.
  shared="$T_DIR/shared"; mkdir "$shared"; cp "$T_DIR/app.sqlite" "$shared/my db.sqlite"; cp "$T_DIR/app.sqlite" "$shared/-db.sqlite"
  sqlite_way() { # $1 how it is called; runs one backup
    [ "$T_RC" != 0 ] || sleep 1; cd "$shared" || exit 1
    case "$1" in
      'a name with a space') run env BACKUP_SQLITE_FILE="$shared/my db.sqlite" "$script" ;;
      'a name that begins with a dash') run env BACKUP_SQLITE_FILE=-db.sqlite "$script" ;;
      --runtime) run env BACKUP_SQLITE_FILE="$shared/-db.sqlite" APP_NAME=bkptest "$script" --runtime --db sqlite ;;
    esac; cd "$T_ROOT" || exit 1
  }
  tree() { (cd "$shared" && find . | LC_ALL=C sort; find . -type f -exec cksum {} + | LC_ALL=C sort; ls -ld "$shared"/.*basic-backup 2>/dev/null | cut -c1-10); }
  for way in 'a name with a space' 'a name that begins with a dash' --runtime; do
    # All cases for one of them; the others only have another name or another way in.
    case "$way" in *space) all=1 place="$shared/.my db.sqlite.basic-backup" ;; *) all=0 place="$shared/.-db.sqlite.basic-backup" ;; esac
    # Folders with the random names of v3.8: a canary in one, a copy in the other. Nobody knows whose they are.
    mkdir -p "$shared/.backup-0123456789abcdef" "$shared/.backup-fedcba9876543210"; echo mine > "$shared/.backup-0123456789abcdef/canary"; echo copy > "$shared/.backup-fedcba9876543210/snapshot"
    tree > "$T_DIR/tree"; sqlite_way "$way"
    assert_rc 0 "$way: a backup beside folders with the names of earlier versions"
    assert_eq "$(cat "$T_DIR/tree")" "$(tree)" "$way: they stay with everything in them, and nothing of this run stays"
    assert_contains "$T_ERR" 'this stays, and it may hold a copy of the database' "$way: and they are named"
    grep -q '\.backup-0123456789abcdef .*\.backup-fedcba9876543210\|\.backup-fedcba9876543210 .*\.backup-0123456789abcdef' "$T_ERR" && pass "$way: both of them" || fail "$way: one is not named" "$(cat "$T_ERR")"
    # Our own place, but with something in it or about it that this script never makes.
    for what in 'a foreign file' 'a foreign file beside a copy' 'a folder with the name of the copy' 'a link with the name of the copy' 'a link to a folder with a copy' 'a link to nothing' 'a file' 'another owner'; do
      case "$all:$what" in 1:*|*'beside a copy'|*'folder with a copy') ;; *) continue ;; esac
      mkdir "$T_DIR/behind"; echo behind > "$T_DIR/behind/snapshot"
      case "$what" in
        'a foreign file') mkdir -m 700 "$place"; echo mine > "$place/notes" ;;
        'a foreign file beside a copy') mkdir -m 700 "$place"; echo mine > "$place/snapshot-old"; echo copy > "$place/snapshot" ;;
        'a folder with the name of the copy') mkdir -m 700 "$place"; mkdir "$place/snapshot"; echo mine > "$place/snapshot/file" ;;
        'a link with the name of the copy') mkdir -m 700 "$place"; ln -s "$T_DIR/behind/snapshot" "$place/snapshot" ;;
        'a link to a folder with a copy') ln -s "$T_DIR/behind" "$place" ;;
        'a link to nothing') ln -s "$T_DIR/nothing" "$place" ;;
        'a file') echo mine > "$place" ;;
        'another owner') if [ "$(id -u)" = 0 ]; then mkdir -m 700 "$place"; echo copy > "$place/snapshot"; chown 12345 "$place"; else rm -r "${T_DIR:?}/behind"; continue; fi ;;
      esac
      tree > "$T_DIR/tree"; before=$(archives); sqlite_way "$way"
      assert_eq "1 $before" "$T_RC $(archives)" "$way, $what in our place: refused, no archive"
      assert_contains "$T_ERR" "${place##*/} is in the way" "$way, $what: with the path"
      assert_eq "$(cat "$T_DIR/tree") behind" "$(tree) $(cat "$T_DIR/behind/snapshot")" "$way, $what: nothing is removed, here and behind the link"
      rm -rf "${T_DIR:?}/behind" "${place:?}"
    done
    # What an interrupted backup leaves there: any of the four files, or none yet.
    for rest in '' snapshot 'snapshot snapshot-journal' 'snapshot snapshot-wal snapshot-shm'; do
      case "$all:$rest" in 1:*|*journal) ;; *) continue ;; esac
      mkdir -m 700 "$place"; for file in $rest; do echo copy > "$place/$file"; done; sqlite_way "$way"
      assert_rc 0 "$way, the rest of an interrupted backup ($rest): the next one succeeds"
      [ ! -e "$place" ] && pass "$way ($rest): and has removed it" || fail "$way ($rest): it stays"
      assert_contains "$T_OUT" "backup: removed ${place##*/}, a copy of the database that an interrupted backup has left" "$way ($rest): and says so"
    done
    rm -r "${shared:?}/.backup-0123456789abcdef" "${shared:?}/.backup-fedcba9876543210"
  done
  # A relative path, and CDPATH leads "cd" into another folder of the same name.
  mkdir -p "$T_DIR/here/data" "$T_DIR/cdpath/data/.app.sqlite.basic-backup"; cp "$T_DIR/app.sqlite" "$T_DIR/here/data/app.sqlite"; echo mine > "$T_DIR/cdpath/data/.app.sqlite.basic-backup/snapshot"
  sleep 1; cd "$T_DIR/here" || exit 1; run env CDPATH="$T_DIR/cdpath" BACKUP_SQLITE_FILE=data/app.sqlite "$script"; cd "$T_ROOT" || exit 1
  assert_eq '0 mine' "$T_RC $(cat "$T_DIR/cdpath/data/.app.sqlite.basic-backup/snapshot")" 'a relative path beside a CDPATH: nothing goes in the other folder'
  # The database lies behind a link to its folder.
  mkdir -p "$T_DIR/real-data/.app.sqlite.basic-backup"; echo copy > "$T_DIR/real-data/.app.sqlite.basic-backup/snapshot"; cp "$T_DIR/app.sqlite" "$T_DIR/real-data/app.sqlite"; ln -s "$T_DIR/real-data" "$T_DIR/linked-data"
  sleep 1; run env BACKUP_SQLITE_FILE="$T_DIR/linked-data/app.sqlite" "$script"
  assert_eq '0 app.sqlite' "$T_RC $(ls -A "$T_DIR/real-data")" 'a linked folder of the database: the rest of an interrupted backup goes there as well'
  # A native run has no Docker: its media and mails lie in backend/var. The .env is the unchanged template, whose two paths are those of the Docker stack.
  native="$T_DIR/native"; mkdir -p "$native/backend/bin" "$native/backend/var/media/public" "$native/backend/var/mail/2026/11"
  for place in docker-data called; do mkdir -p "$native/$place/media/public" "$native/$place/mail/2026/11"; echo "$place" > "$native/$place/media/public/$place.txt"; echo "$place" > "$native/$place/mail/2026/11/$place.eml"; done
  echo now > "$native/backend/var/media/public/now.txt"; echo now > "$native/backend/var/mail/2026/11/now.eml"
  cp -R "$T_ROOT/bin" "$native/bin"; cp "$T_ROOT/backend/bin/"*-lock.php "$native/backend/bin/"; cp "$T_ROOT/.env.dist" "$native/.env"
  copy_backup_writer "$native" || exit 1
  grep -qx 'MEDIA_VOLUME_PATH=./docker-data/media' "$native/.env" && grep -qx 'MAIL_VOLUME_PATH=./docker-data/mail' "$native/.env" && pass 'control: the template names both paths of the Docker stack' || fail 'the template has no paths'
  native_run() { # $1 folder of the backups, $2... settings of the call; prints what of the storages is in the archive
    local dir=$1; shift
    run env -u MEDIA_VOLUME_PATH -u MAIL_VOLUME_PATH DOCKER_ENV_FILE="$native/.env" BACKUP_DIR="$dir" BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" "$@" "$native/bin/backup.sh" --db sqlite
    tar -tzf "$dir"/*.tar.gz | grep -E '^(media|mail)/.*[^/]$' | LC_ALL=C sort | tr '\n' ' '
  }
  native_run "$T_DIR/native-1" > "$T_DIR/native-files"
  assert_eq '0 mail/2026/11/now.eml media/public/now.txt ' "$T_RC $(cat "$T_DIR/native-files")" 'a native run takes media and mails of backend/var, whatever the .env says'
  native_run "$T_DIR/native-2" MEDIA_VOLUME_PATH="$native/called/media" MAIL_VOLUME_PATH="$native/called/mail" > "$T_DIR/native-files"
  assert_eq '0 mail/2026/11/called.eml media/public/called.txt ' "$T_RC $(cat "$T_DIR/native-files")" 'and those that the call names'
  # A database above the 64 MiB /tmp tmpfs of the php container: temporary copies stay next to the file, never in /tmp.
  php -r '$d=new SQLite3($argv[1]);$d->exec("CREATE TABLE doctrine_migration_versions(version TEXT);INSERT INTO doctrine_migration_versions VALUES(\"V1\");CREATE TABLE b(x BLOB)");$z=str_repeat("x",1048576);for($i=0;$i<80;$i++)$d->exec("INSERT INTO b VALUES(zeroblob(1048576))");' "$T_DIR/big.sqlite"
  [ "$(wc -c < "$T_DIR/big.sqlite")" -gt 67108864 ] && pass 'the generated SQLite file is above 64 MiB' || fail 'big file too small'
  sleep 1; run env BACKUP_SQLITE_FILE="$T_DIR/big.sqlite" TMPDIR=/nonexistent-tmp "$script"
  assert_rc 0 'a SQLite database above 64 MiB is backed up with /tmp unusable'
  assert_eq 0 "$(ls -A "$T_DIR" | grep -c 'basic-backup$')" 'no temporary directory remains next to the SQLite file'
  mkdir "$T_DIR/bg" && tar -xzf "$(final_archive)" -C "$T_DIR/bg" && assert_eq ok "$(php -r 'echo (new SQLite3($argv[1]))->querySingle("PRAGMA integrity_check");' "$T_DIR/bg/db/database.sqlite")" 'the big copy passes integrity_check'
  rm -f "$T_DIR/big.sqlite"
  # Container path (docker stub): the php snippets use the data-volume directory, not sys_get_temp_dir().
  : > "$STUB_CALLS"; sleep 1
  run "$script" --db sqlite
  assert_contains "$STUB_CALLS" '/var/www/html/backend/var/data/.basic.sqlite.basic-backup' 'the container run has its temporary directory next to the database'
  run env STUB_SQLITE_SIZE= "$script" --db sqlite
  assert_rc 1 'a database whose size cannot be read stops the backup'
  assert_contains "$T_ERR" 'backup: cannot read the size of the SQLite database' 'and is not taken for an empty one'
  assert_eq 0 "$(grep -c 'sys_get_temp_dir\|tempnam' "$STUB_CALLS")" 'no snippet uses the container /tmp'
  before=$(archives)
  php -r '$d=new SQLite3($argv[1]);$d->exec("CREATE TABLE doctrine_migration_versions(id INTEGER)");' "$T_DIR/nocol.sqlite"
  sleep 1
  run env BACKUP_SQLITE_FILE="$T_DIR/nocol.sqlite" "$script"
  assert_rc 1 'a migrations table without the version column stops the backup'
  assert_eq "$before" "$(archives)" 'no archive after a failing SQLite migration query'
  php -r '$d=new SQLite3($argv[1]);$d->exec("CREATE TABLE t(a)");' "$T_DIR/notable.sqlite"
  sleep 1
  run env BACKUP_SQLITE_FILE="$T_DIR/notable.sqlite" "$script"
  assert_rc 0 'a SQLite database without the migrations table is backed up with 0 migrations'
  before=$(archives)
  sleep 1
  run env BACKUP_SQLITE_FILE="$T_DIR/missing.sqlite" "$script"
  assert_rc 1 'a missing SQLite file stops the backup'
  run env BACKUP_SQLITE_FILE="$T_DIR/missing.sqlite" "$script" --if-database-exists
  assert_rc 0 'a missing SQLite file is accepted on a first deployment'
  assert_eq "$before" "$(archives)" 'no archive is written for a missing database'
  printf 'not a database' > "$T_DIR/broken.sqlite"
  run env BACKUP_SQLITE_FILE="$T_DIR/broken.sqlite" "$script"
  assert_rc 1 'a corrupt SQLite file stops the backup'
  assert_eq "$before" "$(archives)" 'a corrupt database leaves no archive'
  # A writer commits in a tight loop (journal mode DELETE, like the native stack) while the backup snapshots: the busy
  # timeout makes the online backup wait for the commit instead of failing with "source database is busy" (#1532).
  php -r '$d=new SQLite3($argv[1]);$d->exec("CREATE TABLE doctrine_migration_versions(version TEXT);INSERT INTO doctrine_migration_versions VALUES(\"V1\");CREATE TABLE w(x BLOB)");' "$T_DIR/busy.sqlite"
  php -r '$d=new SQLite3($argv[1]);$d->enableExceptions(true);$d->busyTimeout(30000);$end=microtime(true)+$argv[2];while(microtime(true)<$end){$d->exec("BEGIN IMMEDIATE");for($i=0;$i<20;$i++)$d->exec("INSERT INTO w VALUES(randomblob(4000))");$d->exec("COMMIT");}' "$T_DIR/busy.sqlite" 8 &
  writer=$!
  for round in 1 2 3; do
    sleep 1; run env BACKUP_SQLITE_FILE="$T_DIR/busy.sqlite" "$script"
    assert_rc 0 "SQLite backup $round succeeds while a writer commits"
  done
  kill "$writer" 2>/dev/null; wait "$writer" 2>/dev/null
  rm -rf "$T_DIR/bw" && mkdir "$T_DIR/bw" && tar -xzf "$(final_archive)" -C "$T_DIR/bw"
  assert_eq ok "$(php -r 'echo (new SQLite3($argv[1]))->querySingle("PRAGMA integrity_check");' "$T_DIR/bw/db/database.sqlite")" 'the snapshot taken under write load passes integrity_check'
else
  echo '  skip SQLite cases: php with SQLite3 is missing'
fi
# Runtime mode uses the same archive path, but local clients and no .env or Docker access.
for client in mariadb-dump mariadb pg_dump psql pg_restore; do
  cat > "$T_DIR/stubs/$client" <<'SH'
#!/bin/bash
name=${0##*/}
printf '%s %s\n' "$name" "$*" >> "$STUB_CALLS"
case "$name" in
  mariadb-dump|mariadb)
    option=${1#--defaults-extra-file=}
    case "$(ls -l "$option")" in -rw-------*) ;; *) exit 1 ;; esac
    grep -q '^password=' "$option" || exit 1 ;;
esac
case "$name" in
  mariadb-dump)
    [ "${STUB_RUNTIME_FAIL:-0}" = 0 ] || { echo "$DB_PASSWORD" >&2; exit 1; }
    printf -- '-- MariaDB dump\nCREATE TABLE t(a int);\n-- Dump completed on test-only-date\n' ;;
  mariadb|psql) case "$*" in
    *'table_name IS NOT NULL'*|*'table_schema NOT IN'*) echo 5 ;;
    *'JSON_ARRAY('*|*'json_build_array('*) echo catalogue ;;
    *Version20261105000100*) echo 0 ;;
    *'FROM operators'*) echo 1 ;;
    *contact_deletion*) echo 1 ;;
    *) printf '1\tDoctrineMigrations_V1\n' ;;
  esac ;;
  pg_dump) printf 'PGDMP-test-only-data' ;;
  pg_restore) cat >/dev/null ;;
esac
SH
  chmod +x "$T_DIR/stubs/$client"
done
DB_USER=$canary; DB_PASSWORD=$canary; DB_HOST=database.example.invalid; DB_NAME=runtime_db; DB_PORT=3306
PG_USER=$canary; PG_PASSWORD=$canary; PG_HOST=database.example.invalid; PG_NAME=runtime_db; PG_PORT=5432
export DB_USER DB_PASSWORD DB_HOST DB_NAME DB_PORT PG_USER PG_PASSWORD PG_HOST PG_NAME PG_PORT
mkdir -m 700 "$T_DIR/media/private/uuid"
echo runtime-private-original > "$T_DIR/media/private/uuid/original"
for engine in mariadb postgres; do
  rm -rf "$BACKUP_DIR"
  : > "$STUB_CALLS"
  run env DOCKER_ENV_FILE="$T_DIR/missing-env" "$script" --runtime --db "$engine" --result-file "$T_DIR/runtime-result"
  assert_rc 0 "$engine: runtime backup works without a host environment file"
  assert_file "$(cat "$T_DIR/runtime-result")" "$engine: runtime publishes a verified archive"
  assert_eq runtime-private-original "$(tar -xzOf "$(cat "$T_DIR/runtime-result")" media/private/uuid/original)" "$engine: runtime archive includes private UUID content"
  assert_eq drwx------ "$(ls -ld "$T_DIR/media/private/uuid" | cut -c1-10)" "$engine: runtime keeps private UUID mode 700"
  assert_not_contains "$STUB_CALLS" docker "$engine: runtime does not use Docker"
  [ "$engine" != mariadb ] || assert_contains "$STUB_CALLS" 'single-transaction' 'mariadb: the dump reads one consistent snapshot (#1532)'
  if grep -qF "$canary" "$STUB_CALLS" "$T_OUT" "$T_ERR"; then fail "$engine runtime leaked a credential"; else pass "$engine credentials stay out of arguments and output"; fi
done
rm -rf "$BACKUP_DIR"
run env STUB_RUNTIME_FAIL=1 "$script" --runtime --db mariadb
assert_rc 1 'runtime client failure stops before archive publication'
assert_eq 0 "$(archives)" 'runtime client failure leaves no published backup'
if grep -qF "$canary" "$T_OUT" "$T_ERR"; then fail 'runtime failure exposed the client diagnostic'; else pass 'runtime failure withholds the raw client diagnostic'; fi
assert_contains "$T_ERR" 'backup: mariadb dump failed' 'runtime failure names the failing step'

finish
