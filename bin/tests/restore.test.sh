#!/bin/bash
# bin/restore.sh with a docker stub (no server): arguments, identity of the target, manifest verification, refusal of a non-empty target.
set -u
. "$(dirname "$0")/lib.sh"
script="$T_ROOT/bin/restore.sh"
mkdir -p "$T_DIR/stubs"
printf 'APP_NAME=rtest\nDB=mariadb\n' > "$T_DIR/env"
printf 'APP_NAME=other\nDB=mariadb\n' > "$T_DIR/env-other"
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf 'docker %s\n' "$*" >> "$STUB_CALLS"
case "$1" in
  volume)
    case "$2" in
      ls) echo rtest_media ;;
      inspect) other=''
        [ -z "${STUB_OTHER_DEV:-}" ] || other=',{"Name":"basic_media","Driver":"local","Labels":{"com.docker.compose.project":"basic"},"Options":{"device":"'$STUB_OTHER_DEV'"}}'
        echo '[{"Name":"rtest_media","Driver":"local","Labels":{"com.docker.compose.project":"rtest"},"Options":{"device":"'$STUB_DEV'"}}'"$other"']' ;;
    esac ;;
  inspect)
    case "$*" in
      *Mounts*) if [ "${STUB_BIND:-0}" = 1 ]; then echo '[{"Type":"bind","Source":"/x","Destination":"/var/www/html/backend/var/media"}]'
        elif [ "${STUB_ANCESTOR:-0}" = 1 ]; then echo '[{"Type":"bind","Source":"/x","Destination":"/var/www/html/backend/var"}]'
        elif [ "${STUB_DEEPER:-0}" = 1 ]; then echo '[{"Type":"bind","Source":"/x","Destination":"/var/www/html/backend/var/media/public/2026"}]'
        else echo '[{"Type":"volume","Name":"rtest_media","Destination":"/var/www/html/backend/var/media"}]'; fi ;;
      *IPAddress*) echo '10.0.0.5 ' ;;
      *Labels*) echo "${STUB_LABEL:-rtest}" ;;
      *_worker) case "${STUB_WORKER:-absent}" in
          running) echo true ;;
          docker29) echo 'error: no such object: rtest_worker' >&2; exit 1 ;;
          nodaemon) echo 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock: dial unix /var/run/docker.sock: connect: no such file or directory' >&2; exit 1 ;;
          *) echo 'Error: No such object: x' >&2; exit 1 ;;
        esac ;;
      *_scheduler) echo 'Error: No such object: x' >&2; exit 1 ;;
      *_media-worker) if [ "${STUB_MEDIA_WORKER:-absent}" = running ]; then echo true; else echo 'Error: No such object: x' >&2; exit 1; fi ;;
      *) echo true ;;
    esac ;;
  exec)
    case "$*" in
      *media-lock.php*|*mail-lock.php*) echo locked; read -r release; exit 0 ;;
      *'printenv DB_NAME'*|*'printenv PG_NAME'*) echo "${STUB_APP_DB-basic}" ;;
      *'printenv PG_HOST'*) echo postgres ;;
      *'printenv SQLITE_PATH'*) echo var/data/basic.sqlite ;;
      *'printenv DB_HOST'*) echo mariadb ;;
      *'printenv MARIADB_DATABASE'*|*'printenv POSTGRES_DB'*) [ -n "${STUB_APP_DB-basic}" ] || exit 1; echo basic ;;
      *'printenv DB'*) echo "${STUB_ENGINE:-mariadb}" ;;
      *'getent hosts'*) echo "${STUB_APP_IP:-10.0.0.5} mariadb" ;;
      *'for helper in media mail'*) exit 0 ;;
      *'bin/console list --raw'*) echo 'app:admin:create
app:contact:validate-deletions
app:contact:replay-deletions
app:contact:reconcile-deletions
app:account:replay-erasures
app:mail:drain-erasures
app:newsletter:replay-erasures
doctrine:migrations:migrate
app:newsletter:hold-recovery'; exit 0 ;;
      *'bin/console help '*) exit 0 ;;
      *'app:admin:create'*) echo CREATED >> "$STUB_CALLS"; touch "$STUB_CALLS.account" ;;
      *'DELETE FROM app_user'*) rm -f "$STUB_CALLS.account" ;;
      *'FROM app_user WHERE email'*) if [ -f "$STUB_CALLS.account" ]; then echo 1; else echo 0; fi ;;
      *'probe()'*) echo absent ;;
      *'cd -P "$1" && pwd -P'*) echo /var/www/html/backend/var ;;
      *"table_name = '"*|*"pg_table_is_visible(oid) AND relname = '"*|*"sqlite_master WHERE type = 'table' AND name = '"*)
        # Legacy archives gain these stores only in the target migrations.
        if [ -n "${STUB_LEGACY:-}" ] && ! grep -q '^UPGRADED$' "$STUB_CALLS"; then echo 0
        else echo "${STUB_PRESENT:-1}"; fi ;;
      *'DELETE FROM remember_device') exit "${STUB_CLEAR_RC:-0}" ;;
      *'SELECT COUNT(*) FROM customer_session') echo "${STUB_REMAINING:-0}" ;;
      *information_schema*) echo "${STUB_TABLES:-0}" ;;
      *'SELECT DATABASE()'*) echo basic ;;
      *'--user=root'|*'PRAGMA integrity_check'*) echo RESTORE >> "$STUB_CALLS" ;;
      *'exec mariadb-check '*) exit "${STUB_ANALYZE_RC:-0}" ;;
      *'exec pg_restore '*) echo RESTORE >> "$STUB_CALLS"; exit "${STUB_IMPORT_RC:-0}" ;;
      *'exec psql '*' sh ANALYZE') exit "${STUB_ANALYZE_RC:-0}" ;;
      *doctrine:migrations:migrate*) echo UPGRADED >> "$STUB_CALLS" ;;
      *app:newsletter:replay-erasures-and-withdrawals*)
        [ -z "${STUB_LEGACY:-}" ] || grep -q '^UPGRADED$' "$STUB_CALLS" || exit 1
        echo REPLAYED >> "$STUB_CALLS" ;;
      *'MAX(version)'*) printf '1\t%s\n' "${STUB_VERSION:-${STUB_LEGACY:-V1}}" ;;
      *'FROM operators'*) echo 1 ;;
      *'SELECT site_name'*) echo basic ;;
      *'Version20261114103600'*|*'SELECT COUNT(*) FROM newsletter_subscriber') echo "${STUB_SUBSCRIBERS:-0}" ;;
      *'SELECT COUNT('*) echo 0 ;;
      *'REQUEST_URI=/api/forms/token'*) echo '{}' ;;
      *'REQUEST_URI=/api/login'*) printf 'Set-Cookie: synthetic=session; Secure\n\n'; jq -c '{email, profiles:["ROLE_ADMIN"]}' ;;
      *'REQUEST_URI=/api/logout'*) echo 'Status: 204' ;;
    esac ;;
esac
# With -i the real client forwards all of its input, whether the command in the container wants it or not.
[ "${STUB_FORWARD:-0}" = 0 ] || [ "$1 ${2:-}" != 'exec -i' ] || cat > /dev/null
exit 0
SH
chmod +x "$T_DIR/stubs/docker"
mkdir -p "$T_DIR/m" "$T_DIR/n/inner"; export STUB_DEV="$T_DIR/m"
export PATH="$T_DIR/stubs:$PATH" STUB_CALLS="$T_DIR/calls" DOCKER_ENV_FILE="$T_DIR/env" RESTORE_WORK_DIR="$T_DIR/work"
: > "$STUB_CALLS"
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
# make_archive <name> [engine] [dump content] [tamper]: a backup.sh style archive for the selected engine.
make_archive() {
  local d="$T_DIR/a-$1" dump=${3:-$'-- MariaDB dump 10.19\nUSE `basic`;\n-- Dump completed on 2026-11-04\n'}
  local path=db/dump.sql
  case "${2:-mariadb}" in
    postgres) path=db/dump.pgc; dump=PGDMP ;;
    sqlite) path=db/database.sqlite; dump='SQLite format 3' ;;
  esac
  mkdir -p "$d/db"; printf '%s' "$dump" > "$d/$path"
  jq -n --arg cut "${5:-V1}" --arg p "$path" --arg e "${2:-mariadb}" --arg h "$(sha "$d/$path")" --argjson s "$(wc -c < "$d/$path" | tr -d ' ')" \
    '{generator:"basic bin/backup.sh",manifest_version:1,started_at:"2026-12-01T10:00:00Z",engine:$e,schema_version:1,doctrine_migration:$cut,files:[{path:$p,size:$s,sha256:$h}]}' > "$d/manifest.json"
  [ -z "${4:-}" ] || printf 'x' >> "$d/$path"
  tar -czf "$T_DIR/$1.tar.gz" -C "$d" manifest.json db
}
make_archive good; make_archive postgres postgres; make_archive tampered mariadb '' tamper
printf 'not a tar' > "$T_DIR/bad.tar.gz"
mkdir -p "$T_DIR/a-evil/db"; cp "$T_DIR/a-good/manifest.json" "$T_DIR/a-evil/"; cp "$T_DIR/a-good/db/dump.sql" "$T_DIR/a-evil/db/"
ln -s /etc/passwd "$T_DIR/a-evil/db/link"; tar -czf "$T_DIR/evil.tar.gz" -C "$T_DIR/a-evil" manifest.json db

run "$script"; assert_rc 2 'no arguments are refused'
run "$script" "$T_DIR/good.tar.gz"; assert_rc 2 'a missing --target is refused'
run "$script" "$T_DIR/good.tar.gz" --target; assert_rc 2 '--target needs a value'
run "$script" "$T_DIR/good.tar.gz" --target rtest --bogus; assert_rc 2 'an unknown option is refused'
run "$script" "$T_DIR/good.tar.gz" --target 'Bad Name'; assert_rc 2 'an invalid project name is refused'
run "$script" "$T_DIR/good.tar.gz" --target rtest --db oracle; assert_rc 2 'an unknown engine is refused'
run "$script" "$T_DIR/nothing.tar.gz" --target rtest; assert_rc 2 'a missing archive is refused'
run env -u DOCKER_ENV_FILE "$script" "$T_DIR/good.tar.gz" --target rtest; assert_rc 2 'the default .env is never a target'
run "$script" "$T_DIR/good.tar.gz" --target basic; assert_rc 2 'a --target that is not the APP_NAME of the env file is refused'
run env DOCKER_ENV_FILE="$T_DIR/env-other" "$script" "$T_DIR/good.tar.gz" --target rtest; assert_rc 2 'an env file of another project is refused'
run "$script" "$T_DIR/good.tar.gz" --target rtest --deletion-log archive-only --deletion-sha256 "$(printf '%064d' 0)" --account-ledger archive-only --newsletter-ledger archive-only
assert_rc 2 'the list of the archive together with a checksum of an export is refused'
assert_eq 0 "$(wc -l < "$STUB_CALLS" | tr -d ' ')" 'argument refusals touch no container'

run env STUB_LABEL=basic "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a container of another Compose project is refused'
assert_contains "$T_ERR" "belongs to project 'basic'" 'the foreign project is named'
run env STUB_WORKER=running "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a running worker is refused'
assert_contains "$T_ERR" 'rtest_worker is running' 'the worker is named'
run env STUB_MEDIA_WORKER=running "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a running media-worker is refused'
assert_contains "$T_ERR" 'rtest_media-worker is running' 'the media-worker is named'
assert_eq 0 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'nothing was restored so far'

for other in "$T_DIR/m" "$T_DIR/m/" "$T_DIR/./m" "$T_DIR" "$T_DIR/m/sub" ; do
  mkdir -p "$T_DIR/m/sub"
  run env STUB_OTHER_DEV="$other" "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
  assert_rc 1 "another volume binding $other (an alias or overlap) is refused"
  assert_contains "$T_ERR" 'not isolated' 'the overlap is named'
done
if [ "$(id -u)" != 0 ]; then
  mkdir -p "$T_DIR/closed/data"; chmod 000 "$T_DIR/closed"
  run env STUB_OTHER_DEV="$T_DIR/closed/data" "$script" "$T_DIR/good.tar.gz" --target rtest --account-ledger archive-only --newsletter-ledger archive-only
  assert_rc 1 'a volume directory that cannot be looked at is refused'
  assert_contains "$T_ERR" 'not certain that the target is isolated' 'because it is not certain that it lies elsewhere'
  chmod 700 "$T_DIR/closed"; chmod 000 "$T_DIR/env"
  run "$script" "$T_DIR/good.tar.gz" --target rtest --account-ledger archive-only --newsletter-ledger archive-only
  assert_rc 1 'an environment file that cannot be read is refused'
  assert_contains "$T_ERR" 'environment file cannot be read' 'and does not count as one without settings'
  chmod 600 "$T_DIR/env"
fi
ln -s "$T_DIR/m" "$T_DIR/link"
run env STUB_OTHER_DEV="$T_DIR/link" "$script" "$T_DIR/good.tar.gz" \
  --target rtest --account-ledger archive-only --newsletter-ledger archive-only
assert_rc 1 'a symlink to the same directory is refused'
run env STUB_ANCESTOR=1 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a bind mounted above the destinations is refused'
assert_contains "$T_ERR" 'bind mount on a restore destination' 'the ancestor bind is named'
run env STUB_DEEPER=1 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a bind mounted below a destination is refused'
run env STUB_BIND=1 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a bind mount in place of a project volume is refused'
run env STUB_APP_IP=10.9.9.9 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'php connecting to another database host is refused'
assert_contains "$T_ERR" 'not the database container' 'the mismatch is named'
run env STUB_APP_DB=other "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'php using another database name is refused'
run env STUB_APP_DB= "$script" "$T_DIR/good.tar.gz" --target rtest --account-ledger archive-only --newsletter-ledger archive-only
assert_rc 1 'nor do two names count as the same that nobody could read'
assert_contains "$T_ERR" 'php uses another database name' 'and the run says so'
assert_eq 0 "$(grep -c '^\(CREATED\|RESTORE\)' "$STUB_CALLS")" 'nothing was created or restored on a mismatch'
run "$script" "$T_DIR/bad.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only; assert_rc 1 'an unreadable archive is refused'
run "$script" "$T_DIR/postgres.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'an archive of another engine is refused'
assert_contains "$T_ERR" 'holds a postgres backup' 'the engine mismatch is named'
run "$script" "$T_DIR/tampered.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a changed file fails the manifest check'
assert_contains "$T_ERR" 'differs from the manifest' 'the manifest mismatch is named'
assert_eq 0 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'no refused archive was restored'
run "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --db sqlite \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'the engine option is checked against the archive'

run "$script" "$T_DIR/evil.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'an archive with a symbolic link is refused'
assert_contains "$T_ERR" 'neither a file nor a directory' 'the entry type is named'
run env STUB_TABLES=5 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a non-empty target database is refused'
assert_contains "$T_ERR" 'not empty (5 tables)' 'the refusal says why'
assert_eq 0 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'nothing is restored into a non-empty target'
: > "$T_DIR/empty-deletions.jsonl"
run env STUB_TABLES=0 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a version-1 archive also requires the latest deletion ledger'
assert_contains "$T_ERR" 'every backup requires --deletion-log' 'legacy recovery cannot silently bypass later deletions'
assert_not_contains "$T_ERR" 'WARNING --deletion-log' 'and the script never takes the list of the archive by itself'
assert_eq 0 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'missing legacy deletion evidence refuses before database writes'
run env STUB_TABLES=0 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --deletion-log "$T_DIR/empty-deletions.jsonl" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'an unsealed deletion file is refused'
assert_contains "$T_ERR" 'requires --deletion-sha256 from the locked source export' 'the refusal requires an independent trusted cutoff'
assert_eq 0 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'an unsealed input writes no database'
printf '%s\n' '{"id":"01952120-4589-7000-8000-000000000001","op":"01952120-4589-7000-8000-000000000011","at":"2031-03-03T09:00:00+00:00","state":"pending"}' '{"op":"01952120-4589-7000-8000-000000000011","state":"committed"}' > "$T_DIR/committed-deletions.jsonl"
run env STUB_TABLES=0 "$script" "$T_DIR/good.tar.gz" \
  --target rtest \
  --deletion-log "$T_DIR/committed-deletions.jsonl" \
  --deletion-sha256 "$(sha "$T_DIR/committed-deletions.jsonl")" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a version-1 archive cannot resurrect a confirmed later deletion'
assert_contains "$T_ERR" 'version-1 archive cannot safely replay committed deletions' 'the refusal explains the legacy-schema boundary'
assert_eq 0 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'legacy committed deletions refuse before database writes'
restore_archive() {
  : > "$STUB_CALLS"
  run env STUB_ENGINE="$1" STUB_IMPORT_RC="${2:-0}" STUB_ANALYZE_RC="${3:-0}" "$script" "$T_DIR/$1.tar.gz" \
    --target rtest --db "$1" \
    --deletion-log "$T_DIR/empty-deletions.jsonl" \
    --deletion-sha256 "$(sha "$T_DIR/empty-deletions.jsonl")" \
    --account-ledger archive-only --newsletter-ledger archive-only
}
assert_cleanup() {
  assert_eq 'RESTORE proof upgraded app_session customer_session remember_device ' "$(awk '
    /^RESTORE$/ {printf "RESTORE "}
    /DELETE FROM (app_session|customer_session|remember_device)$/ {printf "%s ", $NF}
    /MAX\(version\)/ {printf "proof "}
    /^UPGRADED$/ {printf "upgraded "}
  ' "$STUB_CALLS")" "$1 clears both sessions and remembered devices after upgrade"
}
for engine in mariadb sqlite; do
  make_archive "$engine" "$engine"
  restore_archive "$engine"
  assert_rc 0 "$engine restore succeeds"
  assert_cleanup "$engine"
  assert_contains "$T_OUT" $'restore: migration 1\tV1 equals the manifest' "$engine reports the migration proof used by the first backup drill"
  assert_contains "$STUB_CALLS" 'php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration' "$engine applies outstanding migrations"
  assert_eq 1 "$(grep -c '^RESTORE' "$STUB_CALLS")" "$engine reaches the restore"
  assert_eq 0 "$(grep -c ANALYZE "$STUB_CALLS")" "$engine skips PostgreSQL ANALYZE"
  if [ "$engine" = mariadb ]; then
    assert_eq 1 "$(grep -c 'exec mariadb-check .*--analyze' "$STUB_CALLS")" 'MariaDB refreshes the restored database once'
    assert_contains "$T_OUT" 'MariaDB table statistics refreshed' 'MariaDB refresh is reported'
  else
    assert_eq 0 "$(grep -c mariadb-check "$STUB_CALLS")" 'SQLite skips MariaDB statistics'
  fi
done

restore_archive mariadb 0 1
assert_rc 0 'MariaDB statistics failure preserves restore success'
assert_contains "$T_ERR" 'WARNING MariaDB statistics refresh failed' 'MariaDB refresh failure is a warning'
STUB_CLEAR_RC=1 restore_archive mariadb
assert_rc 1 'a failed device deletion stops recovery'
assert_not_contains "$STUB_CALLS" app:account:replay-erasures 'no replay after a failed deletion'
assert_not_contains "$STUB_CALLS" CREATED 'no sign-in proof after a failed deletion'
STUB_REMAINING=1 restore_archive sqlite
assert_rc 1 'a surviving session stops recovery'
assert_contains "$T_ERR" 'customer_session still holds' 'the restore names the affected store'
STUB_PRESENT=0 restore_archive mariadb
assert_rc 0 'an archive before the authentication stores still restores'

STUB_VERSION=other restore_archive sqlite
assert_rc 1 'a different imported migration stops restore'
assert_contains "$T_ERR" 'differs from the manifest' 'the migration mismatch is explained'
assert_not_contains "$STUB_CALLS" 'doctrine:migrations:migrate' 'an upgrade cannot mask a mismatch'
assert_not_contains "$STUB_CALLS" 'app:admin:create' 'no administrator is created after a mismatch'

STUB_WORKER=docker29 restore_archive mariadb
assert_rc 0 'Docker 29 names a missing worker in small letters, and it counts as absent'
assert_eq 1 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'the restore goes on without that worker'
STUB_WORKER=nodaemon restore_archive mariadb
assert_rc 1 'an unreachable daemon is not an absent worker'
assert_contains "$T_ERR" 'cannot inspect rtest_worker' 'the container that could not be looked up is named'
assert_eq 0 "$(grep -c '^RESTORE' "$STUB_CALLS")" 'nothing is restored while the daemon does not answer'
# Somebody pastes the call and more lines after it: docker must not take them from the shell.
printf '%q ' "$script" "$T_DIR/mariadb.tar.gz" --target rtest --deletion-log "$T_DIR/empty-deletions.jsonl" --deletion-sha256 "$(sha "$T_DIR/empty-deletions.jsonl")" --account-ledger archive-only --newsletter-ledger archive-only > "$T_DIR/pasted"
printf '\necho "the next line, after result $?"\n' >> "$T_DIR/pasted"
STUB_FORWARD=1 bash < "$T_DIR/pasted" > "$T_OUT" 2> "$T_ERR"
assert_contains "$T_OUT" 'the next line, after result 0' 'a line after the call on the same input still runs'

# Pre-Newsletter, early Newsletter and v3.7.0 (already has the subscriber columns) all need the full target schema.
: > "$T_DIR/newsletter-erasures.jsonl"
printf '{"id":"018f0000-0000-7000-8000-000000000001","at":"2026-12-01T10:00:00+00:00","withdrawn":"018f0000-0000-7000-8000-000000000003","version":"v1","locale":"en"}\n' > "$T_DIR/newsletter-withdrawals.jsonl"
for engine in mariadb postgres sqlite; do
  for old in Version20261105000100 Version20261125033000 Version20261220120000; do
    make_archive "$engine-$old" "$engine" '' '' "$old"
    : > "$STUB_CALLS"
    run env STUB_ENGINE="$engine" STUB_LEGACY="$old" "$script" "$T_DIR/$engine-$old.tar.gz" --target rtest --db "$engine" \
      --deletion-log "$T_DIR/empty-deletions.jsonl" --deletion-sha256 "$(sha "$T_DIR/empty-deletions.jsonl")" \
      --account-ledger archive-only --newsletter-ledger "$T_DIR/newsletter-erasures.jsonl" --newsletter-sha256 "$(sha "$T_DIR/newsletter-withdrawals.jsonl")"
    assert_rc 0 "$engine $old restores with a later withdrawal"
    assert_eq 'verified upgraded app_session customer_session remember_device replayed ' "$(awk '
      /MAX\(version\)/ {printf "verified "}
      /^UPGRADED$/ {printf "upgraded "}
      /DELETE FROM (app_session|customer_session|remember_device)$/ {printf "%s ", $NF}
      /^REPLAYED$/ {printf "replayed "}' "$STUB_CALLS")" "$engine $old verifies the archive and upgrades before replay"
  done
done
# The same verified, empty export cannot prove coverage before the journal existed.
: > "$T_DIR/newsletter-withdrawals.jsonl"
: > "$STUB_CALLS"
run env STUB_SUBSCRIBERS=1 "$script" "$T_DIR/good.tar.gz" --target rtest --db mariadb \
    --deletion-log "$T_DIR/empty-deletions.jsonl" --deletion-sha256 "$(sha "$T_DIR/empty-deletions.jsonl")" \
    --account-ledger archive-only --newsletter-ledger "$T_DIR/newsletter-erasures.jsonl" --newsletter-sha256 "$(sha "$T_DIR/newsletter-withdrawals.jsonl")"
assert_rc 0 "good restores with verified empty journals"
assert_contains "$STUB_CALLS" 'bin/console app:newsletter:hold-recovery' 'missing archived list holds delivery despite the digest'
assert_contains "$T_ERR" 'unknown since 2026-12-01T10:00:00Z' 'report the start of the gap'
# A wrong import must never be migrated into something that appears to match.
: > "$STUB_CALLS"
run env STUB_ENGINE=sqlite STUB_LEGACY=wrong "$script" "$T_DIR/sqlite-Version20261220120000.tar.gz" --target rtest --db sqlite \
  --deletion-log "$T_DIR/empty-deletions.jsonl" --deletion-sha256 "$(sha "$T_DIR/empty-deletions.jsonl")" \
  --account-ledger archive-only --newsletter-ledger archive-only
assert_rc 1 'an imported migration mismatch stops restore'
assert_contains "$T_ERR" 'differs from the manifest' 'the operator sees the mismatch'
assert_not_contains "$STUB_CALLS" UPGRADED 'a mismatched import is never upgraded'

restore_archive postgres
assert_rc 0 'PostgreSQL restore succeeds'
assert_cleanup postgres
assert_contains "$T_OUT" $'restore: migration 1\tV1 equals the manifest' 'PostgreSQL reports the migration proof used by the first backup drill'
assert_contains "$STUB_CALLS" 'php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration' 'PostgreSQL applies outstanding migrations'
assert_eq 1 "$(grep -c 'exec psql .* sh ANALYZE$' "$STUB_CALLS")" 'psql runs plain ANALYZE once'
assert_contains "$T_OUT" 'PostgreSQL ANALYZE refreshed' 'the statistics refresh is reported'
STUB_CLEAR_RC=1 restore_archive postgres
assert_rc 1 'a failed device revocation stops restore'
assert_contains "$T_ERR" 'cannot clear remember_device' 'the failed credential cleanup is named'
assert_not_contains "$T_OUT" 'restore: OK' 'a failed credential cleanup never reports success'
restore_archive postgres 0 3
assert_rc 0 'ANALYZE failure preserves restore success'
assert_contains "$T_ERR" 'WARNING PostgreSQL ANALYZE failed' 'the refresh failure is a warning'
assert_contains "$T_OUT" 'restore: OK' 'restore checks still finish'
restore_archive postgres 1
assert_rc 1 'a failed PostgreSQL import still fails the restore'
assert_contains "$T_ERR" 'PostgreSQL restore failed' 'the import failure is reported'
assert_eq 0 "$(grep -c ANALYZE "$STUB_CALLS")" 'failed imports skip ANALYZE'
assert_eq 0 "$(ls "$T_DIR/work" | wc -l | tr -d ' ')" 'no work directory remains'
mkdir -p "$T_DIR/work/run.AbCdEf"
restore_archive postgres
assert_contains "$T_ERR" "an interrupted restore has left an unpacked backup here, private data in the clear. Remove it if no other restore is running: $T_DIR/work/run.AbCdEf" 'what a killed restore has left is named'
[ -d "$T_DIR/work/run.AbCdEf" ] && pass 'and not removed: another restore could be running' || fail 'the work directory of another run was removed'
rmdir "$T_DIR/work/run.AbCdEf"
assert_contains "$script" 'FROM legal_revision' 'the restore proof reads the legal revisions of P27'
# A command in the container can end before it has read its input. In a pipe the writer then fails, and with pipefail a request that succeeded with it.
assert_eq '' "$(grep -nE '(printf|echo)[^|]*\|[[:space:]]*(docker exec|in_php)' "$script")" 'no short text is piped into the container'
finish
