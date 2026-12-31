#!/bin/bash
# Filesystem round trip with synthetic MariaDB transport, plus real SQLite when its PHP API is available.
set -u
. "$(dirname "$0")/lib.sh"
real_php=$(command -v php); export ROUND_PHP="$real_php"
base_dir=$T_DIR
base_path=$PATH
export ROUND_CAT=$(command -v cat)
trap 'rm -rf "$base_dir"' EXIT
# The host scripts come from the recovery checkout even when the target still runs the former PHP image.
guide=$T_ROOT/docs/operations.md
sed -n '/^### The host is gone/,/^### After a failed migration/p' "$guide" > "$T_DIR/lost"
sed -n '/^### After a failed migration/,/^### Admin API/p' "$guide" > "$T_DIR/rollback"
sed -n '/^### A restore was not finished/,/mv var.mail.*restore-deletions/p' "$guide" > "$T_DIR/live"
assert_contains "$T_DIR/lost" 'clone --branch v3.12.0 ' 'lost host builds the patched release'
assert_contains "$T_DIR/rollback" 'clone --branch v3.12.0 ' 'rollback obtains the patched tools'
assert_contains "$T_DIR/rollback" '"$work/recovery/bin/restore.sh"' 'rollback uses the patched host script'
assert_contains "$T_DIR/rollback" 'export IMAGE_TAG=sha-$(basename "$(readlink "$base/current")"' 'rollback retains the former schema'
assert_contains "$T_DIR/live" 'permanently delete' 'deactivation or trash alone leaves the address'
assert_contains "$T_DIR/live" 'SELECT COUNT(*) FROM app_user WHERE' 'check for remaining rows before moving the marker'
engines=mariadb
# Production SQLite snippets require ext-sqlite3, independently of the fixture client.
if "$ROUND_PHP" -r 'exit(class_exists("SQLite3")?0:1);'; then
  if command -v sqlite3 >/dev/null 2>&1; then
    export ROUND_SQLITE_CLIENT=cli
    engines="$engines sqlite"
  elif "$ROUND_PHP" -r 'exit(class_exists("PDO") && in_array("sqlite",PDO::getAvailableDrivers(),true)?0:1);'; then
    export ROUND_SQLITE_CLIENT=pdo
    engines="$engines sqlite"
  else
    echo '  SKIP SQLite record round trip: neither sqlite3 CLI nor PDO sqlite is available'
  fi
else
  echo '  SKIP native SQLite record round trip: PHP SQLite3 is unavailable; media assertions still run'
fi
# Separate release rehearsal because a shallow CI checkout may have no release tags.
if [ "${1:-}" = --from-v3.10.0 ]; then
  : "${ROUND_SQLITE_CLIENT:?the release rehearsal needs SQLite}"
  engines=sqlite
fi
for engine in $engines; do
T_DIR="$base_dir/$engine"
PATH=$base_path
export ROUND_ENGINE=$engine
export ROUND_LOGOUT_CASE=success
export ROUND_VERIFY=normal
export ROUND_LEDGER_VALID=1
export ROUND_COPY_FAIL=none ROUND_ERASURE_DRAIN_FAIL=0 ROUND_JOURNAL_FAIL=none ROUND_LEDGER_MUTATION=none ROUND_CAPTURE_MUTATION=none
printf '  round trip: %s\n' "$engine"
mkdir -p "$T_DIR/stubs" "$T_DIR/source/private/asset" "$T_DIR/source/private/work/asset" "$T_DIR/source/public/asset" "$T_DIR/source/protected/asset" "$T_DIR/source/contact-attachments" "$T_DIR/target/var/data" "$T_DIR/target/var/media"
export LIST_CHECK="$T_ROOT/bin/tests/fixtures/list-check.sh"
export APP_CONTENT_MODEL=v4 APP_MODULES_AVAILABLE=records # as Compose passes them to the container
export ROUND_TARGET="$T_DIR/target" ROUND_SOURCE="$T_DIR/source" ROUND_CALLS="$T_DIR/calls"
: > "$ROUND_CALLS"
printf 'APP_NAME=roundtrip\nDB=%s\nSQLITE_PATH=var/data/basic.sqlite\n' "$engine" > "$T_DIR/env"
mkdir -p "$T_DIR/mail"
export ROUND_EXTERNAL_LEDGER="$T_DIR/latest-deletions.jsonl"
cat > "$T_DIR/latest-deletions.jsonl" <<'JSONL'
{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-8000-000000000011","state":"pending"}
{"op":"01952120-4589-7000-8000-000000000011","state":"committed"}
{"id":"01952120-4589-7000-8000-000000000002","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-8000-000000000012","state":"pending"}
{"op":"01952120-4589-7000-8000-000000000012","state":"committed"}
JSONL
mkdir -p "$T_DIR/mail/2026/11"
printf 'Synthetic ordinary mail\r\n' > "$T_DIR/mail/2026/11/snapshot.eml"
printf '{"subject":"Synthetic"}\n' > "$T_DIR/mail/2026/11/snapshot.eml.json"
printf '{"id":"018f0000-0000-7000-8000-000000000001","at":"2026-11-01T10:00:00+00:00"}\n' > "$T_DIR/mail/newsletter-erasures.jsonl"
{ cat "$T_DIR/mail/newsletter-erasures.jsonl"; printf '{"id":"018f0000-0000-7000-8000-000000000002","at":"2026-11-12T10:00:00+00:00"}\n'; } > "$T_DIR/newsletter-live.jsonl"
chmod 600 "$T_DIR/newsletter-live.jsonl"
cp "$T_DIR/mail/newsletter-erasures.jsonl" "$T_DIR/mail/account-erasures.jsonl"
cp "$T_DIR/newsletter-live.jsonl" "$T_DIR/account-live.jsonl"
chmod 600 "$T_DIR/latest-deletions.jsonl"
cp "$T_DIR/latest-deletions.jsonl" "$T_DIR/latest-before.jsonl"
export DOCKER_ENV_FILE="$T_DIR/env" BACKUP_DIR="$T_DIR/backups" MEDIA_VOLUME_PATH="$ROUND_SOURCE" MAIL_VOLUME_PATH="$T_DIR/mail" BACKUP_SQLITE_FILE="$T_DIR/source.sqlite" RESTORE_WORK_DIR="$T_DIR/work"
# Test-owned SQL uses the CLI first, then PDO; errors must not become matching empty hashes.
cat > "$T_DIR/stubs/round-sql" <<'SH'
#!/bin/bash
if [ "$ROUND_SQLITE_CLIENT" = cli ]; then
  exec sqlite3 -batch -bail -separator "$(printf '\t')" "$1" "$2"
fi
exec "$ROUND_PHP" -r '$d=new PDO("sqlite:".$argv[1]);$d->setAttribute(PDO::ATTR_ERRMODE,PDO::ERRMODE_EXCEPTION);if(str_starts_with($argv[2],"CREATE ")){$d->exec($argv[2]);exit;}$r=$d->query($argv[2]);if($r->columnCount())while($x=$r->fetch(PDO::FETCH_NUM))echo implode("\t",$x),"\n";' "$@"
SH
chmod +x "$T_DIR/stubs/round-sql"
if [ "$engine" = sqlite ]; then
  run "$T_DIR/stubs/round-sql" "$BACKUP_SQLITE_FILE" "CREATE TABLE doctrine_migration_versions(version TEXT); INSERT INTO doctrine_migration_versions VALUES ('V1'); CREATE TABLE operators(id INT); INSERT INTO operators VALUES(1); CREATE TABLE settings(id INT,site_name TEXT); INSERT INTO settings VALUES(1,'Synthetic'); CREATE TABLE app_user(id,version,registered_at,registration_expired,email,display_name,password_hash,profiles,status,prior_status,deactivated_from,locale,security_version,created_at,last_login_at,locale_chosen_at); CREATE TABLE mail_intent(id INT,status TEXT); INSERT INTO mail_intent VALUES(1,'accepted'),(2,'accepted'),(3,'cancelled'),(4,'failed'),(5,'unknown'),(6,'queued'),(7,'sending'); CREATE TABLE contact_deletion(id TEXT PRIMARY KEY,deleted_at TEXT); CREATE TABLE media_folder(id TEXT PRIMARY KEY,parent_id TEXT REFERENCES media_folder(id),name TEXT,parent_scope TEXT NOT NULL,name_lower TEXT,version INT,created_at TEXT,UNIQUE(parent_scope,name_lower)); INSERT INTO media_folder VALUES('folder',NULL,'Photos','root','photos',1,'2031-01-01'); INSERT INTO media_folder VALUES('nested','folder','Trips','folder','trips',2,'2031-01-02'); CREATE TABLE media_asset(id TEXT,alt TEXT,version INT,folder_id TEXT REFERENCES media_folder(id),variants TEXT); INSERT INTO media_asset VALUES('asset','Synthetic mountain',2,NULL,'/media/asset/160.webp'); INSERT INTO media_asset VALUES('nested-asset','Nested mountain',3,'nested','/media/nested-asset/v1-stable/160.webp'); INSERT INTO media_asset VALUES('folder-asset','Folder mountain',1,'folder','/media/folder-asset/v1-stable/160.webp');"
  assert_rc 0 'SQLite fixture creation succeeds'
  [ "$T_RC" = 0 ] || finish
  run "$T_DIR/stubs/round-sql" "$BACKUP_SQLITE_FILE" "CREATE TABLE app_session(sess_id TEXT PRIMARY KEY, sess_data BLOB, sess_lifetime INT, sess_time INT);
    CREATE TABLE customer_session AS SELECT * FROM app_session;
    CREATE TABLE remember_device(series TEXT);
    INSERT INTO app_session VALUES ('revokedstaff','staff',strftime('%s','now')+43200,strftime('%s','now'));
    INSERT INTO customer_session VALUES ('revokedcustomer','customer',strftime('%s','now')+43200,strftime('%s','now'));
    INSERT INTO remember_device VALUES ('staff'),('customer');"
  assert_rc 0 'the backup source has two active sessions and remembered devices'
  [ "$T_RC" = 0 ] || finish
fi
printf 'synthetic original\n' > "$ROUND_SOURCE/private/asset/original"
# Readable record and tombstone of an erased asset (#937): both are part of the volume and must survive the round trip.
mkdir -p "$ROUND_SOURCE/private/tombstones"
previous=$(printf 'previous' | shasum -a 256 | cut -d' ' -f1)
active=$(printf 'active' | shasum -a 256 | cut -d' ' -f1)
printf 'previous' > "$ROUND_SOURCE/private/asset/original-$previous.png"
printf 'active' > "$ROUND_SOURCE/private/asset/original-$active.png"
printf '{"schema":1,"id":"asset","hash":"%s","original":"original-%s.png"}\n' "$active" "$active" > "$ROUND_SOURCE/private/asset/record.json"
printf '{"schema":1,"id":"erased"}\n' > "$ROUND_SOURCE/private/tombstones/erased.json"
printf 'synthetic derivative\n' > "$ROUND_SOURCE/public/asset/160.webp"
printf 'synthetic protected\n' > "$ROUND_SOURCE/protected/asset/document"
for folder_asset in nested-asset folder-asset; do
  mkdir -p "$ROUND_SOURCE/private/$folder_asset" "$ROUND_SOURCE/public/$folder_asset/v1-stable"
  printf 'folder original %s\n' "$folder_asset" > "$ROUND_SOURCE/private/$folder_asset/original"
  printf 'folder derivative %s\n' "$folder_asset" > "$ROUND_SOURCE/public/$folder_asset/v1-stable/160.webp"
done
printf 'synthetic attachment\n' > "$ROUND_SOURCE/contact-attachments/01890000-0000-7000-8000-0000000000a1"
printf 'transient work\n' > "$ROUND_SOURCE/private/work/asset/partial.webp"
printf 'transient lock\n' > "$ROUND_SOURCE/private/asset/lock"

# Lock/sign-in and MariaDB transport are synthetic; filesystem operations and the optional SQLite case remain real.
cat > "$T_DIR/stubs/php" <<'SH'
#!/bin/bash
case "$1" in
  *backup-schema.php) cat >/dev/null; echo complete; exit 0 ;;
  *erasure-list-check.php) exec "$LIST_CHECK" "$2" ;;
  *mail-lock.php) echo MAIL_LOCK >> "$ROUND_CALLS"; echo locked; read -r release; echo MAIL_UNLOCK >> "$ROUND_CALLS"; exit 0 ;;
  *media-lock.php) echo LOCK >> "$ROUND_CALLS"; echo locked; read -r release; echo UNLOCK >> "$ROUND_CALLS"; exit 0 ;;
esac
if [ "${1:-}" = -r ] && [[ "${2:-}" = *'unlink($marker)'* ]] && [ "$ROUND_VERIFY" = directory ]; then
  code=$2
  shift 2
  exec "$ROUND_PHP" -r 'namespace RestoreFinishTest;
    function fsync($stream) {
      if (is_dir(stream_get_meta_data($stream)["uri"]) && !file_exists($GLOBALS["argv"][2])) {
        file_put_contents(getenv("ROUND_CALLS"), "DIRECTORY_SYNC_AFTER_UNLINK\n", FILE_APPEND);
      }
      return false;
    }
  '"$code" "$@"
fi
if [ "${1:-}" = -r ] && [[ "${2:-}" = *'The journal differs from the given one'* ]]; then
  # Exercise restore.sh's actual PHP, with fault injection only at the native boundary. The third argument is the name of the journal.
  code=$2
  shift 2
  prefix='namespace RestoreJournalTest;
    function stage() { return str_starts_with($GLOBALS["argv"][2], ".restore-deletions-") ? "stage" : ("deletions.jsonl" === $GLOBALS["argv"][2] ? "final" : "other"); }
    function stream_copy_to_stream($input, $output) {
      $fault = getenv("ROUND_COPY_FAIL");
      if (!str_starts_with($fault, stage() . "-")) {
        return \stream_copy_to_stream($input, $output);
      }
      $bytes = stream_get_contents($input);
      file_put_contents(getenv("ROUND_CALLS"), "COPY_FAULT " . stage() . "\n", FILE_APPEND);
      if (str_ends_with($fault, "-short")) {
        return fwrite($output, implode("\n", array_slice(explode("\n", $bytes), 0, 2)) . "\n");
      }
      fwrite($output, str_replace("000000000002", "000000000003", $bytes));
      return strlen($bytes);
    }
    function fsync($stream) {
      if ("final" !== stage()) { return \fsync($stream); }
      $path = stream_get_meta_data($stream)["uri"];
      $mail = getenv("ROUND_TARGET") . "/var/mail";
      if ("." === $path) { $path = $mail; }
      if (!str_starts_with($path, "/")) { $path = $mail . "/" . $GLOBALS["argv"][2]; }
      file_put_contents(getenv("ROUND_CALLS"), "SYNC " . str_replace(realpath(getenv("ROUND_TARGET")), getenv("ROUND_TARGET"), $path) . "\n", FILE_APPEND);
      $failure = getenv("ROUND_JOURNAL_FAIL");
      $target = getenv("ROUND_TARGET");
      $path = str_replace(realpath($target), $target, $path);
      if (($failure === "file" && $path === $target . "/var/mail/deletions.jsonl")
        || ($failure === "mail" && $path === $target . "/var/mail")
        || ($failure === "var" && $path === $target . "/var")
        || ($failure === "ancestor" && $path === $target)) {
        return false;
      }
      return \fsync($stream);
    }
  '
  exec "$ROUND_PHP" -r "$prefix$code" "$@"
fi
exec "$ROUND_PHP" "$@"
SH
cat > "$T_DIR/stubs/cat" <<'SH'
#!/bin/bash
if [ "$#" = 0 ] && [ "$ROUND_CAPTURE_MUTATION" != none ]; then
  exec "$ROUND_PHP" -r '
    $input = fstat(STDIN); $path = getenv("ROUND_EXTERNAL_LEDGER"); $source = stat($path);
    if ($input["ino"] === $source["ino"] && $input["dev"] === $source["dev"]) {
      $prefix = fgets(STDIN) . fgets(STDIN); echo $prefix;
      switch (getenv("ROUND_CAPTURE_MUTATION")) {
        case "truncate": file_put_contents($path, $prefix); break;
        case "replace": file_put_contents($path . ".replacement", ""); rename($path . ".replacement", $path); break;
        case "append": file_put_contents($path, "{\"op\":\"01952120-4589-7000-8000-000000000099\",\"state\":\"committed\"}\n", FILE_APPEND); break;
      }
      file_put_contents(getenv("ROUND_CALLS"), "CAPTURE_MUTATED\n", FILE_APPEND);
      // Drop read-ahead so truncation after a complete prefix is observable.
      fseek(STDIN, strlen($prefix));
    }
    fpassthru(STDIN);
  '
fi
exec "$ROUND_CAT" "$@"
SH
chmod +x "$T_DIR/stubs/cat"
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
[ -z "${ROUND_SEEN:-}" ] || { echo 'call docker'; env; printf '%s\n' "$*"; } >> "$ROUND_SEEN"
case "$1" in
  run)
    [[ "$*" = *'roundtrip/php:restore bin/backup-seal.php open' ]] || exit 1
    exec "$ROUND_PHP" "$T_ROOT/backend/bin/backup-seal.php" open ;;
  ps) exit 0 ;; # no worker runs in this project; that a list that fails stops the backup is a case of worker-pause.test.sh
  volume)
    case "$2" in
      ls) echo roundtrip_media ;;
      inspect) printf '[{"Name":"roundtrip_media","Driver":"local","Labels":{"com.docker.compose.project":"roundtrip"},"Options":{"device":"%s"}}]\n' "$ROUND_TARGET" ;;
    esac; exit 0 ;;
  inspect)
    case "$*" in
      *_worker|*_scheduler|*_media-worker) echo 'No such container' >&2; exit 1 ;;
      *Mounts*) echo '[{"Type":"volume","Name":"roundtrip_media","Destination":"/var/www/html/backend/var"}]' ;;
      *Labels*) echo roundtrip ;;
      *IPAddress*) echo '10.0.0.5 ' ;;
      *) echo true ;;
    esac; exit 0 ;;
esac
shift
[ "$1" != -i ] || shift
if [ "$1" = -e ]; then
  uri=''
  while [ "$1" = -e ]; do
    case "$2" in REQUEST_URI=*) uri=${2#*=} ;; esac
    shift 2
  done
  case "$uri" in
    /api/forms/token*) echo '{}';;
    /api/login) body=$(cat); case "$body" in *'"password":"synthetic-password","hp":""'*) ;; *) exit 1 ;; esac; printf 'Status: 200\nSet-Cookie: synthetic=session; Secure\n\n'; printf '%s' "$body" | jq -c '{email,profiles:["ROLE_ADMIN"]}' ;;
    /api/logout)
      cat >/dev/null
      case "$ROUND_LOGOUT_CASE" in
        status) printf 'Status: 503\n\n' ;;
        transport) printf 'Status: 204\n\n'; exit 42 ;;
        # A FastCGI reply may arrive in chunks: an early reader would break the producer under pipefail.
        success) printf 'Status: 204\n'; sleep 0.05; printf '\n' ;;
      esac ;;
  esac; exit 0
fi
shift # target container
case "$*" in
  'sh -c if grep -F newsletter-withdrawals.jsonl '*/FilesystemNewsletterErasureLedger.php)
    echo true; exit 0 ;;
  'mktemp /var/www/html/backend/var/media/'*) mktemp "$ROUND_SOURCE/.backup.XXXXXX"; exit ;;
  'mktemp /var/www/html/backend/var/mail/'*) mktemp "$MAIL_VOLUME_PATH/.backup.XXXXXX"; exit ;;
  'rm -f '*/.backup.*) exec "$@" ;;
  *backup-schema.php*) cat >/dev/null; echo complete; exit 0 ;;
  *erasure-list-check.php*) exec "$LIST_CHECK" "${!#}" ;;
  *mail-lock.php*) mkdir -p "$ROUND_TARGET/var/mail"; echo MAIL_LOCK >> "$ROUND_CALLS"; echo locked; read -r release; echo MAIL_UNLOCK >> "$ROUND_CALLS"; exit 0 ;;
  *media-lock.php*) echo LOCK >> "$ROUND_CALLS"; echo locked; read -r release; echo UNLOCK >> "$ROUND_CALLS"; exit 0 ;;
  'printenv DB') echo "$ROUND_ENGINE"; exit 0 ;;
  'printenv DB_NAME'|'printenv MARIADB_DATABASE') echo basic; exit 0 ;;
  'printenv DB_HOST') echo mariadb; exit 0 ;;
  'getent hosts mariadb') echo '10.0.0.5 mariadb'; exit 0 ;;
  'printenv SQLITE_PATH') echo var/data/basic.sqlite; exit 0 ;;
  'printenv APP_PUBLIC_BASE_URL') echo http://localhost; exit 0 ;;
  sync) echo SYNC_ALL >> "$ROUND_CALLS"; exit "${ROUND_SYNC_FAIL:-0}" ;;
  *app:contact:validate-deletions*)
    echo VALIDATE_DELETIONS >> "$ROUND_CALLS"
    # Stub the application boundary like replay below. Real parser cases belong to backend's PHP 8.5 unit tests;
    # tooling runs without Composer and may use an older PHP. These cases prove refusal precedes every restore write.
    case "$ROUND_LEDGER_MUTATION" in
      truncate) : > "$ROUND_EXTERNAL_LEDGER" ;;
      replace) : > "$ROUND_EXTERNAL_LEDGER.replacement"; mv "$ROUND_EXTERNAL_LEDGER.replacement" "$ROUND_EXTERNAL_LEDGER" ;;
    esac
    [ "$ROUND_LEDGER_VALID" = 1 ]; exit $? ;;
  *doctrine:migrations:migrate*)
    echo UPGRADE >> "$ROUND_CALLS"
    [ "$ROUND_ENGINE" != sqlite ] || round-sql "$ROUND_TARGET/var/data/basic.sqlite" "INSERT INTO doctrine_migration_versions SELECT 'Version20261220120000' WHERE NOT EXISTS (SELECT 1 FROM doctrine_migration_versions WHERE version='Version20261220120000')" || exit 1
    [ "${ROUND_UPGRADE_FAIL:-0}" = 0 ] || exit 1
    echo MIGRATE >> "$ROUND_CALLS"
    [ "${ROUND_MIGRATION_FAIL:-0}" = 0 ] || exit 1
    if [ "$ROUND_ENGINE" = sqlite ]; then
      # A backup taken after interrupted verification has already applied V2.
      applied=$(round-sql "$ROUND_TARGET/var/data/basic.sqlite" "SELECT COUNT(*) FROM doctrine_migration_versions WHERE version = 'V2'") || exit 1
      [ "$applied" != 1 ] || exit 0
      round-sql "$ROUND_TARGET/var/data/basic.sqlite" "CREATE TABLE customer_person(id TEXT); INSERT INTO doctrine_migration_versions VALUES ('V2')" || exit 1
    fi
    exit 0 ;;
  *'for helper in media mail'*) exit 0 ;;
  *'bin/console list --raw'*)
    echo 'app:admin:create
app:contact:validate-deletions
app:contact:replay-deletions
app:contact:reconcile-deletions
app:account:replay-erasures
app:mail:drain-erasures
app:newsletter:replay-erasures
doctrine:migrations:migrate'
    [ "${ROUND_FORMER:-}" = yes ] || echo app:newsletter:hold-recovery
    exit 0 ;;
  *'bin/console help '*|*Version20261119000100.php*) exit 0 ;;
  *app:newsletter:hold-recovery*|*app:newsletter:replay-erasures-and-withdrawals*)
    [ "${ROUND_FORMER:-}" != yes ] || exit 1
    if [[ "$*" == *withdrawals* ]]; then echo NEWSLETTER_REPLAY >> "$ROUND_CALLS"; exit "${ROUND_NEWSLETTER_FAIL:-0}"; fi
    echo NEWSLETTER_HOLD >> "$ROUND_CALLS"; exit "${ROUND_HOLD_FAIL:-0}" ;;
  *app:newsletter:replay-erasures*) echo NEWSLETTER_REPLAY >> "$ROUND_CALLS"; exit "${ROUND_NEWSLETTER_FAIL:-0}" ;;
  *app:account:replay-erasures*)
    # Even an empty ledger checks reset mail orphans against customer_person (introduced after v3.7).
    if [ "$ROUND_ENGINE" = sqlite ]; then
      round-sql "$ROUND_TARGET/var/data/basic.sqlite" 'SELECT id FROM customer_person LIMIT 0' || exit 1
    fi
    echo ACCOUNT_REPLAY >> "$ROUND_CALLS"; exit "${ROUND_ACCOUNT_FAIL:-0}" ;;
  *app:contact:replay-deletions*)
    echo REPLAY_DELETIONS >> "$ROUND_CALLS"
    for arg in "$@"; do case "$arg" in */var/mail/*) cp "${arg/\/var\/www\/html\/backend/$ROUND_TARGET}" "$ROUND_CALLS.replayed" ;; esac; done
    exit 0 ;;
  # A stand-in for the answer of the restored database. How the application decides is in ContactInboxTest.
  *app:contact:reconcile-deletions*)
    case " $* " in *" --archive-only "*) ;; *) exit 1 ;; esac
    echo RECONCILE_DELETIONS >> "$ROUND_CALLS"
    [ "${ROUND_RECONCILE_FAIL:-0}" = 0 ] || exit 1
    printf '{"op":"01952120-4589-7000-8000-000000000013","state":"%s"}\n' "${ROUND_OUTCOME:-committed}" >> "$ROUND_TARGET/var/mail/deletions.jsonl"; exit 0 ;;
  *app:mail:drain-erasures*) echo DRAIN_ERASURES >> "$ROUND_CALLS"; [ "$ROUND_ERASURE_DRAIN_FAIL" = 0 ]; exit $? ;;
  *app:admin:create*)
    echo CREATE_ADMIN >> "$ROUND_CALLS"
    if [ "$ROUND_ENGINE" = sqlite ]; then
      round-sql "$ROUND_TARGET/var/data/basic.sqlite" "INSERT INTO app_user(email) VALUES ('${@: -1}')" || exit 1
      case "$ROUND_VERIFY" in
        interrupt) kill -KILL "$ROUND_RESTORE_PID" ;;
        retained) round-sql "$ROUND_TARGET/var/data/basic.sqlite" 'CREATE TRIGGER keep BEFORE DELETE ON app_user BEGIN SELECT RAISE(IGNORE); END' || exit 1 ;;
        extra) round-sql "$ROUND_TARGET/var/data/basic.sqlite" "INSERT INTO app_user(email) VALUES ('extra@example.test')" || exit 1 ;;
      esac
    else
      touch "$ROUND_TARGET/account"
    fi
    echo synthetic-password; exit 0 ;;
esac
case "$*" in
  *'mariadb --user=root'|*'PRAGMA integrity_check'*'target exists'*)
    if [ -n "${ROUND_EXPECT_LIVE:-}" ]; then
      for list in newsletter account; do
        cmp "$ROUND_EXPECT_LIVE/$list-live.jsonl" "$ROUND_TARGET/var/mail"/.restore-deletions-*.live."$list-erasures.jsonl" || exit 1
      done
      echo STAGED_BEFORE_IMPORT >> "$ROUND_CALLS"
    fi ;;
esac
if [ "$ROUND_ENGINE" = mariadb ]; then
  case "$*" in
    *'INSERT INTO module_state'*) exit 0 ;;
    *'UPDATE module_state SET active = FALSE'*) echo OFF >> "$ROUND_CALLS"; exit 0 ;;
    *'SELECT COUNT(*) FROM module_state'*) echo "${ROUND_DISABLED:-1}"; exit 0 ;;
    *Version20261114103600*|*'SELECT COUNT(*) FROM newsletter_subscriber'*) echo "${ROUND_SUBSCRIBERS:-0}"; exit 0 ;;
    *contact_deletion*|*636f6e746163745f64656c6574696f6e*) echo 1; exit 0 ;;
    *mariadb-dump*) printf -- '-- MariaDB dump\nUSE `basic`;\nCREATE TABLE synthetic(id INT);\n-- Dump completed\n'; exit 0 ;;
    *'SELECT COUNT(*), MAX(version)'*) printf '1\tV1\n'; exit 0 ;;
    *'SELECT DATABASE()'*) echo basic; exit 0 ;;
    *'table_name IS NOT NULL'*) echo 6; exit 0 ;;
    *information_schema*) echo 0; exit 0 ;;
    *'SELECT COUNT(*) FROM operators'*) echo 1; exit 0 ;;
    *'SELECT site_name'*) echo Synthetic; exit 0 ;;
    *'SELECT COUNT(*) FROM app_user'*) [ -f "$ROUND_TARGET/account" ] && echo 1 || echo 0; exit 0 ;;
    *"SELECT COUNT(*) FROM mail_intent WHERE status IN ('queued', 'sending')"*|*'SELECT COUNT(*) FROM doctrine_migration_versions WHERE'*) echo 0; exit 0 ;;
    *'DELETE FROM app_user'*) rm -f "$ROUND_TARGET/account"; exit 0 ;;
    *'mariadb --user=root') cat > "$ROUND_TARGET/restored.sql"; exit 0 ;;
  esac
fi
# Map the container paths to the isolated target; execute the actual SQLite, probe, copy and hash commands locally.
args=()
for arg in "$@"; do args+=("${arg//\/var\/www\/html\/backend/$ROUND_TARGET}"); done
"${args[@]}"
SH
chmod +x "$T_DIR/stubs/php" "$T_DIR/stubs/docker"
export PATH="$T_DIR/stubs:$PATH"
if [ "${1:-}" = --from-v3.10.0 ]; then
  old=$T_DIR/v3.10.0
  mkdir -p "$old/bin/lib"
  for file in backup _base _project lib/{env-value,stack-work,fs-probe,media-lock,mail-lock,worker-pause}; do
    git -C "$T_ROOT" show "v3.10.0:bin/$file.sh" > "$old/bin/$file.sh" || exit 1
  done
  run round-sql "$BACKUP_SQLITE_FILE" "CREATE TABLE newsletter_subscriber(id INT); INSERT INTO newsletter_subscriber VALUES(1);
    INSERT INTO doctrine_migration_versions VALUES('Version20261114103600'),('Version20261130183000')"
  assert_rc 0 'the source has a subscriber and the newsletter migrations'
  run bash "$old/bin/backup.sh" --db sqlite
  assert_rc 0 'the released v3.10.0 writer produces the archive'
  [ "$T_RC" = 0 ] || finish
  archive=$(find "$BACKUP_DIR" -name '*.tar.gz')
  digest=$(shasum -a 256 < "$T_DIR/newsletter-live.jsonl" | cut -d' ' -f1)
  args=(--target roundtrip --deletion-log archive-only --account-ledger archive-only
    --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$digest")
  git -C "$T_ROOT" show v3.10.0:bin/restore.sh > "$old/bin/restore.sh" || exit 1
  run bash "$old/bin/restore.sh" "$archive" "${args[@]}"
  assert_rc 2 'the archive release cannot parse the recovery options'
  . "$T_ROOT/bin/tests/fixtures/sealing.sh"
  sealing_backend "$old/backend"
  for file in bin/backup-seal src/Core/Shared/Infrastructure/Backup/{ArchivedFiles,SealedArchive}; do
    git -C "$T_ROOT" show "v3.10.0:backend/$file.php" > "$old/backend/$file.php" || exit 1
  done
  seal_old() { "$ROUND_PHP" "$old/backend/bin/backup-seal.php" "$@"; }
  (umask 077; seal_old keygen > "$old/test.key") || exit 1
  run seal_old seal "$(seal_old public-key < "$old/test.key")" "$archive"
  assert_rc 0 'the v3.10.0 sealer encrypts the original archive'
  sum=$(shasum -a 256 < "$T_OUT" | cut -d' ' -f1)
  copy="$old/${archive##*/}-${sum:0:16}.sealed"
  mv "$T_OUT" "$copy"
  run "$T_ROOT/bin/backup-copy.sh" restore "$copy" --key "$old/test.key" --sha256 "$sum" -- "${args[@]}"
  assert_rc 0 'current recovery accepts the original archive with the live digest'
  assert_contains "$T_OUT" 'restore: OK' 'the recovery proof finishes'
  assert_contains "$T_ERR" 'bin/backup.sh --container' 'the operator sees the older release limitation and baseline command'
  assert_contains "$T_OUT" 'Version20261130183000 equals the manifest' 'the reported version is the imported one'
  assert_contains "$ROUND_CALLS" NEWSLETTER_REPLAY 'the application is asked to replay'
  assert_eq 1 "$(round-sql "$ROUND_TARGET/var/data/basic.sqlite" 'SELECT COUNT(*) FROM newsletter_subscriber')" 'the subscriber survived import'
  assert_contains "$T_ROOT/docs/operations.md" 'clone --branch "$recovery_tag"' 'lost host uses the recovery tag'
  assert_contains "$T_ROOT/docs/operations.md" 'cd "${recovery_dir:?}"' 'rollback changes to the recovery checkout'
  continue
fi
run "$T_ROOT/bin/backup.sh" --db "$engine"
assert_rc 0 'backup of database, original and public/protected files succeeds'
[ "$T_RC" = 0 ] || finish
archive=$(find "$BACKUP_DIR" -name '*.tar.gz' -type f | head -n 1)
if [ "$engine" = sqlite ]; then
  # With the backend installed, read the same cookie ids through the application's session handlers.
  check_sessions() {
    [ -f "$T_ROOT/backend/vendor/autoload.php" ] && "$ROUND_PHP" -r 'exit(PHP_VERSION_ID >= 80500 && extension_loaded("pdo_sqlite") ? 0 : 1);' || return 0
    run "$ROUND_PHP" -r '
      require $argv[1];
      $pdo = new PDO("sqlite:".$argv[2]);
      $staff = new App\Core\Identity\Infrastructure\Session\StaffSessionHandler($pdo, 43200);
      $customer = new App\Core\CustomerAccount\Infrastructure\Session\CustomerSessionHandler($pdo, 43200);
      if ($staff->read("revokedstaff") !== $argv[3] || $customer->read("revokedcustomer") !== $argv[4]) exit(1);
    ' "$T_ROOT/backend/vendor/autoload.php" "$1" "$2" "$3"
    assert_rc 0 "$4"
  }
  check_sessions "$BACKUP_SQLITE_FILE" staff customer 'both cookie ids resolve before revocation'
  for table in app_session customer_session remember_device; do
    run round-sql "$BACKUP_SQLITE_FILE" "DELETE FROM $table"
    assert_rc 0 "revoke $table after backup"
  done
  check_sessions "$BACKUP_SQLITE_FILE" '' '' 'neither cookie resolves after revocation'
fi
tar -tzf "$archive" > "$T_DIR/names"
assert_contains "$T_DIR/names" 'media/private/asset/original' 'the per-asset original is archived'
if grep -qE 'media/private/work|/lock$' "$T_DIR/names"; then fail 'work or lock files entered the archive'; else pass 'work and lock files are excluded'; fi
# This guard must run without SQLite: corruption is refused before any media is restored.
mkdir "$T_DIR/tampered"
tar -xzf "$archive" -C "$T_DIR/tampered"
printf 'tampered\n' >> "$T_DIR/tampered/media/private/asset/original"
tar -czf "$T_DIR/tampered.tar.gz" -C "$T_DIR/tampered" manifest.json db media mail
run "$T_ROOT/bin/restore.sh" "$T_DIR/tampered.tar.gz" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a changed media file is refused'
assert_contains "$T_ERR" 'differs from the manifest' 'the corruption guard names the manifest mismatch'
[ ! -e "$ROUND_TARGET/var/media/private/asset/original" ] && pass 'the corrupt archive restores no original' || fail 'the corrupt archive wrote an original'
printf '{"id":"018f0000-0000-7000-8000-0000000000ff","at":"2026-11-12T10:00:00+00:00"}\n' > "$T_DIR/newsletter-diverged.jsonl"; chmod 600 "$T_DIR/newsletter-diverged.jsonl"
cp "$ROUND_CALLS" "$T_DIR/calls.keep"   # the refusals below must not change the lock counts asserted later
restore_deletion_args=(--deletion-log "$T_DIR/latest-deletions.jsonl" --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)")
head -c 10 "$T_DIR/newsletter-live.jsonl" > "$T_DIR/newsletter-short.jsonl"; chmod 600 "$T_DIR/newsletter-short.jsonl"
run "$T_ROOT/bin/restore.sh" "$archive" --target roundtrip "${restore_deletion_args[@]}"
assert_rc 2 'a restore without --newsletter-ledger is refused (safe default, explicit opt-out archive-only)'
assert_contains "$T_ERR" 'requires --newsletter-ledger' 'the refusal names the flag and the opt-out'
newsletter_sum=$(shasum -a 256 < "$T_DIR/newsletter-live.jsonl" | cut -d' ' -f1)
run "$T_ROOT/bin/restore.sh" "$archive" --target roundtrip "${restore_deletion_args[@]}" --account-ledger archive-only \
  --newsletter-ledger "$T_DIR/mail/newsletter-erasures.jsonl" --newsletter-sha256 "$newsletter_sum"
assert_rc 1 'a valid archive prefix can still omit a later withdrawal'
assert_contains "$T_ERR" 'newsletter journal differs from the trusted source digest' 'the independent seal detects truncation'
for bad in newsletter-diverged newsletter-short; do
  run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip "${restore_deletion_args[@]}" \
  --account-ledger archive-only \
  --newsletter-ledger "$T_DIR/$bad.jsonl"
  assert_rc 1 "a diverging or shorter newsletter ledger ($bad) stops the restore"
  assert_contains "$T_ERR" 'older than, or diverges from, the archive' "$bad: the refusal names the divergence"
  [ ! -e "$ROUND_TARGET/var/mail/newsletter-erasures.jsonl" ] && pass "$bad: nothing was written to the target" || fail "$bad: the target was written"
done
# An empty list of contact deletions is right only for an archive that knows of none (#2626).
nothing="$T_DIR/no-deletions.jsonl"; (umask 077; : > "$nothing")
nothing_args=(--deletion-log "$nothing" --deletion-sha256 "$(shasum -a 256 < "$nothing" | cut -d' ' -f1)")
mkdir "$T_DIR/knows"; cp -R "$T_DIR/mail" "$T_DIR/knows/mail"; cp "$T_DIR/latest-deletions.jsonl" "$T_DIR/knows/mail/deletions.jsonl"
: > "$T_DIR/knows/mail/newsletter-withdrawals.jsonl"
APP_VERSION=v3.12.0 MAIL_VOLUME_PATH="$T_DIR/knows/mail" BACKUP_DIR="$T_DIR/knows/backups" run "$T_ROOT/bin/backup.sh"
assert_rc 0 'control: a backup with a journal of contact deletions exists'
run "$T_ROOT/bin/restore.sh" "$(ls "$T_DIR"/knows/backups/*.tar.gz)" --target roundtrip "${nothing_args[@]}" --account-ledger archive-only --newsletter-ledger archive-only
assert_rc 1 'an empty list is refused when the archive holds deletions'
assert_contains "$T_ERR" 'the supplied deletion ledger is older than, or diverges from, the archive' 'the refusal names the reason'
[ ! -e "$ROUND_TARGET/var/mail/deletions.jsonl" ] && pass 'and nothing was written to the target' || fail 'the target was written'
cp "$T_DIR/calls.keep" "$ROUND_CALLS"
# The caller has exported the names of the secrets, and wants the shell to export the others as well.
mkdir "$T_DIR/watched-jq"; printf '#!/bin/bash\n{ echo "call jq"; env; printf "%%s\\n" "$*"; } >> "$ROUND_SEEN"\nexec "%s" "$@"\n' "$(type -P jq)" > "$T_DIR/watched-jq/jq"; chmod +x "$T_DIR/watched-jq/jq"
run env ROUND_EXPECT_LIVE="$T_DIR" SHELLOPTS=allexport password=outer login=outer token=outer reply=outer cookie=outer body=outer ROUND_SEEN="$T_DIR/seen" PATH="$T_DIR/watched-jq:$PATH" "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger "$T_DIR/account-live.jsonl" \
  --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$newsletter_sum"
assert_contains "$ROUND_CALLS" STAGED_BEFORE_IMPORT 'both live erasure lists are staged before the database import'
assert_rc 0 'restore.sh completes the round trip, including its target checks and synthetic sign-in'
assert_contains "$T_OUT" 'restore: OK' 'restore reaches its final proof'
[ "$(grep -c '^call docker' "$T_DIR/seen")" -gt 20 ] && [ "$(grep -c '^call jq' "$T_DIR/seen")" -gt 3 ] && pass 'control: the programs have noted what they got' || fail 'the programs have noted nothing'
assert_eq '' "$(grep -F synthetic-password "$T_DIR/seen")" 'the password of the throwaway account is in no environment and no argument'
assert_eq HTTP_COOKIE=synthetic=session "$(grep -F synthetic=session "$T_DIR/seen" | sort -u)" 'its session goes to the container of the sign-out only, by its own name'
# Seven mails are in the table of the SQLite source, two of them would still be sent. The stand-in of the other engine has none.
if [ "$engine" = sqlite ]; then assert_contains "$T_OUT" 'restore: mails that wait to be sent: 2. They stay unsent; worker and scheduler are off' 'only mails that would still be sent are counted'
else assert_contains "$T_OUT" 'restore: no mail waits to be sent; worker and scheduler are off' 'without a waiting mail it says so'; fi
assert_contains "$T_OUT" 'restore: made with APP_CONTENT_MODEL=v4 and APP_MODULES_AVAILABLE=records; the .env needs the same values' 'the content model and the modules of the source are named'
run cmp "$T_DIR/newsletter-live.jsonl" "$ROUND_TARGET/var/mail/newsletter-erasures.jsonl"
assert_rc 0 'the live newsletter erasure ledger replaces the archive copy, including the erasure made after the backup'
run cmp "$T_DIR/account-live.jsonl" "$ROUND_TARGET/var/mail/account-erasures.jsonl"
assert_rc 0 'the live account ledger replaces the archive copy, including erasures after the backup'
assert_contains "$ROUND_CALLS" 'ACCOUNT_REPLAY' 'restore replays account erasures before restart'
assert_contains "$ROUND_CALLS" 'NEWSLETTER_REPLAY' 'restore replays the newsletter erasures before restart'
case "$(ls -l "$ROUND_TARGET/var/mail/newsletter-erasures.jsonl" | cut -c1-10)" in -???------) pass 'the restored newsletter ledger stays private' ;; *) fail 'newsletter ledger permissions' ;; esac
run cmp "$T_DIR/mail/2026/11/snapshot.eml" "$ROUND_TARGET/var/mail/2026/11/snapshot.eml"
assert_rc 0 'private business MIME restores byte-identically'
run cmp "$T_DIR/mail/2026/11/snapshot.eml.json" "$ROUND_TARGET/var/mail/2026/11/snapshot.eml.json"
assert_rc 0 'private preview sidecar restores byte-identically'
assert_contains "$ROUND_CALLS" 'REPLAY_DELETIONS' 'restore invokes the application deletion replay hook before restart'
assert_contains "$ROUND_CALLS" 'DRAIN_ERASURES' 'restore drains durable private-content erasures even when source rows are absent'
replay_line=$(grep -n '^REPLAY_DELETIONS$' "$ROUND_CALLS" | head -1 | cut -d: -f1)
drain_line=$(grep -n '^DRAIN_ERASURES$' "$ROUND_CALLS" | head -1 | cut -d: -f1)
[ "$replay_line" -lt "$drain_line" ] && pass 'durable erasure recovery follows source deletion replay' || fail 'durable erasure recovery ran before source deletion replay'
assert_contains "$ROUND_CALLS" 'VALIDATE_DELETIONS' 'restore validates committed and aborted journal outcomes before writing the database'
run cmp "$T_DIR/latest-deletions.jsonl" "$ROUND_TARGET/var/mail/deletions.jsonl"
assert_rc 0 'the latest deletion journal remains available after replay, including ids absent from the old database'
run cmp "$T_DIR/latest-before.jsonl" "$T_DIR/latest-deletions.jsonl"
assert_rc 0 'successful recovery leaves the original latest ledger byte-identical'
for path in "$ROUND_TARGET/var/mail/deletions.jsonl" "$ROUND_TARGET/var/mail" "$ROUND_TARGET/var" "$ROUND_TARGET"; do
  assert_contains "$ROUND_CALLS" "SYNC $path" 'restore syncs the final journal and each created directory ancestor'
done
journal_sync_line=$(grep -nF "SYNC $ROUND_TARGET/var/mail/deletions.jsonl" "$ROUND_CALLS" | head -1 | cut -d: -f1)
ancestor_sync_line=$(grep -nFx "SYNC $ROUND_TARGET" "$ROUND_CALLS" | head -1 | cut -d: -f1)
[ "$journal_sync_line" -lt "$ancestor_sync_line" ] && [ "$ancestor_sync_line" -lt "$replay_line" ] && pass 'file and directory durability precede even a no-op replay' || fail 'replay preceded the durability acknowledgment'
case "$(ls -l "$ROUND_TARGET/var/mail/deletions.jsonl" | cut -c1-10)" in -???------) pass 'the durable journal remains private' ;; *) fail 'deletion journal permissions' ;; esac

case "$(ls -l "$ROUND_TARGET/var/mail/2026/11/snapshot.eml" | cut -c1-10)" in -???------) pass 'restored mail remains private' ;; *) fail 'private mail permissions' ;; esac

for file in private/asset/original "private/asset/original-$previous.png" "private/asset/original-$active.png" private/asset/record.json private/tombstones/erased.json public/asset/160.webp protected/asset/document contact-attachments/01890000-0000-7000-8000-0000000000a1 private/nested-asset/original public/nested-asset/v1-stable/160.webp private/folder-asset/original public/folder-asset/v1-stable/160.webp; do
  assert_eq "$(shasum -a 256 < "$ROUND_SOURCE/$file")" "$(shasum -a 256 < "$ROUND_TARGET/var/media/$file")" "$file has the identical restored SHA-256"
done
if [ "$engine" = sqlite ]; then
  run round-sql "$BACKUP_SQLITE_FILE" 'SELECT * FROM media_asset'
  assert_rc 0 'source media records can be read'
  cp "$T_OUT" "$T_DIR/source-records"
  assert_contains "$T_OUT" 'Synthetic mountain' 'the source record is present'
  run round-sql "$ROUND_TARGET/var/data/basic.sqlite" 'SELECT (SELECT COUNT(*) FROM app_session) + (SELECT COUNT(*) FROM customer_session) + (SELECT COUNT(*) FROM remember_device)'
  assert_rc 0 'all three authentication stores are readable after recovery'
  assert_eq 0 "$(cat "$T_OUT")" 'recovery clears every session and remembered device'
  run round-sql "$ROUND_TARGET/var/data/basic.sqlite" 'SELECT * FROM media_asset'
  assert_rc 0 'restored media records can be read'
  assert_eq "$(shasum -a 256 < "$T_DIR/source-records")" "$(shasum -a 256 < "$T_OUT")" 'restored media records have the identical SHA-256'
  run round-sql "$ROUND_TARGET/var/data/basic.sqlite" "SELECT id,COALESCE(parent_id,'root'),name,version FROM media_folder ORDER BY id"
  assert_rc 0 'restored folder tree can be read'
  assert_contains "$T_OUT" "$(printf 'folder\troot\tPhotos\t1')" 'the root folder survives'
  assert_contains "$T_OUT" "$(printf 'nested\tfolder\tTrips\t2')" 'the nested parent link survives'
  run round-sql "$ROUND_TARGET/var/data/basic.sqlite" "SELECT id,COALESCE(folder_id,'root'),variants FROM media_asset ORDER BY id"
  assert_rc 0 'restored asset assignments and public URLs can be read'
  assert_contains "$T_OUT" "$(printf 'asset\troot\t/media/asset/160.webp')" 'root assignment and public URL stay unchanged'
  assert_contains "$T_OUT" "$(printf 'nested-asset\tnested\t/media/nested-asset/v1-stable/160.webp')" 'nested assignment and public URL stay unchanged'
  assert_contains "$T_OUT" "$(printf 'folder-asset\tfolder\t/media/folder-asset/v1-stable/160.webp')" 'parent-folder assignment and public URL stay unchanged'
  run round-sql "$ROUND_TARGET/var/data/basic.sqlite" 'PRAGMA foreign_key_check'
  assert_rc 0 'restored foreign keys can be checked'
  assert_eq '' "$(cat "$T_OUT")" 'restored tree and assignments have no broken foreign keys'
fi
[ ! -e "$ROUND_TARGET/var/media/private/work" ] && pass 'no work directory is restored' || fail 'work directory restored'
case "$(ls -ld "$ROUND_TARGET/var/media/private/asset" | cut -c1-10)" in d???------) pass 'restored originals remain private' ;; *) fail 'private media permissions' ;; esac
case "$(ls -l "$ROUND_TARGET/var/media/contact-attachments/01890000-0000-7000-8000-0000000000a1" | cut -c1-10)" in -???------) pass 'restored contact attachments remain private' ;; *) fail 'contact attachment permissions' ;; esac
assert_contains "$T_DIR/names" 'media/contact-attachments/01890000-0000-7000-8000-0000000000a1' 'the backup archives the contact attachment files (#1027)'
assert_eq 3 "$(grep -c '^LOCK$' "$ROUND_CALLS")" 'backup and both restore attempts acquire media-write'
assert_eq 3 "$(grep -c '^UNLOCK$' "$ROUND_CALLS")" 'backup and both restore attempts release media-write'
# Interrupt the deployment after SQLite and media have been replaced, then run the same importer again.
if [ "$engine" = sqlite ]; then
  check_sessions "$ROUND_TARGET/var/data/basic.sqlite" '' '' 'revoked cookie ids remain anonymous after restore'
  for table in app_session customer_session remember_device; do
    assert_eq 0 "$(round-sql "$ROUND_TARGET/var/data/basic.sqlite" "SELECT COUNT(*) FROM $table")" "restore discards archived $table credentials"
  done
  deployment_retry() (
    set -e -o pipefail
    . "$T_ROOT/bin/lib/fs-probe.sh"
    . "$T_ROOT/bin/lib/deploy-restore.sh"
    local stack=roundtrip db=sqlite database_volume='' sqlite=basic.sqlite image=test tools=$T_ROOT
    local save=$T_DIR/recovery phase=prepare counts=fixture ENV_FILE=$DOCKER_ENV_FILE
    export ROUND_CALLS=$T_DIR/retry-calls ROUND_TARGET=$T_DIR/retry
    mkdir "$save"
    cp -R "$T_DIR/target" "$ROUND_TARGET"
    local live=$ROUND_TARGET/var file=$ROUND_TARGET/var/data/basic.sqlite
    round-sql "$file" "UPDATE settings SET site_name='Present'"
    printf present > "$live/media/.present"
    printf present > "$live/mail/.present"
    mkdir "$live/data/backups"
    cp "$archive" "$live/data/backups/kept"
    cp "$archive" "$save/archive"
    file_sum() { shasum -a 256 < "$1" | cut -d' ' -f1; }
    sha256sum() { shasum -a 256 "$@"; }
    RESTORE_DIGEST=$(file_sum "$archive")
    on_disk() { :; }
    move_to() { mv "$1" "$2"; }
    restore_quiet() { :; }
    restore_stop_database() { :; }
    restore_volumes() { :; }
    local base=$save repository=test IMAGE_TAG=test maintenance_note=$save/closed RESTORE_NAME=roundtrip-backup-20261227T121500Z-sqlite.tar.gz
    local RESTORE_CUTOFF=2026-12-27T12:15:00Z backup_path=$RESTORE_NAME
    local since='2026-12-27 12:15:00'
    env_get() { echo "$2"; }
    restore_sql() { round-sql "$file" "$1"; }
    dc() {
      case "$*" in
        *'file=newsletter-withdrawals.jsonl'*) (cd "$ROUND_TARGET" && sh -ec "${!#}") ;;
        *'for helper in media mail'*|*'bin/console list --raw'*|*'bin/console help '*)
          shift 5 # run --rm --no-deps -T php
          "$T_DIR/stubs/docker" exec -i php "$@" ;;
        *'--export-deletions'*) file_sum "$live/mail/deletions.jsonl"; cat "$live/mail/deletions.jsonl" ;;
        *'validate-deletions'*) echo 'Validated 2 committed contact deletion identifiers.' ;;
        *'erasures.jsonl'*) cat "$live/mail/${!#}" ;;
        *'erasure-list-check.php'*) "$LIST_CHECK" "${!#}" ;;
        'up '*) : ;;
        *) echo "unexpected deployment command $1" >&2; return 1 ;;
      esac
    }
    # Map the container mount points to this fixture. Refuse any absolute deletion.
    docker() (
      if [ "${!#}" = newsletter-withdrawals ]; then exec "$LIST_CHECK" newsletter-withdrawals; fi
      while [ "$1" != -ec ]; do shift; done
      cd "$live"
      case "$2" in
        'cd / && tar '*)
          mv data database
          sh -ec "cd . && ${2#*&& }"
          mv database data ;;
        *'empty /mail'*)
          local code
          code=$(printf '%s' "$2" | sed 's|/database/|./data/|g;s|empty /|empty ./|g')
          bash -ec 'sync() { :; }
            rm() {
              for f in "$@"; do case "$f" in -rf|-f|--|./media/*|./mail/*|./data/basic.sqlite*) ;; *) exit 2 ;; esac; done
              command rm "$@"
            }
          '"$code" sh "$4" ;;
        *) exit 1 ;;
      esac
    )
    # The former customer table holds address books. Customer accounts can exist without one.
    round-sql "$file" "CREATE TABLE customer(user_id TEXT);
      CREATE TABLE customer_address(user_id TEXT);
      CREATE TABLE contact_request(created_at TEXT);
      CREATE TABLE post_comment(created_at TEXT);
      INSERT INTO app_user(id,profiles,created_at) VALUES ('a','[\"ROLE_CUSTOMER\"]','$since'),('b','[\"ROLE_ADMIN\"]','$since');"
    write_note "$maintenance_note" "release $(printf '%040d' 1)
backup $backup_path
migration Version20261222200100
end"
    restore_record_counts "$RESTORE_DIGEST $RESTORE_CUTOFF"
    round-sql "$file" 'ALTER TABLE customer RENAME TO legacy_customer'
    round-sql "$file" 'ALTER TABLE customer_address RENAME TO legacy_customer_address'
    counts=$(restore_counts)
    [ "$counts" = $'0\n0\n1' ]
    restore_challenge() { echo roundtrip.test; }
    mkdir "$T_DIR/independent"
    cp "$T_DIR/newsletter-live.jsonl" "$T_DIR/independent/newsletter"
    cp "$T_DIR/account-live.jsonl" "$T_DIR/independent/account"
    # The first import installed an empty withdrawal file. Its presence is part of the proof.
    : > "$T_DIR/independent/newsletter-withdrawals.jsonl"
    local proof result kind
    proof=$(cd "$T_DIR/independent" && { echo roundtrip.test; sha256sum newsletter account newsletter-withdrawals.jsonl; } | sha256sum | cut -d' ' -f1)
    for kind in newsletter account; do
      # The archived first line is valid JSON and passes the parser. Only independent evidence knows about line two.
      cp "$T_DIR/mail/$kind-erasures.jsonl" "$live/mail/$kind-erasures.jsonl"
      set +e
      (set -e; restore_save <<< "$proof") 2> "$save/refusal"
      result=$?
      set -e
      [ "$result" = 1 ] && grep -q 'recover all complete journals' "$save/refusal" || {
        echo "expected a cutoff refusal for the shortened $kind journal" >&2
        cat "$save/refusal" >&2
        exit 1
      }
      [ ! -e "$save/present.tar" ]
      cp "$T_DIR/$kind-live.jsonl" "$live/mail/$kind-erasures.jsonl"
    done
    restore_save <<< "$proof"
    phase=$(note_line "$save/phase")
    [ "$phase" = saved ]
    tar -xOf "$save/present.tar" database/basic.sqlite > "$save/before.sqlite"
    [ "$(round-sql "$save/before.sqlite" 'SELECT site_name FROM settings')" = Present ]
    [ "$(tar -xOf "$save/present.tar" media/.present)" = present ]
    export ROUND_ACCOUNT_FAIL=1
    set +e
    (set -e; restore_import)
    result=$?
    set -e
    [ "$result" = 1 ] && grep -q ACCOUNT_REPLAY "$ROUND_CALLS" || {
      echo 'expected the first import to fail at account replay' >&2
      exit 1
    }
    [ "$(note_line "$save/phase")" = saved ]
    [ "$(round-sql "$file" 'SELECT site_name FROM settings')" = Synthetic ]
    [ ! -e "$live/media/.present" ] && [ ! -e "$live/mail/.present" ] || exit 1
    cmp "$ROUND_SOURCE/private/asset/original" "$live/media/private/asset/original"
    export ROUND_ACCOUNT_FAIL=0
    restore_import
    [ "$(note_line "$save/phase")" = ready ]
    [ "$(round-sql "$file" 'PRAGMA integrity_check')" = ok ]
    [ "$(round-sql "$file" 'SELECT site_name FROM settings')" = Synthetic ]
    [ "$(round-sql "$save/before.sqlite" 'SELECT COUNT(*) FROM legacy_customer')" = 0 ]
    for table in app_session customer_session remember_device; do
      [ "$(round-sql "$file" "SELECT COUNT(*) FROM $table")" = 0 ]
    done
    cmp "$archive" "$live/data/backups/kept"
    cmp "$ROUND_SOURCE/private/asset/original" "$live/media/private/asset/original"
    cmp "$T_DIR/account-live.jsonl" "$live/mail/account-erasures.jsonl"
    cmp "$T_DIR/newsletter-live.jsonl" "$live/mail/newsletter-erasures.jsonl"
  )
  run deployment_retry
  assert_rc 0 'deployment replaces populated SQLite and media, retains the cold copy and retries after a late replay failure'
  assert_contains "$T_ERR" 'account erasure ledger replay failed' 'the first deployment identifies the failed replay'
  assert_contains "$T_OUT" 'restore: OK' 'the deployment retry completes the real importer'
fi
restore_locks=3
for logout_case in status transport; do
  # A fresh synthetic target for each refusal; the preceding round-trip assertions are retained above.
  rm -rf "$ROUND_TARGET/var/media" "$ROUND_TARGET/var/mail"
  mkdir -p "$ROUND_TARGET/var/media"
  if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; fi
  export ROUND_LOGOUT_CASE=$logout_case
  run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
  assert_rc 1 "a logout $logout_case failure refuses the restore proof"
  assert_contains "$T_ERR" 'the sign-out of the throwaway account failed' "the $logout_case refusal names sign-out"
  if [ "$engine" = sqlite ]; then
    run round-sql "$ROUND_TARGET/var/data/basic.sqlite" 'SELECT COUNT(*) FROM app_user'
    assert_rc 0 "account cleanup after the $logout_case refusal can be checked"
    assert_eq 0 "$(cat "$T_OUT")" "the $logout_case refusal removes the throwaway account"
  else
    [ ! -e "$ROUND_TARGET/account" ] && pass "the $logout_case refusal removes the throwaway account" || fail "the $logout_case refusal leaves the throwaway account"
  fi
  restore_locks=$((restore_locks + 1))
  assert_eq "$restore_locks" "$(grep -c '^LOCK$' "$ROUND_CALLS")" "the $logout_case refusal acquires media-write"
  assert_eq "$restore_locks" "$(grep -c '^UNLOCK$' "$ROUND_CALLS")" "the $logout_case refusal releases media-write"
done
# Ambiguous outcomes must be refused before the first restored database or private Mail file is written.
for ledger_case in pending legacy orphan-terminal; do
  export ROUND_LEDGER_VALID=0
  rm -rf "$ROUND_TARGET/var/media" "$ROUND_TARGET/var/mail"
  mkdir -p "$ROUND_TARGET/var/media"
  if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
  case "$ledger_case" in
    pending) printf '%s\n' '{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-8000-000000000011","state":"pending"}' > "$T_DIR/unresolved.jsonl" ;;
    legacy) printf '%s\n' '{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00"}' > "$T_DIR/unresolved.jsonl" ;;
    orphan-terminal) printf '%s\n' '{"op":"01952120-4589-7000-8000-000000000011","state":"committed"}' > "$T_DIR/unresolved.jsonl" ;;
  esac
  chmod 600 "$T_DIR/unresolved.jsonl"
  run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/unresolved.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/unresolved.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
  assert_rc 1 "a $ledger_case outcome refuses restore"
  assert_contains "$T_ERR" 'unresolved outcomes' "the $ledger_case refusal explains source reconciliation"
  if [ "$engine" = sqlite ]; then
    [ ! -e "$ROUND_TARGET/var/data/basic.sqlite" ] && pass "the $ledger_case refusal writes no database" || fail "the $ledger_case refusal wrote a database"
  else
    [ ! -e "$ROUND_TARGET/restored.sql" ] && pass "the $ledger_case refusal writes no database" || fail "the $ledger_case refusal wrote a database"
  fi
  [ ! -e "$ROUND_TARGET/var/mail/2026/11/snapshot.eml" ] && pass "the $ledger_case refusal restores no private Mail content" || fail "the $ledger_case refusal restored private Mail content"
done
# Failure on any acknowledgment must refuse recovery before replay/drain/sign-in, without changing the original ledger.
export ROUND_LEDGER_VALID=1 ROUND_ERASURE_DRAIN_FAIL=0 ROUND_LOGOUT_CASE=success
for failure in file mail var ancestor; do
  rm -rf "$ROUND_TARGET/var/media" "$ROUND_TARGET/var/mail"
  mkdir -p "$ROUND_TARGET/var/media"
  if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
  : > "$ROUND_CALLS"
  export ROUND_JOURNAL_FAIL=$failure
  run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
  assert_rc 1 "a $failure sync failure refuses restore"
  assert_contains "$T_ERR" 'cannot durably preserve the latest deletion journal; keep workers stopped' "the $failure sync refusal requires workers to remain stopped"
  assert_not_contains "$T_OUT" 'restore: OK' "the $failure sync refusal never acknowledges recovery"
  assert_not_contains "$ROUND_CALLS" 'REPLAY_DELETIONS' "the $failure sync refusal occurs before replay"
  assert_not_contains "$ROUND_CALLS" 'DRAIN_ERASURES' "the $failure sync refusal occurs before erasure drain"
  run cmp "$T_DIR/latest-before.jsonl" "$T_DIR/latest-deletions.jsonl"
  assert_rc 0 "the $failure sync refusal leaves the latest source ledger byte-identical"
done
export ROUND_JOURNAL_FAIL=none
# Exercise both container copy boundaries: a successful short valid prefix and same-size changed UUIDs.
for failure in stage-short stage-corrupt final-short final-corrupt; do
  rm -rf "$ROUND_TARGET"; mkdir -p "$ROUND_TARGET/var/data" "$ROUND_TARGET/var/media"
  : > "$ROUND_CALLS"
  export ROUND_COPY_FAIL=$failure
  run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
  assert_rc 1 "the $failure copy cannot recover an incomplete or corrupted cutoff"
  assert_contains "$ROUND_CALLS" "COPY_FAULT ${failure%%-*}" "the $failure injection executes at the real copy boundary"
  assert_not_contains "$ROUND_CALLS" 'REPLAY_DELETIONS' "the $failure copy never reaches replay"
  assert_not_contains "$ROUND_CALLS" 'DRAIN_ERASURES' "the $failure copy never reaches erasure drain"
  assert_not_contains "$T_OUT" 'restore: OK' "the $failure copy never acknowledges recovery"
  assert_not_contains "$ROUND_CALLS" "SYNC $ROUND_TARGET/var/mail/deletions.jsonl" "the $failure copy never durably acknowledges incorrect final bytes"
  case "$failure" in stage-*)
    assert_not_contains "$ROUND_CALLS" 'VALIDATE_DELETIONS' "the $failure copy cannot pass a shorter prefix to validation"
    [ ! -e "$ROUND_TARGET/var/data/basic.sqlite" ] && [ ! -e "$ROUND_TARGET/restored.sql" ] && pass "the $failure copy writes no database" || fail "the $failure copy wrote a database"
    [ ! -e "$ROUND_TARGET/var/mail/deletions.jsonl" ] && pass "the $failure copy publishes no journal" || fail "the $failure copy published a journal" ;;
  esac
  run cmp "$T_DIR/latest-before.jsonl" "$T_DIR/latest-deletions.jsonl"
  assert_rc 0 "the $failure copy preserves the complete source journal"
done
export ROUND_COPY_FAIL=none
# The trusted source seal refuses a truncated or appended capture before any write. A file that is replaced while it is read gives its complete old
# bytes, so this change is found later: right before the journal of the target is replaced (#2284).
for mutation in truncate replace append; do
  cp "$T_DIR/latest-before.jsonl" "$T_DIR/latest-deletions.jsonl"
  rm -rf "$ROUND_TARGET"; mkdir -p "$ROUND_TARGET/var/data" "$ROUND_TARGET/var/media"
  : > "$ROUND_CALLS"
  export ROUND_CAPTURE_MUTATION=$mutation
  run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
  assert_contains "$ROUND_CALLS" 'CAPTURE_MUTATED' "the $mutation occurs during actual input capture"
  if [ "$mutation" = replace ]; then
    assert_rc 1 'a replacement during capture ends the restore'
    assert_contains "$T_ERR" 'the deletion ledger on this host changed during the restore' 'and the message names the journal'
    assert_not_contains "$ROUND_CALLS" 'REPLAY_DELETIONS' 'before anything is replayed'
  else
    assert_rc 1 "a $mutation during capture refuses recovery"
    assert_contains "$T_ERR" 'differs from the trusted export cutoff' "the $mutation refuses on completeness before parsing"
    assert_not_contains "$ROUND_CALLS" 'VALIDATE_DELETIONS' "the $mutation reaches no application validation or replay"
    [ ! -e "$ROUND_TARGET/var/data/basic.sqlite" ] && [ ! -e "$ROUND_TARGET/restored.sql" ] && pass "the $mutation writes no database" || fail "the $mutation wrote a database"
  fi
done
export ROUND_CAPTURE_MUTATION=none
# Another process replaces or truncates the journal after it was captured. Everything uses the private copy, and the change ends the restore.
for mutation in truncate replace; do
  cp "$T_DIR/latest-before.jsonl" "$T_DIR/latest-deletions.jsonl"
  rm -rf "$ROUND_TARGET/var/media" "$ROUND_TARGET/var/mail"
  mkdir -p "$ROUND_TARGET/var/media"
  if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
  export ROUND_LEDGER_MUTATION=$mutation
  : > "$ROUND_CALLS"
  run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
  assert_rc 1 "a $mutation after input capture ends the restore"
  assert_not_contains "$T_OUT" 'restore: OK' "the $mutation never reports success"
  assert_contains "$T_ERR" 'the deletion ledger on this host changed during the restore' "the $mutation is named"
  assert_eq 0 "$(wc -c < "$T_DIR/latest-deletions.jsonl" | tr -d ' ')" "the external $mutation actually occurred and restore did not overwrite it"
  assert_not_contains "$ROUND_CALLS" 'REPLAY_DELETIONS' "the $mutation reaches no replay"
done
export ROUND_LEDGER_MUTATION=none ROUND_CAPTURE_MUTATION=none
cp "$T_DIR/latest-before.jsonl" "$T_DIR/latest-deletions.jsonl"
export ROUND_LEDGER_VALID=1 ROUND_ERASURE_DRAIN_FAIL=1 ROUND_LOGOUT_CASE=success
rm -rf "$ROUND_TARGET/var/media" "$ROUND_TARGET/var/mail"
mkdir -p "$ROUND_TARGET/var/media"
if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
run "$T_ROOT/bin/restore.sh" "$archive" \
  --target roundtrip \
  --deletion-log "$T_DIR/latest-deletions.jsonl" \
  --deletion-sha256 "$(shasum -a 256 "$T_DIR/latest-before.jsonl" | cut -d' ' -f1)" \
  --account-ledger archive-only \
  --newsletter-ledger archive-only
assert_rc 1 'a failed durable erasure drain refuses the restore proof'
assert_contains "$T_ERR" 'mail erasure recovery failed: keep workers stopped' 'unfinished private cleanup requires intervention before workers resume'
assert_not_contains "$T_OUT" 'restore: OK' 'a restore with unfinished erasure work never reports success'
marked() { [ -n "$(find "$ROUND_TARGET/var/mail" -name '.restore-deletions-*')" ]; } # bin/backup.sh refuses then, and with it every deployment
marked && pass 'and its mark stays in the mail storage' || fail 'nothing shows that the restore was not finished'
for list in newsletter-erasures account-erasures; do
  run cmp "$T_DIR/mail/$list.jsonl" "$ROUND_TARGET/var/mail"/.restore-deletions-*.archive."$list.jsonl"
  assert_rc 0 "the archive copy of $list is staged even before the first replay finishes"
done
# The source is lost (#2626): the list of contact deletions is the one of the archive.
export ROUND_ERASURE_DRAIN_FAIL=0
from_the_archive() { # $1: archive, further options
  local from=$1; shift
  rm -rf "${ROUND_TARGET:?}/var/media" "${ROUND_TARGET:?}/var/mail"; mkdir -p "$ROUND_TARGET/var/media"; rm -f "$ROUND_CALLS.replayed"
  if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
  : > "$ROUND_CALLS"
  run "$T_ROOT/bin/restore.sh" "$from" --target roundtrip --deletion-log archive-only --newsletter-ledger archive-only --account-ledger archive-only "$@"
}
knows=$(ls "$T_DIR"/knows/backups/*.tar.gz)
ROUND_MIGRATION_FAIL=1 from_the_archive "$knows"
assert_rc 1 'a failed schema upgrade stops recovery'
marked && pass 'a failed migration blocks deployment' || fail 'migration failure left no marker'
assert_not_contains "$ROUND_CALLS" 'REPLAY_DELETIONS' 'migration failure prevents application replay'
assert_not_contains "$T_OUT" 'restore: OK' 'migration failure prevents success'

withdrawals=$T_DIR/newsletter-withdrawals.jsonl
printf '{"id":"018f0000-0000-7000-8000-000000000001","at":"2026-12-01T10:00:00+00:00","withdrawn":"018f0000-0000-7000-8000-000000000003","version":"v1","locale":"en"}\n' > "$withdrawals"
cp "$withdrawals" "$T_DIR/expected-withdrawals"
pair_sum=$(cat "$T_DIR/newsletter-live.jsonl" "$withdrawals" | shasum -a 256 | cut -d' ' -f1)
from_the_archive "$knows" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$newsletter_sum"
assert_rc 1 'a digest of erasures alone cannot authenticate withdrawals'
assert_not_contains "$ROUND_CALLS" 'NEWSLETTER_REPLAY' 'the wrong digest stops before replay'
for generation in 0 1; do
  export ROUND_SUBSCRIBERS=$generation
  from_the_archive "$knows" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$pair_sum"
  assert_rc 0 "recover older schema with subscriber generation $generation"
  assert_eq 'UPGRADE NEWSLETTER_REPLAY ' "$(grep -E '^(UPGRADE|NEWSLETTER_REPLAY)$' "$ROUND_CALLS" | tr '\n' ' ')" 'upgrade before replay'
  assert_not_contains "$ROUND_CALLS" NEWSLETTER_HOLD 'authenticated journal allows sending'
  run cmp "$withdrawals" "$ROUND_TARGET/var/mail/newsletter-withdrawals.jsonl"
  assert_rc 0 'the separate proof survives recovery'
done
export ROUND_UPGRADE_FAIL=1
from_the_archive "$knows" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$pair_sum"
assert_rc 1 'migration failure keeps the isolated target closed'
assert_not_contains "$ROUND_CALLS" 'NEWSLETTER_REPLAY' 'no replay against an old schema'
marked && pass 'failed migration keeps the marker' || fail 'migration failure removed the marker'
unset ROUND_SUBSCRIBERS ROUND_UPGRADE_FAIL
if [ "$engine" = mariadb ]; then
  export ROUND_FORMER=yes ROUND_SUBSCRIBERS=1
  from_the_archive "$knows" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$pair_sum"
  assert_rc 0 'former image without recovery commands opens'
  assert_contains "$ROUND_CALLS" OFF 'even authenticated evidence needs reconciliation on an old image'
  assert_contains "$T_ERR" 'Newsletter is off' 'operator sees the rollback restriction'
  run cmp "$withdrawals" "$ROUND_TARGET/var/mail/newsletter-withdrawals.jsonl"
  assert_rc 0 'old image keeps the later unsubscribe'
  export ROUND_DISABLED=0
  from_the_archive "$knows"
  assert_rc 1 'a still active module blocks reopening'
  unset ROUND_DISABLED ROUND_FORMER ROUND_SUBSCRIBERS
fi
rm "$withdrawals"
if [ "$engine" = mariadb ]; then
  export ROUND_SUBSCRIBERS=1
  from_the_archive "$knows"
  assert_rc 0 'an archive alone restores the site'
  assert_contains "$T_ERR" 'newsletter withdrawals cannot be verified' 'the warning names the missing proof'
  assert_contains "$ROUND_CALLS" NEWSLETTER_HOLD 'the newsletter stays blocked'
  ! marked && pass 'the site opens' || fail 'the restore mark remains'
  ROUND_HOLD_FAIL=1 from_the_archive "$knows"
  assert_rc 1 'an unrecorded hold cannot protect recipients'
  marked && pass 'failed hold keeps deployment blocked' || fail 'the restore mark was removed'
  from_the_archive "$knows" --newsletter-ledger "$T_DIR/newsletter-live.jsonl"
  assert_rc 0 'a three-list export restores the site'
  assert_contains "$ROUND_CALLS" NEWSLETTER_HOLD 'the legacy export cannot release campaigns'
  : > "$withdrawals"
  chmod 600 "$withdrawals"
  from_the_archive "$knows" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$newsletter_sum"
  assert_rc 0 'the verified live journal permits recovery with subscribers'
  assert_not_contains "$ROUND_CALLS" NEWSLETTER_HOLD 'verified empty history permits delivery'
  assert_contains "$T_ERR" 'archived withdrawal list is empty' 'distinguish empty from unknown'
  # A project can keep its own tag while upgrading or rolling back the starter.
  for version in 3.10.1 v3.12.0 site-v2.0.0; do
    BACKUP_RECORDS_WITHDRAWALS=false APP_VERSION="$version" MAIL_VOLUME_PATH="$T_DIR/knows/mail" BACKUP_DIR="$T_DIR/$version" run "$T_ROOT/bin/backup.sh"
    assert_rc 0 "backup from the returned installation ($version)"
    stale=$(ls "$T_DIR/$version"/*.tar.gz)
    assert_eq "$version" "$(tar -xOzf "$stale" manifest.json | jq -r .app_version)" 'manifest names the image making the backup'
    assert_eq false "$(tar -xOzf "$stale" manifest.json | jq -c .records_withdrawals)" 'the serving release lacked the writer'
    from_the_archive "$stale" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$newsletter_sum"
    assert_rc 0 "restore stale journal ($version)"
    assert_contains "$ROUND_CALLS" NEWSLETTER_HOLD "the old installation could miss withdrawals ($version)"
  done
  mkdir "$T_DIR/capability"
  tar -xzf "$knows" -C "$T_DIR/capability"
  mv "$T_DIR/capability/manifest.json" "$T_DIR/current.json"
  assert_eq true "$(jq -c .records_withdrawals "$T_DIR/current.json")" 'ordinary backup checks the running PHP image'
  for fact in true missing unknown string; do
    case "$fact" in
      true) edit='.app_version = "site-v2.0.0"' ;;
      missing) edit='.app_version = "v3.10.1" | del(.records_withdrawals)' ;;
      unknown) edit='.records_withdrawals = "unknown"' ;;
      string) edit='.records_withdrawals = "true"' ;;
    esac
    jq "$edit" "$T_DIR/current.json" > "$T_DIR/capability/manifest.json"
    tar -czf "$T_DIR/fact.tar.gz" -C "$T_DIR/capability" manifest.json db media mail
    from_the_archive "$T_DIR/fact.tar.gz" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --newsletter-sha256 "$newsletter_sum"
    assert_rc 0 "restore with recording capability $fact"
    if [ "$fact" = true ]; then
      assert_not_contains "$ROUND_CALLS" NEWSLETTER_HOLD 'site-v2.0.0 with verified history permits delivery'
    else
      assert_contains "$ROUND_CALLS" NEWSLETTER_HOLD "unproven recording capability ($fact)"
    fi
  done
  rm "$withdrawals"
  unset ROUND_SUBSCRIBERS
fi
from_the_archive "$knows"
assert_rc 0 'without the source, the archive is restored with its own list'
assert_contains "$T_ERR" 'WARNING --deletion-log archive-only: contact enquiries that were deleted after the backup come back' 'and a warning says what that means'
assert_not_contains "$T_OUT" 'recovery cutoff' 'no cutoff is claimed'
! marked && pass 'a restore that has erased everybody again leaves no mark' || fail 'the mark stays after a success'
if [ "$engine" = sqlite ]; then
  db="$ROUND_TARGET/var/data/basic.sqlite"
  assert_eq 0 "$(round-sql "$db" 'SELECT COUNT(*) FROM app_user')" 'the restored account count survives sign-in'
  # Kill the actual restore after the insert commits. Its EXIT trap cannot run on a host interruption.
  # Capture the child PID as well when backup-copy.sh starts restore.sh.
  cat > "$T_DIR/interrupt.sh" <<'SH'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
case "$0" in */bin/restore.sh) export ROUND_RESTORE_PID=$$ ;; esac
SH
  # Rollback supplies the live journals and their trusted cutoff.
  rm -rf "${ROUND_TARGET:?}/var/media" "$ROUND_TARGET/var/mail"; mkdir -p "$ROUND_TARGET/var/media"; rm -f "$db"
  BASH_ENV="$T_DIR/interrupt.sh" ROUND_VERIFY=interrupt RESTORE_WORK_DIR="$T_DIR/interrupted" run "$T_ROOT/bin/restore.sh" "$archive" \
    --target roundtrip "${restore_deletion_args[@]}" --newsletter-ledger "$T_DIR/newsletter-live.jsonl" --account-ledger "$T_DIR/account-live.jsonl"
  assert_rc 137 'restore was killed after account creation'
  assert_eq 1 "$(round-sql "$db" 'SELECT COUNT(*) FROM app_user')" 'the interrupted target still has the temporary account'
  marked && pass 'the deployment guard sees unfinished verification' || fail 'deployment would accept the temporary administrator'
  MAIL_VOLUME_PATH="$ROUND_TARGET/var/mail" BACKUP_DIR="$T_DIR/knows/interrupted" run "$T_ROOT/bin/backup.sh"
  assert_rc 1 'backup refuses the interrupted target'
  assert_contains "$T_ERR" 'a restore was not finished' 'the unfinished marker blocks backup'
  # Older restores had already cleared the marker at this point. Archive the interrupted database with unmarked mail.
  BACKUP_SQLITE_FILE="$db" MAIL_VOLUME_PATH="$T_DIR/knows/mail" BACKUP_DIR="$T_DIR/inherited" run "$T_ROOT/bin/backup.sh"
  assert_rc 0 'an older backup can contain the interrupted administrator'
  from_the_archive "$(ls "$T_DIR"/inherited/*.tar.gz)"
  assert_rc 1 'an inherited administrator prevents completion'
  assert_not_contains "$ROUND_CALLS" CREATE_ADMIN 'verification stops before creating another administrator'
  assert_contains "$T_ERR" 'dbal:run-sql' 'the operator gets an inspection command'
  assert_contains "$T_ERR" 'restore-check-' 'the operator can identify the accounts to review'
  assert_not_contains "$T_OUT" 'restore: OK' 'an inherited administrator never passes verification'
  marked && pass 'an inherited administrator blocks deployment' || fail 'the inherited administrator left no marker'
  assert_eq 1 "$(round-sql "$db" 'SELECT COUNT(*) FROM app_user')" 'the suspect account stays for operator review'
  round-sql "$db" "UPDATE app_user SET status='deactivated'" || fail 'cannot model deactivation'
  query=$(sed -n 's/^  sqlite) check="\(SELECT COUNT(.*\)" ;;$/\1/p' "$base_dir/live")
  assert_eq 1 "$(round-sql "$db" "$query")" 'the live check still sees a deactivated account'
  round-sql "$db" 'DELETE FROM app_user' || fail 'cannot remove the confirmed fixture account'
  assert_eq 0 "$(round-sql "$db" "$query")" 'permanent removal clears the live check'
  mv "$ROUND_TARGET"/var/mail/.restore-deletions-* "$ROUND_TARGET/var/data/" || fail 'cannot move the checked marker'
  BACKUP_SQLITE_FILE="$db" MAIL_VOLUME_PATH="$ROUND_TARGET/var/mail" BACKUP_DIR="$T_DIR/clean" run "$T_ROOT/bin/backup.sh"
  assert_rc 0 'a cleaned source can be backed up'
  from_the_archive "$(ls "$T_DIR"/clean/*.tar.gz)"
  assert_rc 0 'the fresh backup restores after permanent removal'
  assert_eq 0 "$(round-sql "$db" 'SELECT COUNT(*) FROM app_user')" 'the temporary account stays gone'
  round-sql "$db" "INSERT INTO app_user(email) VALUES ('restore-check-0123456789abcdeg@example.test')" || fail 'cannot prepare a similar staff address'
  assert_eq 0 "$(round-sql "$db" "$query")" 'the live check excludes a similar staff address'
  BACKUP_SQLITE_FILE="$db" MAIL_VOLUME_PATH="$T_DIR/knows/mail" BACKUP_DIR="$T_DIR/similar" run "$T_ROOT/bin/backup.sh"
  assert_rc 0 'a similar staff address can be backed up'
  from_the_archive "$(ls "$T_DIR"/similar/*.tar.gz)"
  assert_rc 0 'a nonhexadecimal suffix is not a restore account'
  assert_eq 'restore-check-0123456789abcdeg@example.test' "$(round-sql "$db" 'SELECT email FROM app_user')" 'only the original staff account remains'
  # A legitimate staff address can have exactly the generated form even when the source host is gone.
  staff_id=01952120-4589-7000-8000-000000000022
  round-sql "$db" "UPDATE app_user SET id='$staff_id', email='restore-check-0123456789abcdef@example.test', password_hash='synthetic'" || fail 'cannot prepare legitimate staff'
  original=$(round-sql "$db" 'SELECT * FROM app_user') || fail 'cannot read original staff'
  BACKUP_SQLITE_FILE="$db" MAIL_VOLUME_PATH="$T_DIR/knows/mail" BACKUP_DIR="$T_DIR/legitimate" run "$T_ROOT/bin/backup.sh"
  assert_rc 0 'legitimate staff can be backed up'
  legitimate=$(ls "$T_DIR"/legitimate/*.tar.gz)
  from_the_archive "$legitimate"
  assert_rc 1 'a matching legitimate address still needs verification'
  assert_contains "$T_ERR" 'SELECT id, email' 'inspection includes immutable IDs'
  from_the_archive "$legitimate" --verified-staff-id 01952120-4589-7000-8000-000000000023
  assert_rc 1 'another ID cannot acknowledge this account'
  marked && pass 'wrong ID keeps the marker' || fail 'wrong ID cleared the marker'
  from_the_archive "$legitimate" --verified-staff-id '*'
  assert_rc 2 'a wildcard is never a staff ID'
  mkdir "$T_DIR/collision"
  printf '#!/bin/bash\ncat >/dev/null\necho 0123456789abcdef\n' > "$T_DIR/collision/od"
  chmod +x "$T_DIR/collision/od"
  PATH="$T_DIR/collision:$PATH" from_the_archive "$legitimate" --verified-staff-id "$staff_id"
  assert_rc 1 'a generated address collision stops recovery'
  assert_contains "$T_ERR" 'unused throwaway address' 'the generated address must be free'
  assert_not_contains "$ROUND_CALLS" CREATE_ADMIN 'no creation attempted on collision'
  assert_eq "$original" "$(round-sql "$db" 'SELECT * FROM app_user')" 'cleanup preserves the colliding account'
  from_the_archive "$legitimate" --verified-staff-id "$staff_id"
  assert_rc 0 'verified staff survive a lost host restore'
  assert_contains "$T_ERR" "verified staff ID $staff_id" 'the operator record names the acknowledgement'
  assert_contains "$ROUND_CALLS" CREATE_ADMIN 'verification still creates the temporary account'
  assert_contains "$T_OUT" 'restore: OK' 'all checks complete'
  assert_eq "$original" "$(round-sql "$db" 'SELECT * FROM app_user')" 'only the unchanged original staff row and credential remain'
  ! marked && pass 'verification clears the marker' || fail 'verified restore left the marker'
  for fault in retained extra; do
    ROUND_VERIFY=$fault from_the_archive "$knows"
    assert_rc 1 "$fault account prevents completion"
    assert_not_contains "$T_OUT" 'restore: OK' "$fault account never passes verification"
    marked && pass "$fault account blocks deployment" || fail "$fault account left no marker"
    if [ "$fault" = retained ]; then
      assert_contains "$T_ERR" 'cannot verify removal' 'a successful DELETE that left the administrator fails verification'
    else
      assert_contains "$T_ERR" 'account count changed' 'another account is detected even after the administrator is removed'
    fi
  done
fi
for replay in NEWSLETTER ACCOUNT; do
  export "ROUND_${replay}_FAIL=1"; from_the_archive "$knows"; unset "ROUND_${replay}_FAIL"
  assert_rc 1 "$replay: a replay that fails ends the restore"; assert_contains "$ROUND_CALLS" "${replay}_REPLAY" "$replay: control: it was called"
  marked && pass "$replay: and the mark stays" || fail "$replay: nothing shows that the restore was not finished"
done
MAIL_VOLUME_PATH="$ROUND_TARGET/var/mail" BACKUP_DIR="$T_DIR/knows/refused" run "$T_ROOT/bin/backup.sh"
assert_rc 1 'the real backup refuses this storage'; assert_contains "$T_ERR" 'a restore was not finished' 'because of the mark'
# An older release has made a backup with such a mark in it. It says nothing about this restore, and would stop every backup of the new stack.
old="$T_DIR/knows/old"; mark=mail/.restore-deletions-run.Old123.jsonl; mkdir "$old"; tar -xzf "$knows" -C "$old"; echo entry > "$old/$mark"
jq --arg path "$mark" --arg sum "$(shasum -a 256 < "$old/$mark" | cut -d' ' -f1)" '.files += [{path: $path, size: 6, sha256: $sum}]' "$old/manifest.json" > "$old.json" && mv "$old.json" "$old/manifest.json"
(cd "$old" && COPYFILE_DISABLE=1 tar -czf "$T_DIR/knows/${knows##*/}.old.tar.gz" -- *)
from_the_archive "$T_DIR/knows/${knows##*/}.old.tar.gz"; assert_rc 0 'an archive with the mark of another restore is restored'
! marked && pass 'and the mark stays out' || fail 'the mark of the archive is in the target'
run cmp "$old/mail/2026/11/snapshot.eml" "$ROUND_TARGET/var/mail/2026/11/snapshot.eml"; assert_rc 0 'control: the mails are there'
MAIL_VOLUME_PATH="$ROUND_TARGET/var/mail" BACKUP_DIR="$T_DIR/knows/refused" run "$T_ROOT/bin/backup.sh"; assert_rc 0 'and the new stack can be backed up'
from_the_archive "$knows"; assert_rc 0 'the restore into an empty target again succeeds'
run cmp "$T_DIR/knows/mail/deletions.jsonl" "$ROUND_CALLS.replayed"
assert_rc 0 'the committed deletions of the archive are still replayed'
run cmp "$T_DIR/knows/mail/deletions.jsonl" "$ROUND_TARGET/var/mail/deletions.jsonl"
assert_rc 0 'and its list goes on in the target'
assert_not_contains "$ROUND_CALLS" RECONCILE 'nothing is open in it'
assert_eq SYNC_ALL "$(tail -n 2 "$ROUND_CALLS" | grep SYNC_ALL)" 'everything is on the disk before the restore says OK'
ROUND_SYNC_FAIL=1 from_the_archive "$knows"
assert_rc 1 'without that the restore fails'
assert_not_contains "$T_OUT" 'restore: OK' 'and does not say OK'
marked && pass 'failed storage sync keeps the marker' || fail 'marker removed before storage sync'
ROUND_VERIFY=directory from_the_archive "$knows"
assert_rc 1 'failed directory sync refuses completion'
assert_contains "$ROUND_CALLS" DIRECTORY_SYNC_AFTER_UNLINK 'the directory is synced after the marker is removed'
assert_not_contains "$T_OUT" 'restore: OK' 'an unconfirmed marker removal cannot report success'
from_the_archive "$archive"
assert_rc 0 'an archive without a list is restored as well'
assert_contains "$T_ERR" 'WARNING --deletion-log archive-only' 'with the same warning'
# The stand-in for MariaDB answers 1 for the table contact_deletion; in the SQLite database it is empty.
if [ "$engine" = sqlite ]; then assert_not_contains "$T_ERR" 'the list was lost' 'the database knows of no deletion either'
else assert_contains "$T_ERR" 'the list of contact deletions is empty, but the database knows of deleted enquiries (1): the list was lost' 'the database knows better, and a warning says so'; fi
[ -f "$ROUND_TARGET/var/mail/deletions.jsonl" ] && [ ! -s "$ROUND_TARGET/var/mail/deletions.jsonl" ] && [ ! -s "$ROUND_CALLS.replayed" ] && pass 'the list is empty then' || fail 'the empty list is missing'
# A deletion was interrupted before the backup: its outcome is open, and the original that could tell is gone.
printf '%s\n' '{"id":"01952120-4589-7000-8000-000000000003","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-8000-000000000013","state":"pending"}' >> "$T_DIR/knows/mail/deletions.jsonl"
MAIL_VOLUME_PATH="$T_DIR/knows/mail" BACKUP_DIR="$T_DIR/knows/open" run "$T_ROOT/bin/backup.sh"
assert_rc 0 'control: a backup with an open deletion exists'
export ROUND_LEDGER_VALID=0
legacy="$T_DIR/knows/legacy"
mkdir "$legacy" && tar -xzf "$(ls "$T_DIR"/knows/open/*.tar.gz)" -C "$legacy"
jq '.manifest_version = 1' "$legacy/manifest.json" > "$legacy.json" && mv "$legacy.json" "$legacy/manifest.json"
(cd "$legacy" && COPYFILE_DISABLE=1 tar -czf "$T_DIR/legacy.tar.gz" -- *)
from_the_archive "$T_DIR/legacy.tar.gz"
assert_rc 1 'a version 1 archive cannot resolve an open deletion'
assert_contains "$T_ERR" 'version-1 archive cannot resolve pending deletions' 'the refusal explains the missing recovery step'
assert_not_contains "$T_OUT" 'restore: restoring into project' 'the restore stops before import'
from_the_archive "$(ls "$T_DIR"/knows/open/*.tar.gz)"
assert_rc 0 'an open deletion does not stop the only way back'
assert_contains "$T_OUT" 'a deletion in the archive was interrupted. The restore goes on' 'and the reader learns that it goes on'
assert_eq 'RECONCILE_DELETIONS REPLAY_DELETIONS DRAIN_ERASURES' "$(grep -E 'RECONCILE|REPLAY_D|DRAIN' "$ROUND_CALLS" | paste -sd' ' -)" 'the restored database is asked before the replay'
assert_eq '{"op":"01952120-4589-7000-8000-000000000013","state":"committed"}' "$(tail -n 1 "$ROUND_CALLS.replayed")" 'and its answer is replayed'
ROUND_OUTCOME=aborted from_the_archive "$(ls "$T_DIR"/knows/open/*.tar.gz)"
assert_rc 0 'the other answer is taken as well'
assert_eq '{"op":"01952120-4589-7000-8000-000000000013","state":"aborted"}' "$(tail -n 1 "$ROUND_CALLS.replayed")" 'and replayed as it is'
ROUND_RECONCILE_FAIL=1 from_the_archive "$(ls "$T_DIR"/knows/open/*.tar.gz)"
assert_rc 1 'without an answer the restore fails'
assert_contains "$T_ERR" 'does not tell how an interrupted deletion of the archive ended' 'and says why'
assert_not_contains "$ROUND_CALLS" REPLAY_DELETIONS 'before any replay'
marked && pass 'and the mark stays' || fail 'nothing shows that the restore was not finished'
from_the_archive "$knows"
assert_rc 1 'a list of the archive that is invalid for another reason is refused'
assert_contains "$T_ERR" 'the list of contact deletions in this archive is damaged' 'the message says that the archive is the problem'
assert_contains "$T_ERR" 'Take an older one' 'and what to do'
assert_not_contains "$T_ERR" 'original live installation' 'and does not send anybody to a server that is gone'
[ ! -e "$ROUND_TARGET/restored.sql" ] && [ ! -e "$ROUND_TARGET/var/data/basic.sqlite" ] && pass 'before the database is written' || fail 'the database was written'
# A power failure has cut off the last line, with an open deletion before it. The backup says so while the server is still there.
printf '{"id":"01952120-4589-7000-8000-000000000004","at":"2026-11-1' >> "$T_DIR/knows/mail/deletions.jsonl"
MAIL_VOLUME_PATH="$T_DIR/knows/mail" BACKUP_DIR="$T_DIR/knows/cut" run "$T_ROOT/bin/backup.sh"
assert_rc 0 'a backup with a damaged list is made'
assert_contains "$T_ERR" 'Warning: the list mail/deletions.jsonl is damaged' 'with a warning'
assert_eq '# damaged mail/deletions.jsonl' "$(tail -n 1 "$T_DIR"/knows/cut/*.sha256)" 'and with a note for the copy outside the host'
from_the_archive "$(ls "$T_DIR"/knows/cut/*.tar.gz)"
assert_rc 1 'and cannot be restored without the source'
assert_contains "$T_ERR" 'Take an older one' 'the message names the way'
[ ! -e "$ROUND_TARGET/restored.sql" ] && [ ! -e "$ROUND_TARGET/var/data/basic.sqlite" ] && pass 'nothing was written' || fail 'the database was written'
export ROUND_LEDGER_VALID=1
# The copy from another machine (#2626): bin/backup-copy.sh opens it and hands it to the same bin/restore.sh.
if "$ROUND_PHP" -r 'exit(extension_loaded("sodium") ? 0 : 1);'; then
  export ROUND_ERASURE_DRAIN_FAIL=0
  rm -rf "${ROUND_TARGET:?}/var/media" "${ROUND_TARGET:?}/var/mail"
  mkdir -p "$ROUND_TARGET/var/media"
  if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
  . "$T_ROOT/bin/tests/fixtures/sealing.sh"; sealing_backend "$T_DIR/sealing"
  seal() { "$ROUND_PHP" "$T_DIR/sealing/bin/backup-seal.php" "$@" 2>/dev/null; }
  (umask 077; seal keygen > "$T_DIR/copy.key"); seal seal "$(seal public-key < "$T_DIR/copy.key")" "$archive" > "$T_DIR/copy"
  copy="$T_DIR/$(basename "$archive")-$(shasum -a 256 < "$T_DIR/copy" | cut -c1-16).sealed"; mv "$T_DIR/copy" "$copy"
  # The site has never deleted an enquiry: its export is the empty list that the real script writes.
  : > "$T_DIR/mail/.snapshot.lock" # of the backup, whose lock is a stand-in here
  export_sum=$("$ROUND_PHP" "$T_ROOT/backend/bin/mail-lock.php" "$(cd "$T_DIR/mail" && pwd -P)" --export-deletions "$T_DIR/export.jsonl" 2> "$T_DIR/export.said")
  assert_contains "$T_DIR/export.said" 'no contact enquiry has been deleted' 'control: this mail storage has no journal of deletions'
  run "$T_ROOT/bin/backup-copy.sh" restore "$copy" --key "$T_DIR/copy.key" --sha256 "$(shasum -a 256 < "$copy" | cut -d' ' -f1)" -- --target roundtrip --deletion-log "$T_DIR/export.jsonl" --deletion-sha256 "$export_sum" \
    --account-ledger "$T_DIR/account-live.jsonl" --newsletter-ledger "$T_DIR/newsletter-live.jsonl"
  assert_rc 0 'an encrypted copy from another machine is restored by the real bin/restore.sh'
  assert_contains "$T_OUT" 'restore: OK' 'which reaches its final proof'
  assert_contains "$T_ERR" "Notice: the deletion ledger has no entry ($T_DIR/export.jsonl)" 'an empty list is not taken without a word'
  run cmp "$ROUND_SOURCE/private/asset/original" "$ROUND_TARGET/var/media/private/asset/original"
  assert_rc 0 'the original is back'
  assert_eq '' "$(ls -A "$T_DIR/work")" 'and nothing of the opened archive stays'
  # A newer encrypted export is the only surviving source of the three post-backup erasures.
  if "$ROUND_PHP" -r 'exit(PHP_VERSION_ID >= 80300 ? 0 : 1);'; then
    rm -rf "${ROUND_TARGET:?}/var/media" "${ROUND_TARGET:?}/var/mail"; mkdir -p "$ROUND_TARGET/var/media"
    if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
    mkdir "$T_DIR/live"
    cp "$T_DIR/latest-before.jsonl" "$T_DIR/live/deletions.jsonl"
    cp "$T_DIR/account-live.jsonl" "$T_DIR/live/account-erasures.jsonl"
    cp "$T_DIR/newsletter-live.jsonl" "$T_DIR/live/newsletter-erasures.jsonl"
    cp "$T_DIR/expected-withdrawals" "$T_DIR/live/newsletter-withdrawals.jsonl"
    chmod 600 "$T_DIR/live/"*.jsonl
    snapshot=roundtrip-erasures-$(date -u +%Y%m%dT%H%M%SZ).lists
    "$ROUND_PHP" "$T_ROOT/backend/bin/mail-lock.php" "$(cd "$T_DIR/live" && pwd -P)" --seal-erasures "$(seal public-key < "$T_DIR/copy.key")" "$snapshot" <<< first > "$T_DIR/sealed" 2> "$T_DIR/receipt"
    sum=$(awk '/^backup-seal: sealed=/ {print $3}' "$T_DIR/receipt")
    snapshot=$snapshot-${sum:0:16}.sealed
    mv "$T_DIR/sealed" "$T_DIR/$snapshot"
    rm -r "$T_DIR/live"
    : > "$ROUND_CALLS"; rm -f "$ROUND_CALLS.replayed"
    run "$T_ROOT/bin/backup-copy.sh" restore "$copy" --key - --sha256 "$(shasum -a 256 < "$copy" | cut -d' ' -f1)" \
      --erasures "$snapshot" --erasures-sha256 "$sum" -- --target roundtrip < "$T_DIR/copy.key"
    assert_rc 0 'the isolated restore takes the timer snapshot after host loss'
    run cmp "$T_DIR/expected-withdrawals" "$ROUND_TARGET/var/mail/newsletter-withdrawals.jsonl"
    assert_rc 0 'the later withdrawal survives loss of the source host'
    run cmp "$T_DIR/latest-before.jsonl" "$ROUND_CALLS.replayed"
    assert_rc 0 'both post-backup contact deletions reached replay'
    for area in newsletter account; do
      run cmp "$T_DIR/$area-live.jsonl" "$ROUND_TARGET/var/mail/$area-erasures.jsonl"
      assert_rc 0 "$area replay has the later erasure"
    done
    assert_contains "$ROUND_CALLS" NEWSLETTER_REPLAY 'newsletter erasures replayed before restart'
    assert_contains "$ROUND_CALLS" ACCOUNT_REPLAY 'account erasures replayed before restart'
    assert_eq '' "$(ls -A "$T_DIR/work")" 'the decrypted lists and archive are gone'
  fi
  # The host is gone: somebody has the copy and the private key, and nothing else.
  rm -rf "${ROUND_TARGET:?}/var/media" "${ROUND_TARGET:?}/var/mail"; mkdir -p "$ROUND_TARGET/var/media"
  if [ "$engine" = sqlite ]; then rm -f "$ROUND_TARGET/var/data/basic.sqlite"; else rm -f "$ROUND_TARGET/restored.sql"; fi
  run "$T_ROOT/bin/backup-copy.sh" restore "$copy" --key - --sha256 unknown -- --target roundtrip --deletion-log archive-only --newsletter-ledger archive-only --account-ledger archive-only < "$T_DIR/copy.key"
  assert_rc 0 'the copy and the private key are enough for the restore'
  assert_contains "$T_ERR" 'Notice: the archive holds no deletion ledger' 'nor one that the archive does not have'
  assert_eq 3 "$(grep -c 'WARNING.*\(archive-only\|account erasures\)' "$T_ERR")" 'with one warning for each of the three lists'
  if [ "$engine" = sqlite ]; then
    # The documented lost-host command, including the image and the digest from the copy log.
    rm -rf "${ROUND_TARGET:?}/var/media" "$ROUND_TARGET/var/mail"; mkdir -p "$ROUND_TARGET/var/media"; rm -f "$db"
    BASH_ENV="$T_DIR/interrupt.sh" ROUND_VERIFY=interrupt RESTORE_WORK_DIR="$T_DIR/lost-host" \
      run "$T_ROOT/bin/backup-copy.sh" --image roundtrip/php:restore restore "$copy" --key - --sha256 "$(shasum -a 256 < "$copy" | cut -d' ' -f1)" -- \
      --target roundtrip --deletion-log archive-only --newsletter-ledger archive-only --account-ledger archive-only < "$T_DIR/copy.key"
    assert_rc 137 'lost host propagates interruption through backup-copy'
    assert_eq 1 "$(round-sql "$db" 'SELECT COUNT(*) FROM app_user')" 'lost host reached administrator creation'
    marked && pass 'lost host stays blocked' || fail 'lost host lost the marker'
    MAIL_VOLUME_PATH="$ROUND_TARGET/var/mail" BACKUP_DIR="$T_DIR/lost-backup" run "$T_ROOT/bin/backup.sh"
    assert_rc 1 'backup refuses the interrupted lost host'
    assert_contains "$T_ERR" 'a restore was not finished' 'the lost host marker blocks backup'
  fi
else echo '  SKIP the restore of an encrypted copy: PHP has no sodium here'; fi
done
T_DIR=$base_dir
finish
