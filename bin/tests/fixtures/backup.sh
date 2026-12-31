# shellcheck shell=bash
# The stand of backup.test.sh and backup-retention.test.sh (#2793): bin/backup.sh with a docker stub (no server), its settings and the stand-ins for
# df, date and php (backend/bin/media-lock.php, mail-lock.php and erasure-list-check.php). Sourced after lib.sh.
script="$T_ROOT/bin/backup.sh"
# The host-backup cases below model local dev (media inside the checkout); staging and production use --container.
export DOCKER_MODE=dev STUB_LIVE="$T_DIR" STUB_PATH=var/data/basic.sqlite
mkdir -p "$T_DIR/stubs" "$T_DIR/media/public/2026" "$T_DIR/media/protected" "$T_DIR/media/private/original"
echo public-file > "$T_DIR/media/public/2026/a.txt"
echo original-file > "$T_DIR/media/private/original/o.bin"
mkdir -p -m 700 "$T_DIR/media/contact-attachments"
echo attachment-file > "$T_DIR/media/contact-attachments/01890000-0000-7000-8000-0000000000a1"
canary="synthetic-backup-$RANDOM-$RANDOM"
printf 'APP_NAME=bkptest\nDB=mariadb\nDB_ROOT_PASSWORD=%s\nPG_PASSWORD=%s\n' "$canary" "$canary" > "$T_DIR/env"
export TEST_VOLUME="$T_DIR/backend/var/data"
mkdir -p "$TEST_VOLUME"
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf 'docker %s\n' "$*" >> "$STUB_CALLS"
# Model the running service separately from a fresh Compose run.
case "$*" in
  exec*'php -r '*'getenv("SQLITE_PATH")'*)
    [ -z "${STUB_EXEC_RC:-}" ] || exit "$STUB_EXEC_RC"
    cd "$STUB_LIVE/backend" || exit 1
    export SQLITE_PATH="$STUB_PATH"
    exec php -r "${!#}" ;;
  exec*'bash bin/backup.sh --runtime --db sqlite'*)
    export APP_NAME=bkptest DOCKER_LIST_ROOT="$STUB_LIVE" SQLITE_PATH="$STUB_PATH"
    while [ "$1" != --runtime ]; do shift; done
    exec bash "$T_ROOT/bin/backup.sh" "$@" ;;
  compose*' run --rm --no-deps -T php '*)
    if [ "$DB" = sqlite ]; then
      cd "${STUB_NEW:-$STUB_LIVE}/backend" || exit 1
      export SQLITE_PATH="${SQLITE_PATH:-$(sed -n 's/^SQLITE_PATH=//p' "$DOCKER_ENV_FILE")}"
      case "$*" in
        *'getenv("SQLITE_PATH")'*) exec php -r "${!#}" ;;
        *doctrine:migrations:migrate*) exec php -r '(new SQLite3(getenv("SQLITE_PATH")))->exec("PRAGMA user_version=9");' ;;
        *messenger:setup-transports*) exit 0 ;;
      esac
    fi ;;
esac
case "$1 $2 $3 $4 $5 $7" in
  'exec -i '*'_php php -r /var/www/html/backend/var/data')
    exec php -r "$6" "$TEST_VOLUME" "${@:8}" ;;
esac
case "$1" in
  inspect) [ "${STUB_INSPECT_FAIL:-0}" = 0 ] || exit 1; [ "${STUB_DOWN:-0}" = 0 ] && echo true || echo false; exit 0 ;;
  exec) shift; shift; shift   # exec -i <container>
    [ -z "${STUB_EXEC_RC:-}" ] || { echo 'docker: exec failed' >&2; exit "$STUB_EXEC_RC"; }
    case "$*" in *'bash bin/backup.sh --runtime'*)
      echo 'backup: schema and base data verified'
      echo 'backup: wrote /x/bkptest-backup-20270115T031500Z-mariadb.tar.gz (1 bytes, 1 files, migration Version3)'
      [ -z "${STUB_BACKUP_DAMAGED:-}" ] || echo "backup: damaged lists: $STUB_BACKUP_DAMAGED" ;;
    esac ;;
esac
# STUB_DUMP_BIG: 3 MiB more, then the bytes that lie on the disk by now
if [[ "${STUB_SETUP:-}" = worker && "$*" = *'MAX(version)'* ]]; then printf '0\t\n'; exit 0; fi
big_dump() { [ -z "${STUB_DUMP_BIG:-}" ] || { head -c 3145728 /dev/zero | tr '\0' '\n'; cat "$BACKUP_DIR"/.work.*/stage/db/* | wc -c > "$STUB_CALLS.written"; }; }
case "$*" in
  *"NOT IN ('messenger_messages','lock_keys'"*) if [ "${STUB_SETUP:-}" = worker ]; then echo 0; else echo 5; fi; exit 0 ;;
  *"='operators'"*|*"='settings'"*|*"='app_user'"*|*"='customer'"*|*"='newsletter_subscriber'"*) echo 1; exit 0 ;;
  *'SELECT CASE WHEN EXISTS'*) if [ "${STUB_SETUP:-}" = interrupted ]; then echo 0; else echo 1; fi; exit 0 ;;
  'sh -c if grep -F newsletter-withdrawals.jsonl '*/FilesystemNewsletterErasureLedger.php)
    [ -z "${STUB_WRITER_RC:-}" ] || exit "$STUB_WRITER_RC"
    exec sh -c "$3" sh "${STUB_LEDGER:-$T_ROOT/${5#/var/www/html/}}" ;;
  *backup-schema.php*) cat >/dev/null || exit 1; echo "${STUB_SCHEMA:-complete}"; exit 0 ;;
  *'table_name IS NOT NULL'*|*'table_schema NOT IN'*|*'name IS NOT NULL'*) echo 5; exit 0 ;;
  *'JSON_ARRAY('*|*'json_build_array('*|*'json_array('*) echo catalogue; exit 0 ;;
  *Version20261105000100*) echo 0; exit 0 ;;
  *'FROM operators'*) echo 1; exit 0 ;;
  'php /var/www/html/backend/bin/erasure-list-check.php '*) exec "$LIST_CHECK" "$3" ;;
  *media-lock.php*|*mail-lock.php*)
    [ "${STUB_LOCK_FAIL:-0}" = 0 ] || { echo unavailable; exit 1; }
    echo locked
    [ "${STUB_LOCK_EXPIRE:-0}" = 0 ] || exit 0
    if [ -n "${STUB_LOCK_UNTIL:-}" ]; then while [ ! -e "$STUB_LOCK_UNTIL.expired" ]; do sleep 0.1; done; exit 0; fi
    read -r release; find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 \( -name '.work.*' -o -name '.part.*' \) >> "$STUB_CALLS.at-unlock"; exit 0 ;;
  # The storages of the container are the ones of this host, or with STUB_ELSEWHERE a folder of its own.
  'mktemp /var/www/html/backend/var/media/'*) mktemp "${STUB_ELSEWHERE:-$MEDIA_VOLUME_PATH}/.backup.XXXXXX" ;;
  'mktemp /var/www/html/backend/var/mail/'*) mktemp "$MAIL_VOLUME_PATH/.backup.XXXXXX" ;;
  'rm -f '*/.backup.*) exec "$@" ;;
  *contact_deletion*|*636f6e746163745f64656c6574696f6e*) echo "${STUB_MAIL_SCHEMA:-1}" ;;
  *'probe()'*) echo "${STUB_SQLITE_FILE:-present}" ;;
  *'wc -c < "$1"'*) echo "${STUB_SQLITE_SIZE-4096}" ;;
  *mariadb-dump*)
    [ "${STUB_DUMP_FAIL:-0}" = 0 ] || exit 1
    [ "${STUB_DUMP_EMPTY:-0}" = 0 ] || exit 0
    if [ "${STUB_DUMP_BAD:-0}" != 0 ]; then echo 'not a dump'; exit 0; fi
    printf -- '/*M!999999\\- enable the sandbox mode */\n-- MariaDB dump 10.19\nCREATE TABLE t (a int);\n'; big_dump
    printf -- '-- Dump completed on 2026-11-04\n'; echo ended >> "$STUB_CALLS.ended" ;;
  *'mariadb --user'*)
    case "${STUB_META:-}" in
      missing) echo "ERROR 1146 (42S02): Table 'basic.doctrine_migration_versions' doesn't exist" >&2; exit 1 ;;
      error) echo 'ERROR 2002: lost connection' >&2; exit 1 ;;
    esac
    printf '3\tDoctrineMigrations\\Version3\n' ;;
  *pg_dump*) printf 'PGDMP-synthetic'; big_dump; echo ended >> "$STUB_CALLS.ended" ;;
  *pg_restore*) cat > /dev/null; [ "${STUB_RESTORE_FAIL:-0}" = 0 ] ;;
  *psql*) printf '2\tDoctrineMigrations\\Version2\n' ;;
esac
SH
chmod +x "$T_DIR/stubs/docker"
export LIST_CHECK="$T_ROOT/bin/tests/fixtures/list-check.sh"
export PATH="$T_DIR/stubs:$PATH" STUB_CALLS="$T_DIR/calls" DOCKER_ENV_FILE="$T_DIR/env" BACKUP_DIR="$T_DIR/backups" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" APP_VERSION=1.2.3 APP_COMMIT=abcdef123456 APP_CONTENT_MODEL=v4 APP_MODULES_AVAILABLE=records
# The archive time stamp can be pinned (STUB_FIXED_STAMP) so a case never depends on wall-clock seconds. STUB_CLOCK: so many seconds is this clock ahead.
cat > "$T_DIR/stubs/date" <<'SH'
#!/bin/bash
case "$*" in *%Y%m%dT%H%M%SZ*) [ -z "${STUB_FIXED_STAMP:-}" ] || { echo "$STUB_FIXED_STAMP"; exit 0; } ;; esac
if [ -n "${STUB_CLOCK:-}" ] && [ "$1 $#" = '-u 2' ]; then
  now=$(($(/bin/date +%s) + STUB_CLOCK)); /bin/date -u -d "@$now" "$2" 2>/dev/null || /bin/date -u -r "$now" "$2"; exit
fi
exec /bin/date "$@"
SH
chmod +x "$T_DIR/stubs/date"
: > "$STUB_CALLS"
mkdir -p "$MAIL_VOLUME_PATH/2026/11"
printf '{"id":"018f0000-0000-7000-8000-000000000001","at":"2026-11-01T10:00:00+00:00"}\n' > "$MAIL_VOLUME_PATH/newsletter-erasures.jsonl"
printf 'synthetic MIME bytes\n' > "$MAIL_VOLUME_PATH/2026/11/business.eml"
printf '{"subject":"Synthetic","sha256":"synthetic-fixture"}\n' > "$MAIL_VOLUME_PATH/2026/11/business.eml.json"
printf 'not backup content\n' > "$MAIL_VOLUME_PATH/.snapshot.lock"
real_php=$(command -v php); export BACKUP_TEST_PHP="$real_php"
cat > "$T_DIR/stubs/php" <<'SH'
#!/bin/bash
case "$1" in
  *backup-schema.php)
    # Only the synthetic server clients send this catalogue. Tiny SQLite fixtures lack the release schema.
    awk 'END {print (NR == 1 && $0 == "catalogue" ? "complete" : "incomplete")}'; exit ;;
esac
case "$1" in *media-lock.php|*mail-lock.php) echo locked; read -r release; exit 0 ;; *erasure-list-check.php) exec "$LIST_CHECK" "$2" ;; esac
exec "$BACKUP_TEST_PHP" "$@"
SH
chmod +x "$T_DIR/stubs/php"
archives() { ls "$BACKUP_DIR" 2>/dev/null | grep -c '^bkptest-backup-.*\.tar\.gz$'; }
final_archive() { ls "$BACKUP_DIR"/bkptest-backup-*.tar.gz 2>/dev/null | tail -n 1; }

# STUB_DF names the free KiB per call; without it the real df answers.
cat > "$T_DIR/stubs/df" <<'SH'
#!/bin/bash
[ -n "${STUB_DF:-}" ] || exec /bin/df "$@"
echo x >> "$STUB_CALLS.df"
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/test 1 1 %s 50%% /\n' "$(echo "$STUB_DF" | cut -d' ' -f"$(grep -c x "$STUB_CALLS.df")")"
SH
chmod +x "$T_DIR/stubs/df"

copy_backup_writer() {
  local writer=backend/src/Core/Newsletter/Infrastructure/Retention/FilesystemNewsletterErasureLedger.php
  mkdir -p "$1/${writer%/*}" && cp "$T_ROOT/$writer" "$1/$writer"
}
copy_backup_writer "$T_DIR" || exit 1
