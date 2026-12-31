#!/bin/bash
# A valid dump of a fresh database is no recovery point. Use the operator commands and real encryption.
set -u
. "$(dirname "$0")/lib.sh"
needs_php sodium zlib SQLite3
. "$T_ROOT/bin/tests/fixtures/backup-copy.sh"
: "${record:?}" "${script:?}" "${target:?}" "${conf:?}" "${backups:?}"
run "$script" keygen "$T_DIR/test.key"
assert_rc 0 'the operator generates a test key'
write_conf "$target" "$(sed -n 's/^BACKUP_PUBLIC_KEY=//p' "$T_OUT")"
echo acme-prod > "$target/.backup-target"
snapshot() {
  run env DOCKER_ENV_FILE="$conf" BACKUP_DIR="$backups" BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" "$T_ROOT/bin/backup.sh"
  assert_rc 0 'the local snapshot is valid'
}
php -r '$d=new SQLite3($argv[1]);$d->exec("VACUUM");' "$T_DIR/app.sqlite"
snapshot
assert_contains "$T_OUT" 'migration none' 'control: no migrations have run'
assert_contains "$T_OUT" 'backup: database has no tables' 'only a verified empty database permits deferred publication'
host copy
assert_rc 1 'the installation snapshot cannot become a recovery copy'
assert_contains "$T_ERR" 'installation snapshot' 'the operator learns why'
host check --read
assert_rc 1 'the empty installation cannot pass the full check'
assert_eq 0 "$(copies)" 'no empty copy was published'
# Migrate and seed, take the next snapshot, then recover with only the first published file.
sleep 1
php -r '$d=new SQLite3($argv[1]);$d->enableExceptions(true);
$d->exec("CREATE TABLE doctrine_migration_versions(version TEXT); INSERT INTO doctrine_migration_versions VALUES (\x27Version1\x27);
CREATE TABLE operators(id INTEGER); CREATE TABLE settings(id INTEGER, site_name TEXT); CREATE TABLE app_user(id,version,registered_at,registration_expired,email,display_name,password_hash,profiles,status,prior_status,deactivated_from,locale,security_version,created_at,last_login_at,locale_chosen_at); CREATE TABLE mail_intent(status TEXT)");' "$T_DIR/app.sqlite"
snapshot
assert_contains "$T_OUT" 'backup: no installation yet' 'initial migration may continue'
assert_contains "$T_OUT" 'backup: recovery unverified' 'a local snapshot is not a recovery point'
assert_contains "$T_OUT" 'removes nothing, because recovery was not verified' 'a regular unverified snapshot skips retention'
run env APP_NAME=acme-prod BACKUP_DIR="$T_DIR/fixture-backups" BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" "$T_ROOT/bin/backup.sh" --runtime --db sqlite --result-file "$T_DIR/result"
assert_rc 1 'fixtures cannot consume an unverified snapshot'
[ ! -e "$T_DIR/result" ] && pass 'no result path for fixtures' || fail 'unverified fixture backup'
host copy
assert_rc 1 'migrations without base data cannot earn a receipt'
assert_contains "$T_ERR" 'installation snapshot' 'an interrupted installation is explained'
assert_eq 0 "$(copies)" 'the unseeded database stays local'
sleep 1
php -r '$d=new SQLite3($argv[1]);$d->enableExceptions(true);
$d->exec("DROP TABLE mail_intent; INSERT INTO operators VALUES (1); INSERT INTO settings VALUES (1, \x27Installed\x27)");' "$T_DIR/app.sqlite"
for missing in mail_intent staff_columns; do
  snapshot
  assert_not_contains "$T_OUT" 'backup: database has no tables' 'an incomplete installation is not empty'
  host copy
  assert_rc 1 "missing $missing prevents publication"
  assert_eq 0 "$(copies)" "no receipt for missing $missing"
  php -r '$d=new SQLite3($argv[1]);$d->enableExceptions(true);
  $d->exec($argv[2]==="mail_intent" ? "CREATE TABLE mail_intent(status TEXT); DROP TABLE app_user; CREATE TABLE app_user(email TEXT)" :
    "DROP TABLE app_user; CREATE TABLE app_user(id,version,registered_at,registration_expired,email,display_name,password_hash,profiles,status,prior_status,deactivated_from,locale,security_version,created_at,last_login_at,locale_chosen_at)");' "$T_DIR/app.sqlite" "$missing"
  sleep 1
done
snapshot
host copy
assert_rc 1 'the former two column settings fixture cannot earn a receipt'
# The tooling job has no Composer packages. It still exercises the entire transport and
# receipt protocol with a schema double. BackupSchemaTest uses each migrated backend engine.
if [ -f "$T_ROOT/backend/vendor/autoload.php" ] && php -r 'exit(PHP_VERSION_ID >= 80500 ? 0 : 1);'; then
  away "$T_DIR/app.sqlite"
  for command in doctrine:migrations:migrate messenger:setup-transports app:seed; do
    run env TMPDIR="$T_DIR" APP_ENV=test DB=sqlite DATABASE_URL="sqlite:///$T_DIR/app.sqlite" php "$T_ROOT/backend/bin/console" "$command" --no-interaction
    assert_rc 0 "real SQLite $command"
    [ "$T_RC" = 0 ] || finish
  done
else
  echo '  Transport only: the migrated SQLite case requires the backend dependencies'
  php -r '$d=new SQLite3($argv[1]);$d->enableExceptions(true);
    $d->exec("ALTER TABLE settings ADD timezone TEXT; CREATE TABLE mail_content_erasure(id TEXT)");' "$T_DIR/app.sqlite" || exit 1
  export STUB_SCHEMA=transport
fi
cp "$T_DIR/app.sqlite" "$T_DIR/seeded"
# Exercise the exact result contract used by make fixtures on a seeded development installation.
run env APP_NAME=acme-prod BACKUP_DIR="$T_DIR/fixture-backups" BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" "$T_ROOT/bin/backup.sh" --runtime --db sqlite --result-file "$T_DIR/result"
assert_rc 0 'fixtures can retry after migration and seeding'
assert_contains "$T_OUT" 'removes nothing during a fixture import' 'a direct runtime fixture backup also protects earlier archives'
assert_file "$(cat "$T_DIR/result")" 'the result points to the new archive'
if [ "${STUB_SCHEMA:-}" != transport ]; then
  # Only the recorded prefix matters before an upgrade. Extra tables left by a newer release are allowed.
  php -r '$d=new SQLite3($argv[1]);$d->enableExceptions(true);
    $d->exec("DELETE FROM doctrine_migration_versions WHERE version=(SELECT MAX(version) FROM doctrine_migration_versions)");' "$T_DIR/app.sqlite"
  sleep 1
  snapshot
  assert_contains "$T_OUT" 'backup: schema and base data verified' 'a supported previous release can take its pre-migration backup'
  cp "$T_DIR/seeded" "$T_DIR/app.sqlite"
fi
for damage in 'DROP TABLE mail_content_erasure' 'ALTER TABLE settings RENAME COLUMN timezone TO missing'; do
  sleep 1
  php -r '$d=new SQLite3($argv[1]);$d->enableExceptions(true);$d->exec($argv[2]);' "$T_DIR/app.sqlite" "$damage" || exit 1
  snapshot
  host copy
  assert_rc 1 "no publication after $damage"
  host check --read
  assert_rc 1 "no usable copy after $damage"
  assert_eq 0 "$(copies)" "no copy after $damage"
  [ ! -e "$T_DIR/.backup-ready" ] && pass 'no readiness receipt' || fail 'incomplete schema earned a receipt'
  cp "$T_DIR/seeded" "$T_DIR/app.sqlite"
done
[ "$T_FAILED" = 0 ] || finish
sleep 1
snapshot
host copy
assert_rc 0 'the seeded database can be copied'
assert_eq 1 "$(copies)" 'only the recovery copy is published'
host check --read
assert_rc 0 'the recovery copy passes a full read'
# Interrupt an upgrade just after upload. The still active v3.10.0 reader requires this vocabulary.
run awk '$1 == "copy" && !(NF == 9 && $9 == "whole" || NF > 9 && $9 == "damaged") {exit 1}' "$record"
assert_rc 0 'the previous release still accepts the register after upload'
copy="$target/$(newest_copy)"
sum=$(shasum -a 256 < "$copy" | cut -d' ' -f1)
mv "$backups" "$T_DIR/offline"
away "$T_DIR/app.sqlite"
run "$script" restore "$copy" --key "$T_DIR/test.key" --sha256 "$sum" -- --target acme-drill
assert_rc 0 'the encrypted copy opens without the original'
mkdir "$T_DIR/empty"
tar -xzf "$T_DIR/restored.tar.gz" -C "$T_DIR/empty"
run php -r '$d=new SQLite3($argv[1],SQLITE3_OPEN_READONLY);$d->enableExceptions(true);
echo $d->querySingle("SELECT MAX(version) FROM doctrine_migration_versions")," ",
$d->querySingle("SELECT site_name FROM settings")," ",$d->querySingle("SELECT COUNT(*) FROM app_user");' "$T_DIR/empty/db/database.sqlite"
assert_rc 0 'the extracted database opens in an empty directory'
expected=$(php -r '$d=new SQLite3($argv[1],SQLITE3_OPEN_READONLY);echo $d->querySingle("SELECT MAX(version) FROM doctrine_migration_versions")," ",$d->querySingle("SELECT site_name FROM settings")," 0";' "$T_DIR/seeded")
assert_eq "$expected" "$(cat "$T_OUT")" 'migration, base data and staff table survived'
if [ "${STUB_SCHEMA:-}" != transport ]; then
  restored() {
    env TMPDIR="$T_DIR" APP_ENV=test DB=sqlite DATABASE_URL="sqlite:///$T_DIR/empty/db/database.sqlite" php "$T_ROOT/backend/bin/console" "$@" --no-interaction >/dev/null
  }
  run restored app:mail:drain-erasures
  assert_rc 0 'the restored schema supports mandatory erasure recovery'
  run restored app:admin:create restore-check@example.test
  assert_rc 0 'account creation loads the restored site settings'
fi
assert_eq -rw------- "$(ls -l "$T_DIR/.backup-ready" | cut -c1-10)" 'the readiness proof stays private'
cut -d' ' -f2- "$T_DIR/.backup-ready" > "$T_DIR/.backup-ready.old"
mv "$T_DIR/.backup-ready.old" "$T_DIR/.backup-ready"
chmod 600 "$T_DIR/.backup-ready"
host check
assert_rc 1 'a legacy record cannot vouch for migration metadata'
assert_contains "$T_ERR" 'trial restore' 'an unknown older schema needs a trial restore'
away "$T_DIR/.backup-ready"
host check
assert_rc 1 'a missing receipt still fails'
assert_contains "$T_ERR" 'bin/backup.sh --container && bin/backup-copy.sh copy' 'the operator knows to refresh the copy'
mv "$T_DIR/offline" "$backups"
host copy
assert_rc 0 'the same archive can be verified again after an upgrade'
assert_eq 2 "$(copies)" 'the legacy copy stays beside the new one'
host check
assert_rc 0 'the replacement passes the quick check'
run awk 'NR == 1 {first = $2} $1 == "copy" && $9 == "whole" {n++} END {exit !(n == 2 && first == expected && $1 == "end")}' expected="${copy##*/}" "$record"
assert_rc 0 'interruption before activation leaves both the previous and new records readable by v3.10.0'
# A proof beside the old record cannot qualify a different encrypted copy of the same archive.
sed -n '1p; $p' "$record" > "$T_DIR/old-only"
cat "$T_DIR/old-only" > "$record"
host check --read
assert_rc 1 'a proof for the replacement does not transfer to the earlier copy'
host copy
assert_rc 0 'retry after an older writer updates the register works'
host copy
assert_rc 0 'another retry reuses the verified copy'
assert_eq 3 "$(copies)" 'only one replacement is necessary after the interruption'
assert_eq 1 "$(wc -l < "$T_DIR/.backup-ready" | tr -d ' ')" 'receipts without registered copies are dropped'
# The runtime clients stand in for the two servers. Exercise the same archive, seal and copy commands.
for client in mariadb mariadb-dump psql pg_dump pg_restore; do
  cat > "$T_DIR/stubs/$client" <<'SH'
#!/bin/bash
case "${0##*/}" in
  mariadb-dump) printf -- '-- MariaDB dump\nCREATE TABLE t(id INT);\n-- Dump completed\n' ;;
  pg_dump) printf 'PGDMP-test' ;;
  pg_restore) cat >/dev/null ;;
  *) case "$*" in
    *"table_schema=DATABASE() AND table_name NOT IN ('messenger_messages','lock_keys','doctrine_migration_versions')")
      [ "${FAIL_INITIAL:-0}" = 0 ] || exit 1
      echo "$TABLES" ;;
    *"table_schema=DATABASE() AND table_name IS NOT NULL"*|*"table_schema NOT IN ('pg_catalog','information_schema')"*) echo "$TABLES" ;;
    *"c.table_schema=$CATALOG AND t.table_type='BASE TABLE'"*)
      [ -z "${MIGRATION_MARK:-}" ] || touch "$MIGRATION_MARK"
      echo catalogue ;;
    *Version20261105000100*) echo 0 ;;
    *'COUNT(*) FROM operators'*'settings WHERE id = 1 AND LENGTH(site_name) > 0'*) echo "$SEEDED" ;;
    *"='operators'"*|*"='settings'"*|*"='app_user'"*|*"='customer'"*|*"='newsletter_subscriber'"*) echo 1 ;;
    *'SELECT CASE WHEN EXISTS'*) echo "$SEEDED" ;;
    *contact_deletion*) echo 0 ;;
    *'MAX(version)'*)
      [ ! -f "${MIGRATION_MARK:-}" ] || { printf '2\tVersion2\n'; exit 0; }
      [ "$TABLES" != 0 ] || { printf '0\t\n'; exit 0; }; printf '1\tVersion1\n' ;;
    *) exit 1 ;;
  esac ;;
esac
SH
  chmod +x "$T_DIR/stubs/$client"
done
for engine in mariadb postgres; do
  case "$engine" in mariadb) catalog='DATABASE()' ;; postgres) catalog='current_schema()' ;; esac
  if [ "$engine" = mariadb ]; then
    away "$backups"
    run env FAIL_INITIAL=1 STUB_SCHEMA=1 APP_NAME=acme-prod DB_NAME=fixture CATALOG="$catalog" TABLES=0 SEEDED=0 BACKUP_DIR="$backups" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" "$T_ROOT/bin/backup.sh" --runtime --db "$engine"
    assert_rc 1 'mariadb: a failed initial table count stops the backup'
    assert_contains "$T_ERR" 'cannot check for an initial installation' 'mariadb: the failed read is explained'
    assert_not_contains "$T_OUT" 'backup: wrote' 'mariadb: no snapshot reported after a failed read'
  fi
  for state in empty migrated seeded; do
    tables=5 seeded=0
    case "$state" in empty) tables=0 ;; seeded) seeded=1 ;; esac
    away "$backups"
    before=$(copies)
    run env STUB_SCHEMA=1 APP_NAME=acme-prod DB_NAME=fixture CATALOG="$catalog" TABLES="$tables" SEEDED="$seeded" BACKUP_DIR="$backups" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" "$T_ROOT/bin/backup.sh" --runtime --db "$engine"
    assert_rc 0 "$engine: a local snapshot exists with seeded=$seeded"
    if [ "$state" = empty ]; then
      assert_contains "$T_OUT" 'backup: database has no tables' "$engine: the empty server is recognised"
    else
      assert_not_contains "$T_OUT" 'backup: database has no tables' "$engine: tables require protection"
    fi
    host copy
    assert_rc "$((1 - seeded))" "$engine: only the seeded snapshot qualifies"
    assert_eq "$((before + seeded))" "$(copies)" "$engine: publication follows readiness"
    if [ "$seeded" = 0 ]; then
      assert_contains "$T_ERR" 'installation snapshot' "$engine: a missing seed explains the refusal"
    fi
  done
  # A migration outside the stack lock can invalidate the catalogue before the dump starts.
  away "$backups"
  mark="$T_DIR/$engine-migrated"
  run env MIGRATION_MARK="$mark" STUB_SCHEMA=1 APP_NAME=acme-prod DB_NAME=fixture CATALOG="$catalog" TABLES=5 SEEDED=1 BACKUP_DIR="$backups" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" "$T_ROOT/bin/backup.sh" --runtime --db "$engine"
  assert_rc 1 "$engine: a migration during the readiness check stops the backup"
  assert_contains "$T_ERR" 'migration state changed' "$engine: the operator knows to retry"
  assert_not_contains "$T_OUT" 'backup: wrote' "$engine: no archive reported with stale readiness"
done
finish
