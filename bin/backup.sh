#!/usr/bin/env bash
# Backup of the active database engine and the media folders into one time-stamped archive with manifest.json (R-23-25).
# Usage: bin/backup.sh [--db mariadb|postgres|sqlite] [--if-database-exists] [--result-file <path>] [--runtime | --container]
# --container runs the backup inside <APP_NAME>_php as the container user (the supported way on staging and production hosts, where
# the media volume belongs to that user): the archive is written to the container's data volume, exactly like the CD path.
# Requires jq. Environment: BACKUP_DIR (default docker-data/backups), BACKUP_KEEP (that many of the newest archives stay) and
# BACKUP_KEEP_DAYS (so does every archive of these last days, 0 = the age does not count): 14 and 14, with DOCKER_MODE dev or staging 5 and 0.
# BACKUP_PROTECT (set, whatever it says: a migration has closed the site, and nothing is removed; it names the backup from before it), BACKUP_SQLITE_FILE (host file instead of the php container, for native runs), DOCKER_ENV_FILE, MEDIA_VOLUME_PATH, APP_VERSION and APP_COMMIT (recorded as given).
# The engines are reached with `docker exec` into <APP_NAME>_mariadb, _postgres or _php: the password is read inside the
# container from its own environment, so none appears in an argument, a file or the log. The archive is written under a
# unique hidden temporary name, verified by unpacking it, and only then published by an atomic hard link (never overwrites); any failure exits non-zero without a final archive.
set +x
set -eu -o pipefail
umask 077
unset volume_proof
volume_pid= volume_proof= inherit=0
. "$(dirname "$0")/_base.sh"
. "$(dirname "$0")/_project.sh"
die() { echo "backup: $1" >&2; exit "${2:-1}"; }
engine=''; if_exists=0; result_file=''; runtime=0; in_container=0; sqlite_path=''
while [ $# -gt 0 ]; do
  case "$1" in
    --db) [ $# -ge 2 ] || die '--db needs a value' 2; engine=$2; shift 2 ;;
    --if-database-exists) if_exists=1; shift ;;
    # Internal to db-migrate.sh. Only the host backup needs the path checked against Compose.
    --verified-sqlite-path) [ -n "${2:-}" ] || die '--verified-sqlite-path needs a path' 2; sqlite_path=$2; shift 2 ;;
    --runtime) runtime=1; shift ;;
    --migration-owner-stdin) inherit=1; shift ;;
    --container) in_container=1; shift ;;
    --result-file) [ $# -ge 2 ] || die '--result-file needs a path' 2; result_file=$2; shift 2 ;;
    *) die 'usage: bin/backup.sh [--db mariadb|postgres|sqlite] [--if-database-exists] [--result-file <path>] [--runtime | --container]' 2 ;;
  esac
done
if [ -n "$sqlite_path" ]; then
  [ "$engine" = sqlite ] && [ "$runtime" = 0 ] && [ "$in_container" = 0 ] && [ -z "${BACKUP_SQLITE_FILE:-}" ] ||
    die '--verified-sqlite-path requires a host backup of the SQLite container' 2
fi
[ "$in_container" = 0 ] || [ "$runtime" = 0 ] || die '--container and --runtime exclude each other' 2
[ "$in_container" = 0 ] || [ -z "$result_file" ] || die '--result-file is not available with --container (the archive stays in the container)' 2
[ "$in_container" = 1 ] || command -v jq >/dev/null 2>&1 || die 'jq is required' 2
busy='a migration or backup of this stack is still running, or its data volume cannot be locked; retry after migration'
# A proof travels only on stdin. The digest on the volume is useful only
# while the migration holds its exclusive directory lock.
check_owner='
  $dir=$argv[1];
  $path=$dir."/.migration-owner";
  $lock=fopen($dir,"r");
  if (!$lock || flock($lock,LOCK_SH|LOCK_NB,$busy) || !$busy || is_link($path) || !is_file($path)
      || !($file=fopen($path,"r")) || flock($file,LOCK_SH|LOCK_NB,$busy) || !$busy
      || !hash_equals(hash("sha256",trim(fgets(STDIN))),fread($file,65))) exit(1);'
if [ "$runtime" = 1 ]; then
  # Runtime configuration is already resolved by the console; there is no .env file in an image.
  env_get() { local key=$1 value; value=${!key:-}; printf '%s' "${value:-${2:-}}"; }
else
  load_project_env
  . "$(dirname "$0")/lib/stack-work.sh"
  stack_dir=$(stack_directory "$ENV_FILE") || die 'cannot find the directory of the stack'
  [ "$inherit" = 0 ] || [ -n "${MIGRATION_STACK_LOCK:-}" ] || die 'missing migration stack lock'
  mode=exclusive
  if [ -z "${MIGRATION_STACK_LOCK:-}" ] && [ -n "${BACKUP_SQLITE_FILE:-}" ]; then mode=shared; fi
  stack_work_lock "$stack_dir" 60 'The backup' "${MIGRATION_STACK_LOCK:-}" "$mode" || die 'a deployment, migration or another backup of this stack is still running, or flock is missing; no backup was made'
  # After the wait for the lock: a deployment may have closed the site meanwhile. With --container backup_settings asks, below.
  [ "$in_container" = 1 ] || closed_site "$stack_dir"
fi
if [ "$inherit" = 1 ]; then
  IFS= read -r -t 5 volume_proof && [ "${#volume_proof}" = 64 ] || die 'missing migration owner'
fi
exec < /dev/null # docker exec -i must not consume any further caller input
if [ "$in_container" = 1 ]; then
  # Same call as bin/deploy-host.sh: bin/ lives in /var/www/html, while the image's working directory is backend/ (hence -w).
  capp=$(env_get APP_NAME basic)
  case "$capp" in ''|*[!A-Za-z0-9_.-]*) die 'APP_NAME has invalid characters' 2 ;; esac
  cargs=(--runtime); [ -z "$engine" ] || cargs+=(--db "$engine"); [ "$if_exists" = 0 ] || cargs+=(--if-database-exists)
  [ "$inherit" = 0 ] || cargs+=(--migration-owner-stdin)
  backup_settings "$stack_dir" || die 'cannot read the settings of the backup'
  copts=(-w /var/www/html ${backup_options[@]+"${backup_options[@]}"})
  . "$(dirname "$0")/lib/worker-pause.sh"
  trap 'rc=$?; trap - EXIT; workers_resume || rc=1; exit "$rc"' EXIT
  trap 'exit 130' INT TERM HUP
  workers_pause "$capp" || die 'the workers cannot be paused; no backup was made'
  echo "backup: running inside ${capp}_php; the archive stays in its data volume (/var/www/html/backend/var/data/backups)"
  # An end without an error is not enough: who relies on this backup needs the line that names the archive.
  send_owner() { if [ "$inherit" = 1 ]; then printf '%s\n' "$volume_proof"; fi; }
  if send_owner | docker exec -i "${copts[@]}" "${capp}_php" bash bin/backup.sh "${cargs[@]}" | {
    named=1
    while IFS= read -r line || [ -n "$line" ]; do
      printf '%s\n' "$line"
      case "$line" in 'backup: wrote '*) named=0 ;; 'backup: no SQLite database yet'*) [ "$if_exists" = 0 ] || named=0 ;; esac
    done
    exit "$named"
  }; then exit; else states=("${PIPESTATUS[@]}"); fi
  [ "${states[1]}" = 0 ] || die "no complete backup from ${capp}_php; the lines above say why" "${states[1]}"
  die "${capp}_php reports no error and names no archive, so there is no backup"
fi
[ -n "$engine" ] || engine=$(env_get DB mariadb)
case "$engine" in mariadb|postgres|sqlite) ;; *) die 'engine must be mariadb, postgres or sqlite' 2 ;; esac
# Only dev and stage may lose young archives by number. A missing or unknown mode counts as production.
mode=${DOCKER_MODE:-$(env_get DOCKER_MODE prod)}
case "$mode" in dev|staging) keep=5 keep_days=0 ;; *) keep=14 keep_days=14 ;; esac
keep_setting=${BACKUP_KEEP:-$(env_get BACKUP_KEEP)}; keep=${keep_setting:-$keep}; keep_setting=${keep_setting:+is $keep_setting}
case "$keep" in ''|*[!0-9]*) die 'BACKUP_KEEP must be a positive number' 2 ;; esac
keep=$((10#$keep)); [ "$keep" -ge 1 ] || die 'BACKUP_KEEP must be a positive number' 2
days_setting=${BACKUP_KEEP_DAYS:-$(env_get BACKUP_KEEP_DAYS)}; keep_days=${days_setting:-$keep_days}; days_setting=${days_setting:+is $days_setting}
case "$keep_days" in ''|*[!0-9]*|?????*) die 'BACKUP_KEEP_DAYS must be a number of days from 0 to 9999' 2 ;; esac
keep_days=$((10#$keep_days))
app=$(env_get APP_NAME basic)
case "$app" in ''|*[!A-Za-z0-9_.-]*) die 'APP_NAME has invalid characters' 2 ;; esac
default_backup="$PROJECT_DIR/docker-data/backups"
[ "$runtime" = 0 ] || default_backup="$PROJECT_DIR/backend/var/data/backups"
backup_dir=${BACKUP_DIR:-$(env_get BACKUP_DIR "$default_backup")}
case "$backup_dir" in /*) ;; *) backup_dir="$PROJECT_DIR/$backup_dir" ;; esac
# In a container and in a native run (BACKUP_SQLITE_FILE) media and mail lie in backend/var, unless the caller names another place. The .env names the
# folders of the Docker stack, so it only counts for that one.
local_sqlite=${BACKUP_SQLITE_FILE:-}
case "$local_sqlite" in -*) local_sqlite=./$local_sqlite ;; esac # a file, no option of php
if [ "$runtime" = 1 ] || [ -n "$local_sqlite" ]; then
  media=${MEDIA_VOLUME_PATH:-backend/var/media}
  mail=${MAIL_VOLUME_PATH:-backend/var/mail}
else
  media=${MEDIA_VOLUME_PATH:-$(env_get MEDIA_VOLUME_PATH ./docker-data/media)}
  mail=${MAIL_VOLUME_PATH:-$(env_get MAIL_VOLUME_PATH ./docker-data/mail)}
fi
case "$media" in /*) ;; *) media="$PROJECT_DIR/$media" ;; esac
case "$mail" in /*) ;; *) mail="$PROJECT_DIR/$mail" ;; esac
[ -n "$sqlite_path" ] || sqlite_path=$(env_get SQLITE_PATH var/data/basic.sqlite)
case "$sqlite_path" in /*|*..*|*[!A-Za-z0-9_./-]*) die 'SQLITE_PATH must be a relative path without ..' 2 ;; esac
if [ "$runtime" = 1 ]; then
  [ -n "$local_sqlite" ] || local_sqlite="$PROJECT_DIR/backend/$sqlite_path"
  export PGHOST="${PG_HOST:-localhost}" PGPORT="${PG_PORT:-5432}" PGDATABASE="${PG_NAME:-}" PGUSER="${PG_USER:-}" PGPASSWORD="${PG_PASSWORD:-}"
fi
if command -v sha256sum >/dev/null 2>&1; then sha() { sha256sum "$@"; }; else sha() { shasum -a 256 "$@"; }; fi
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# GNU and busybox take one form of stat, a Mac the other. The times carry the fraction of the second.
. "$(dirname "$0")/lib/fs-probe.sh"   # fs_probe: present, absent or error for one path (three explicit outcomes)
if ! on_a_mac; then entry_facts=(stat -c '%F|%a|%u|%i|%s|%y|%z|%n') file_size=(stat -c %s)
else entry_facts=(stat -f '%HT|%Lp|%u|%i|%z|%Fm|%Fc|%N') file_size=(stat -f %z); fi

# Only grep inside the image can interpret status 1 as a successful negative.
# Docker itself can return 1 without ever starting the command.
ledger=backend/src/Core/Newsletter/Infrastructure/Retention/FilesystemNewsletterErasureLedger.php
writer_probe='if grep -F newsletter-withdrawals.jsonl "$1" >/dev/null; then echo true
  elif [ "$?" -eq 1 ]; then echo false
  else exit 2; fi'
if [ "${BACKUP_RECORDS_WITHDRAWALS+set}" = set ]; then
  records_withdrawals=$BACKUP_RECORDS_WITHDRAWALS
elif [ "$runtime" = 1 ] || { [ "$engine" = sqlite ] && [ -n "$local_sqlite" ]; }; then
  records_withdrawals=$(sh -c "$writer_probe" sh "$PROJECT_DIR/$ledger") || die "cannot check newsletter withdrawals in $ledger"
else
  records_withdrawals=$(docker exec -i "${app}_php" sh -c "$writer_probe" sh "/var/www/html/$ledger" </dev/null) ||
    die "cannot check newsletter withdrawals in ${app}_php/$ledger"
fi
case "$records_withdrawals" in true|false) ;; *) die 'invalid newsletter withdrawal writer response' ;; esac

data_dir="$PROJECT_DIR/backend/var/data"
if [ "$inherit" = 1 ]; then
  if [ "$runtime" = 1 ]; then
    printf '%s\n' "$volume_proof" | php -r "$check_owner" "$data_dir" || die "$busy"
  else
    printf '%s\n' "$volume_proof" | docker exec -i "${app}_php" php -r "$check_owner" /var/www/html/backend/var/data || die "$busy"
  fi
elif [ "$runtime" = 1 ] || { [ "$engine" = sqlite ] && [ -n "$local_sqlite" ]; }; then
  # The shell keeps the same open description as PHP until the backup exits.
  # Native SQLite can live in a checkout without a Docker data directory.
  if [ "$runtime" = 1 ] || [ -d "$data_dir" ]; then
    if [ "$runtime" = 1 ]; then mkdir -p "$data_dir" || die "cannot prepare $data_dir for the backup lock"; fi
    exec 4< "$data_dir" || die "$busy"
    php -r 'if (!flock(fopen("php://fd/4","r"),LOCK_SH|LOCK_NB)) exit(1);' || die "$busy"
  fi
else
  volume_lock "$app" backup || die "$busy"
  trap 'rc=$?; trap - EXIT; volume_unlock || rc=1; exit "$rc"' EXIT
fi

# --- engine access -----------------------------------------------------------------------------------------------------
container=${app}_$engine
if [ "$engine" = sqlite ]; then container=${app}_php; [ -z "$local_sqlite" ] || container=''; fi
[ "$runtime" = 0 ] || container=''
# Every probe has three explicit outcomes: present, absent or error. Only a confirmed "absent" may skip anything (and only the
# SQLite file under --if-database-exists, or the migrations table); an "error" always stops the run.
container_state() { # prints running, stopped or error (the probe itself failed)
  local out
  out=$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null) || { echo error; return 0; }
  case "$out" in true) echo running ;; false) echo stopped ;; *) echo error ;; esac
}
if [ -n "$container" ]; then
  case "$(container_state)" in
    running) ;;
    stopped) die "container $container is not running" ;;
    *) die "cannot inspect container $container" ;;
  esac
fi
run_in() { if [ -n "$container" ]; then docker exec -i "$container" "$@"; else "$@"; fi; }
sqlite_target=$local_sqlite; [ -n "$sqlite_target" ] || sqlite_target=/var/www/html/backend/$sqlite_path
# PHP is the SQLite client: the php image has no sqlite3 binary, and SQLite3::backup() is the online backup API. The snapshot is
# consistent while the worker writes, but only if the source connection waits for a writer's lock: without a busy timeout
# SQLite3::backup() fails at once with "source database is busy" whenever a commit is in flight (journal mode DELETE), which
# made the demo import's backup fail intermittently (#1532). Every read of the live file therefore waits up to 30 s.
# Its temporary copies (first the snapshot, later the one that is checked) lie in one fixed folder beside the database, on the data volume: the php
# container's /tmp is a 64 MiB tmpfs and its root is read-only. php makes the folder with mkdir, which fails when anything is there, and holds a lock on it as
# long as it lives. The shutdown function removes its files by name and the folder with rmdir on every exit path, and one that stays ends the run with a
# word. After a signal the trap below removes what is left (sqlite_rest), but only the very folder that php has reported as made (its inode number), and after
# KILL or a power failure the next backup does.
case "$sqlite_target" in */*) sqlite_dir=${sqlite_target%/*}; sqlite_dir=${sqlite_dir:-/} ;; *) sqlite_dir=. ;; esac
sqlite_place=.${sqlite_target##*/}.basic-backup copying=''
sqlite_names='$ours=["snapshot","snapshot-journal","snapshot-wal","snapshot-shm"];'
sqlite_prelude=$sqlite_names'function wd($d){global $ours,$lock;if(!mkdir($d,0700))throw new Exception("no temp dir");$lock=@fopen($d,"r");clearstatcache();if(!$lock||!flock($lock,LOCK_EX|LOCK_NB)||fstat($lock)["ino"]!==(@lstat($d)["ino"]??0))throw new Exception("no temp dir");$made="temporary copy made ".fstat($lock)["ino"]."\n";if(@fwrite(STDERR,$made)!==strlen($made))throw new Exception("no temp dir");register_shutdown_function(function()use($d,$ours){foreach($ours as $x)@unlink("$d/$x");if(!@rmdir($d)){fwrite(STDERR,"temporary copy remains");exit(1);}});return "$d/snapshot";}'
sqlite_dump=$sqlite_prelude'$s=new SQLite3($argv[1],SQLITE3_OPEN_READWRITE);$s->enableExceptions(true);$s->busyTimeout(30000);$t=wd($argv[2]);$d=new SQLite3($t);$d->enableExceptions(true);$s->backup($d);$d->close();readfile($t);'
# Exceptions are on: any failure other than a genuinely absent migrations table (checked in sqlite_master) exits non-zero.
sqlite_meta='$s=new SQLite3($argv[1],SQLITE3_OPEN_READWRITE);$s->enableExceptions(true);$s->busyTimeout(30000);if($s->querySingle("SELECT COUNT(*) FROM sqlite_master WHERE type=\"table\" AND name=\"doctrine_migration_versions\"")==0){echo "0\t\n";exit(0);}$r=$s->querySingle("SELECT COUNT(*) AS c, MAX(version) AS v FROM doctrine_migration_versions",true);echo $r["c"],"\t",$r["v"],"\n";'
sqlite_check=$sqlite_prelude'$t=wd($argv[3]);$i=fopen("php://stdin","rb");if(!$i||file_put_contents($t,$i)!==(int)$argv[2])throw new Exception("the dump cannot be read completely");$d=new SQLite3($t,SQLITE3_OPEN_READONLY);$d->enableExceptions(true);$r=$d->querySingle("PRAGMA integrity_check");exit($r==="ok"?0:1);'

db_dump() { # streams the dump to stdout; only connection access differs between host and runtime
  case "$engine:$runtime" in
    mariadb:1) mariadb-dump --defaults-extra-file="$work/client.cnf" --single-transaction --routines --events --triggers --databases "$DB_NAME" ;;
    mariadb:0) run_in sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb-dump --user=root --single-transaction --routines --events --triggers --databases "$MARIADB_DATABASE"' ;;
    postgres:1) pg_dump --format=custom ;;
    postgres:0) run_in sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom' ;;
    sqlite:*) run_in php -r "$sqlite_dump" "$sqlite_target" "$sqlite_dir/$sqlite_place" ;;
  esac
}
db_meta() { # prints "<executed migrations>\t<latest migration>"; only a missing table counts as 0 and empty
  local out rc=0 err="$work/meta.err"
  case "$engine:$runtime" in
    mariadb:1) out=$(mariadb --defaults-extra-file="$work/client.cnf" --batch --raw --skip-column-names "$DB_NAME" -e "SELECT COUNT(*), MAX(version) FROM doctrine_migration_versions" 2>"$err") || rc=$? ;;
    mariadb:0) out=$(run_in sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --user=root --batch --raw --skip-column-names "$MARIADB_DATABASE" -e "SELECT COUNT(*), MAX(version) FROM doctrine_migration_versions"' 2>"$err") || rc=$? ;;
    postgres:1) out=$(psql --no-psqlrc --tuples-only --no-align --field-separator="$(printf "\t")" -c "SELECT COUNT(*), MAX(version) FROM doctrine_migration_versions" 2>"$err") || rc=$? ;;
    postgres:0) out=$(run_in sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --no-psqlrc --tuples-only --no-align --field-separator="$(printf "\t")" -c "SELECT COUNT(*), MAX(version) FROM doctrine_migration_versions"' 2>"$err") || rc=$? ;;
    sqlite:*) run_in php -r "$sqlite_meta" "$sqlite_target"; return ;;
  esac
  if [ "$rc" -ne 0 ]; then
    grep -i "doesn't exist\|does not exist" "$err" | grep -q doctrine_migration_versions || return 1
    printf '0\t\n'; return 0
  fi
  printf '%s\n' "$out" | sed 's/NULL$//'
}
db_scalar() { # Fixed SQL only. The catalogue query returns one JSON value per line.
  case "$engine:$runtime" in
    sqlite:*) run_in php -r '$d=new SQLite3($argv[1],SQLITE3_OPEN_READONLY);$d->enableExceptions(true);$d->busyTimeout(30000);$r=$d->query($argv[2]);while($row=$r->fetchArray(SQLITE3_NUM))echo $row[0],"\n";' "$sqlite_target" "$1" ;;
    mariadb:1) mariadb --defaults-extra-file="$work/client.cnf" --batch --raw --skip-column-names "$DB_NAME" -e "$1" ;;
    mariadb:0) run_in sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --user=root --batch --raw --skip-column-names "$MARIADB_DATABASE" -e "$1"' sh "$1" ;;
    postgres:1) psql --no-psqlrc --tuples-only --no-align -c "$1" ;;
    postgres:0) run_in sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --no-psqlrc --tuples-only --no-align -c "$1"' sh "$1" ;;
  esac
}
db_table_count() {
  case "$engine" in
    sqlite) db_scalar "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name$1" ;;
    mariadb) db_scalar "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name$1" ;;
    postgres) db_scalar "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name$1" ;;
  esac
}
db_schema() {
  # Only names. JSON keeps identifiers with delimiters or newlines in their own rows.
  local query
  case "$engine" in
    sqlite) query="SELECT json_array(version,NULL) FROM doctrine_migration_versions UNION ALL
      SELECT json_array(t.name,c.name) FROM sqlite_master t JOIN pragma_table_info(t.name) c WHERE t.type='table'" ;;
    mariadb) query="SELECT JSON_ARRAY(version,NULL) FROM doctrine_migration_versions UNION ALL
      SELECT JSON_ARRAY(c.table_name,c.column_name) FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema,table_name)
      WHERE c.table_schema=DATABASE() AND t.table_type='BASE TABLE'" ;;
    postgres) query="SELECT json_build_array(version,NULL) FROM doctrine_migration_versions UNION ALL
      SELECT json_build_array(c.table_name,c.column_name) FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema,table_name)
      WHERE c.table_schema=current_schema() AND t.table_type='BASE TABLE'" ;;
  esac
  if [ -n "$container" ]; then
    db_scalar "$query" | docker exec -i "${app}_php" php /var/www/html/backend/bin/backup-schema.php --snapshot
  else
    db_scalar "$query" | php "$PROJECT_DIR/backend/bin/backup-schema.php" --snapshot
  fi
}
check_installation() {
  # The same base data as restore.sh. A fresh stack can have no staff accounts.
  local ready
  ready=$(db_schema) || return 1
  case "$ready" in complete) ;; incomplete) return 0 ;; *) return 1 ;; esac
  ready=$(db_scalar "SELECT COUNT(*) FROM doctrine_migration_versions WHERE version LIKE '%Version20261105000100'") || return 1
  case "$ready" in
    0) ;;
    1) ready=$(db_scalar "SELECT COUNT(*) FROM (SELECT 1 FROM legal_revision WHERE live = 1 GROUP BY kind, locale HAVING COUNT(*) > 1) d") || return 1
       case "$ready" in 0) ;; ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac ;;
    *) return 1 ;;
  esac
  ready=$(db_scalar "SELECT CASE WHEN (SELECT COUNT(*) FROM operators) = 1 AND
    EXISTS (SELECT 1 FROM settings WHERE id = 1 AND LENGTH(site_name) > 0) THEN 1 ELSE 0 END") || return 1
  case "$ready" in 1) installation_ready=true ;; 0) ;; *) return 1 ;; esac
}
db_verify() { # $1: unpacked dump; it must be non-empty and parseable
  [ -s "$1" ] || return 1
  case "$engine" in
    mariadb) head -n 3 "$1" | grep -q 'MariaDB dump' && tail -n 5 "$1" | grep -q '^-- Dump completed' ;;
    postgres) run_in pg_restore --file=- < "$1" > /dev/null ;; # reads all of it; --list reads the beginning only and takes half a dump for a whole one
    sqlite) [ "$(head -c 15 "$1")" = 'SQLite format 3' ] && run_in php -r "$sqlite_check" "$sqlite_target" "$(wc -c < "$1" | tr -d ' ')" "$sqlite_dir/$sqlite_place" < "$1" ;;
  esac
}

sqlite_file_state() { # prints present, absent or error: absent only when a command that ran successfully says so
  local out
  out=$(run_in sh -c "$fs_probe" sh -f "$sqlite_target" 2>/dev/null) || { echo error; return 0; }
  case "$out" in present|absent) echo "$out" ;; *) echo error ;; esac
}
# MariaDB and PostgreSQL have no skip: their container is confirmed running above and a missing database fails the dump.
if [ "$engine" = sqlite ] && [ "$if_exists" -eq 1 ]; then
  case "$(sqlite_file_state)" in
    absent) echo 'backup: no SQLite database yet, nothing to back up'; exit 0 ;;
    present) ;;
    *) die "cannot check whether the SQLite database exists" ;;
  esac
fi

# Removes the place of the copies when nobody works in it, and never anything else: a real folder of this user that holds nothing but our four names, each a
# regular file. Only these names are removed, and rmdir takes no folder with something in it. It works from inside and under the lock of that folder, so
# neither a link nor another backup can take its place meanwhile. Prints "removed", or nothing when there is no such folder. Nothing was removed when it
# ends with 3 (it is not ours) or 4 (a backup is working there, or it is not the folder with the inode number $1).
sqlite_rest() { # $1: inode number, or nothing
  run_in php -r "$sqlite_names"'if(!@chdir($argv[1]))exit(1);$n="./".$argv[2];if(!$s=@lstat($n))exit(0);if(!in_array($argv[3],["",(string)$s["ino"]],true))exit(4);
    if(($s["mode"]&0170000)!==0040000||$s["uid"]!==posix_geteuid()||!$lock=@fopen($n,"r"))exit(3);
    if(!flock($lock,LOCK_EX|LOCK_NB,$busy))exit($busy?4:1);
    if(!@chdir($n)||stat(".")["ino"]!==$s["ino"]||fstat($lock)["ino"]!==$s["ino"])exit(4);
    if(!$all=@scandir("."))exit(1);
    foreach($all as $x)if($x!=="."&&$x!==".."&&(!in_array($x,$ours,true)||is_link($x)||!is_file($x)))exit(3);
    foreach($ours as $x)if(in_array($x,$all,true)&&!@unlink($x))exit(1);
    if(!@chdir("..")||!@rmdir($n))exit(1);echo "removed";' "$sqlite_dir" "$sqlite_place" "${1:-}" < /dev/null
}

# --- staging and manifest ----------------------------------------------------------------------------------------------
case "$(host_state -d "$backup_dir")" in
  present)
    # The archives hold the whole database (#518): an existing directory must be ours and closed to group and others.
    [ -O "$backup_dir" ] || die "the backup directory $backup_dir is not owned by this user"
    perm=$(ls -ldL "$backup_dir" | cut -c1-10) || die "cannot read the mode of $backup_dir"
    case "$perm" in d???------) ;; *) die "the backup directory $backup_dir is accessible to group or others ($perm): chmod 700 $backup_dir" ;; esac ;;
  absent) mkdir -p -m 700 "$backup_dir" || die "cannot create $backup_dir" ;; # on_disk below also takes the names of new directories
  *) die "cannot check the backup directory $backup_dir" ;;
esac
started=$(now) && stamp=$(date -u +%Y%m%dT%H%M%SZ) || die 'cannot read the time'
name=$app-backup-$stamp-$engine.tar.gz
final=$backup_dir/$name
[ "$(host_state -e "$final")" = absent ] || die "$name already exists or cannot be checked"
# Until both locks are held only the two pipes of the locks exist, under a name of their own: a work directory that lies there then is a leftover.
work=$(mktemp -d "$backup_dir/.lock.$app.XXXXXX") || die 'cannot create a work directory'
pipes=$work; part=''
. "$(dirname "$0")/lib/media-lock.sh"
. "$(dirname "$0")/lib/mail-lock.sh"
# Only a script on the host can pause the workers. The image holds neither Docker nor this file; there the caller on the host has done it.
workers_resume() { :; }
[ -z "$container" ] || . "$(dirname "$0")/lib/worker-pause.sh"
leave() { # $1: exit code. The copies of private data go while the locks still keep the next backup out, and the pipes of the locks after them
  local rc=$1 made=''
  # Only a copy that php of this run has made and not removed. 4: php still works there, in a container that nobody has told, or it is the folder of another backup.
  [ -z "$copying" ] || made=$(sed -n 's/^temporary copy made //p' "$copying" 2>/dev/null) || made=''
  [ -z "$made" ] || sqlite_rest "$made" > /dev/null || [ $? = 4 ] || { echo "backup: cannot remove $sqlite_dir/$sqlite_place, a copy of the database" >&2; rc=1; }
  [ -z "$work" ] || [ "$work" = "$pipes" ] || rm -rf "$work" ${part:+"$part"} || { echo "backup: cannot remove $work${part:+ and $part}, copies of private data" >&2; rc=1; }
  mail_unlock || rc=1; media_unlock || rc=1; workers_resume || rc=1
  [ -z "$volume_pid" ] || volume_unlock || rc=1
  rm -rf "${pipes:?}" || { echo "backup: cannot remove $pipes" >&2; rc=1; }
  exit "$rc"
}
trap 'leave "$?"' EXIT
trap 'exit 130' INT TERM HUP
media_folders=(private public protected contact-attachments)
reason() { [ ! -s "$1" ] && echo 'it is not the folder it was at the start' || LC_ALL=C tr '[:cntrl:]' ' ' < "$1" | cut -c1-200; } # what a tool wrote to file $1
storage_check() { # nothing foreign is archived or published (#2284); the workers change private/work all the time, and it is never archived
  local found rule='holds a link, a special file or a name with control characters'
  found=$(storage_foreign "$media" private/work "${media_folders[@]}" 2> "$work/look.err") || die "cannot read the media storage: $(reason "$work/look.err")"
  [ -z "$found" ] || die "the media storage $rule: $found; move it out of the storage, no archive is written"
  found=$(storage_foreign "$mail" '' 2> "$work/look.err") || die "cannot read the mail storage: $(reason "$work/look.err")"
  [ -z "$found" ] || die "the mail storage $rule: $found; move it out of the storage, no archive is written"
}
# On the host the running application has both storages, so a path without one is the wrong path and not a site without media. Without a container a
# new installation can have none yet.
no_storage() { # $1: which one, $2: its path
  [ -z "$container" ] || die "there is no $1 storage at $2, but ${app}_php uses one: use --container, or correct the path in the .env"
  echo "backup: Notice: there was no $1 storage at $2, so this backup holds nothing of it"
}
# And a folder that is there has to be the one of the application: the container writes an empty file, and it has to appear here.
same_storage() { # $1: media or mail, $2: its folder on this host
  local file seen
  [ -n "$container" ] || return 0
  file=$(docker exec -i "${app}_php" mktemp "/var/www/html/backend/var/$1/.backup.XXXXXX" < /dev/null) && [ -n "$file" ] || die "${app}_php cannot write in its $1 storage"
  seen=$(host_state -f "$2/${file##*/}")
  docker exec -i "${app}_php" rm -f "$file" < /dev/null || die "cannot remove $file in ${app}_php; remove it by hand"
  [ "$seen" = present ] || die "$2 is not the $1 storage of ${app}_php: use --container, or correct the path in the .env"
}
case "$(host_state -d "$media")" in
  absent) no_storage media "$media"; mkdir -p "$media" || die 'cannot create the media storage' ;; present) ;; *) die 'cannot check media storage' ;;
esac
media=$(storage_root "$media") && [ -n "$media" ] || die 'cannot read the media storage'
[ -z "$container" ] || workers_pause "$app" || die 'the workers cannot be paused; no backup was made'
if [ -n "$container" ]; then
  media_lock docker exec -i "${app}_php" php /var/www/html/backend/bin/media-lock.php /var/www/html/backend /var/www/html/backend/var/media
else
  media_lock php "$PROJECT_DIR/backend/bin/media-lock.php" "$PROJECT_DIR/backend" "$media"
fi
case "$(host_state -d "$mail")" in
  absent) no_storage mail "$mail"; mkdir -p -m 700 "$mail" || die 'cannot create the private mail storage' ;; present) ;; *) die 'cannot check private mail storage' ;;
esac
mail=$(storage_root "$mail") && [ -n "$mail" ] || die 'cannot read the private mail storage'
if [ -n "$container" ]; then
  mail_lock docker exec -i "${app}_php" php /var/www/html/backend/bin/mail-lock.php /var/www/html/backend/var/mail
else
  mail_lock php "$PROJECT_DIR/backend/bin/mail-lock.php" "$mail"
fi
same_storage media "$media"
same_storage mail "$mail"
storage_check
# A backup that was killed (power, restart of the server) could not remove its files: an unprotected copy of personal data that also takes the
# room of the next one. With both locks no other backup of this stack runs, and the name holds the project, because stacks may share the directory.
# The names come from mktemp: six letters or digits. No class here matches a line end, and find hands the names to rm itself, so nothing is split.
six='[A-Za-z0-9][A-Za-z0-9][A-Za-z0-9][A-Za-z0-9][A-Za-z0-9][A-Za-z0-9]'
# The slash behind a folder: it may be a link to another disk, and find does not enter a link by itself.
LC_ALL=C find "$backup_dir/" -mindepth 1 -maxdepth 1 \( -name ".work.$app.$six" -o -name ".part.$app.$six" \) -print -exec rm -rf {} + |
  sed 's|.*/|backup: removed |; s|$|, the rest of an interrupted backup|' || die 'cannot remove the rest of an interrupted backup'
# The copy of a SQLite database lies beside it, in a folder that nobody has checked and that others may use. So only our own place goes, and only as we make it.
if [ "$engine" = sqlite ]; then
  rc=0; found=$(sqlite_rest) || rc=$?
  case "$rc" in
    0) [ -z "$found" ] || echo "backup: removed $sqlite_place, a copy of the database that an interrupted backup has left" ;;
    3) die "$sqlite_dir/$sqlite_place is in the way: a backup keeps its copy of the database there and nothing else, and this is something else. Look at it and move it away; nothing was removed" ;;
    4) die "another backup of this database is working in $sqlite_dir/$sqlite_place; no backup was made" ;;
    *) die "cannot remove $sqlite_dir/$sqlite_place, a copy of the database that an interrupted backup has left" ;;
  esac
  # Up to v3.8 this place had a random name, which proves nothing: it is named and stays.
  four='[0-9a-f][0-9a-f][0-9a-f][0-9a-f]'
  found=$(run_in env LC_ALL=C find "$sqlite_dir/" -mindepth 1 -maxdepth 1 -name ".backup-$four$four$four$four" -print < /dev/null) ||
    { found=''; echo "backup: Notice: cannot look for old copies of the database (.backup-*) in $sqlite_dir" >&2; }
  [ -z "$found" ] || echo "backup: Notice: this stays, and it may hold a copy of the database from an interrupted backup of an earlier version: $(printf '%s' "$found" | LC_ALL=C tr '[:cntrl:]' ' '). Look at it and remove it yourself" >&2
fi
# Pipes hold no data, and another run may be waiting with its own right now: only old ones go.
LC_ALL=C find "$backup_dir/" -mindepth 1 -maxdepth 1 -name ".lock.$app.$six" -mmin +60 -exec rm -rf {} + ||
  echo "backup: Notice: cannot remove old pipes of an interrupted backup in $backup_dir" >&2
# Unique work directory and temporary archive per invocation.
work=$(mktemp -d "$backup_dir/.work.$app.XXXXXX") || die 'cannot create a work directory'
part=$(mktemp "$backup_dir/.part.$app.XXXXXX") || die 'cannot create a temporary archive'
# Dump, archive and the unpacked copy for the verification lie below the backup directory, which on a deployed stack is also the volume
# of a SQLite database: a full disk there stops the live site. So the run ends before it writes what does not fit.
most_needed=0
free_space() { # KiB
  local free
  free=$(df -Pk "$backup_dir" 2>/dev/null | awk 'NR == 2 { print $4 }') || free=''
  case "$free" in ''|*[!0-9]*) die 'cannot read the free space of the backup directory' ;; esac
  printf '%s\n' "$free"
}
# Releases up to v3.8 left them without the name of the project, so nobody knows whose they are; a running backup of such a release has them too.
older_leftovers() {
  local found name names=''
  found=$(find "$backup_dir/" -mindepth 1 -maxdepth 1 \( -name '.work.??????' -o -name '.part.??????' \) -print 2>/dev/null) ||
    { printf '%s' "; whether an interrupted backup has left files there is not known: the directory cannot be listed"; return 0; }
  while IFS= read -r name; do names="$names${name:+ ${name##*/}}"; done <<< "$found"
  [ -z "$names" ] || printf '%s' "; an interrupted backup may have left$names: remove them if no backup is running"
}
reserve=262144 # KiB that stay free for the live site
need_room() { # $1: bytes this run still writes, $2: bytes it has written already; leaves the free KiB in $free
  local need
  free=$(free_space) || exit 1
  case "$1" in ''|*[!0-9]*) die 'cannot compute how much space the backup needs' ;; esac
  need=$(($1 / 1024 + reserve))
  [ $((need + ${2:-0} / 1024)) -le "$most_needed" ] || most_needed=$((need + ${2:-0} / 1024))
  [ "$free" -ge "$need" ] || die "not enough free space for the backup: $((need / 1024)) MiB needed, $((free / 1024)) MiB free in $backup_dir$(older_leftovers)"
}
# The state of both storages, one line per entry: kind, mode, owner, inode, size, the times of the content and of the last change of any kind, and the
# name in the archive. No program can set that last time (ctime). A folder has no size and no times here, because they change with the lock files in
# it; whatever else is added or removed is a line of its own. The lock files of the application are left out, only in their three places. The copy leaves out
# every file with such a name, so one that lies elsewhere is missing there, and the comparison below names it.
entries() ( # $1: resolved root, $2: its name in the archive, $3...: what of it
  storage_enter "$1" || exit 1
  name=$2; shift 2
  LC_ALL=C find "$@" -path private/work -prune -o ! \( -path 'private/*/lock' ! -path 'private/*/*/lock' \) ! -path ./.snapshot.lock ! -path ./.deletions.lock ! -path ./.withdrawals.lock -exec "${entry_facts[@]}" {} + |
    LC_ALL=C awk -F '|' -v OFS='|' -v name="$name" 'tolower($1) == "directory" { $5 = $6 = $7 = "" } { sub(/^\.(\/|$)/, "", $8); $8 = name "/" $8; print }'
)
look() { # $1: file for the state
  { entries "$mail" mail . && { [ "${#there[@]}" = 0 ] || entries "$media" media "${there[@]}"; }; } 2> "$work/look.err" | LC_ALL=C sort > "$1" ||
    die "cannot read the storage: $(reason "$work/look.err")"
}
differing() { # $1, $2: two sorted states; prints the names that are not the same in both, three of them and the number of the others
  local lines rc=0
  cmp -s "$1" "$2" || rc=$? # this decides; comm only finds the names, and that of the PHP image does not notice when it cannot read
  case "$rc" in 0) return 0 ;; 1) ;; *) return 1 ;; esac
  lines=$(LC_ALL=C comm -3 "$1" "$2") && [ -n "$lines" ] && printf '%s' "$lines" | LC_ALL=C sed -E 's/^([^|]*\|){7}//' | LC_ALL=C awk '!($0 in seen) { seen[$0]; if (++n <= 3) text = text (n > 1 ? ", " : "") $0 }
    END { printf "%s%s", text, (n > 3 ? " and " n - 3 " more" : "") }' | LC_ALL=C tr '[:cntrl:]' '?'
}
media_there() { # which of the folders of media exist now
  local present folder
  present=$(storage_present "$media" "${media_folders[@]}") || die 'cannot list the media storage'
  there=(); for folder in $present; do there+=("$folder"); done
}
media_there
others=$(storage_enter "$media" && LC_ALL=C find . ! -name . -prune -type d ! -name private ! -name public ! -name protected ! -name contact-attachments -print) || die 'cannot list the media storage'
[ -z "$others" ] || echo "backup: Notice: not in this backup, because the application has no such folder: $(printf '%s' "$others" | LC_ALL=C tr '[:cntrl:]' ' ')"
look "$work/before"
stored=$(awk -F '|' '{ sum += int(($5 + 4095) / 4096) * 4096 } END { printf "%.0f", sum }' "$work/before") || die 'cannot read the size of the storage'
database=0
if [ "$engine" = sqlite ]; then
  database=$(run_in sh -c 'wc -c < "$1"' sh "$sqlite_target" 2>/dev/null | tr -d ' ') || database=''
  case "$database" in ''|*[!0-9]*) die 'cannot read the size of the SQLite database' ;; esac
fi
need_room $((2 * stored + 4 * database))
# Nobody can say before how long the dump of a server becomes. So no more of it is written than fits beside the storage and the reserve.
dump_room=$(((free - reserve) * 1024 - 2 * stored))
mkdir "$work/stage" "$work/stage/db" "$work/stage/media" || die 'cannot create the folder of the copy'
dumpfile=db/dump.sql; case "$engine" in postgres) dumpfile=db/dump.pgc ;; sqlite) dumpfile=db/database.sqlite ;; esac
if [ "$runtime" = 1 ] && [ "$engine" = mariadb ]; then
  # MySQL option-file escaping, never shell evaluation; user/password/host stay out of process arguments.
  php -r '$m=["host"=>"DB_HOST","port"=>"DB_PORT","user"=>"DB_USER","password"=>"DB_PASSWORD"];echo "[client]\n";foreach($m as $k=>$v){$s=strtr(getenv($v)?:"",["\\"=>"\\\\","\""=>"\\\"","\n"=>"\\n","\r"=>"\\r"]);echo $k,"=\"",$s,"\"\n";}' > "$work/client.cnf" || die 'cannot prepare client options'
fi
echo "backup: $engine dump started"
# The tool's own error text may name hosts or users and is never forwarded; only a fixed class of cause reaches stderr.
dump_cause() {
  case "$(tr '[:upper:]' '[:lower:]' < "$work/dump.err" 2>/dev/null | head -c 4000)" in
    *'temporary copy remains'*) echo " (its temporary copy, $sqlite_place beside the database, could not be removed)" ;;
    *busy*|*locked*) echo ' (database busy or locked)' ;;
    *'access denied'*|*authentication*) echo ' (authentication refused)' ;;
    *connect*|*'could not translate'*|*'unknown host'*|*refused*) echo ' (connection failed)' ;;
  esac
}
# Catch schema changes made outside the cooperating scripts too.
before_dump=$(db_meta) || die 'cannot read the migration state'
# Check before taking the snapshot so later seeding cannot qualify an earlier dump.
installation_ready=false
# As in restore.sh, pg_dump covers all user schemas. A failed probe never proves emptiness.
case "$engine" in
  postgres) table_count=$(db_scalar "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')" 2> "$work/tables.err") || table_count=unknown ;;
  *) table_count=$(db_table_count ' IS NOT NULL' 2> "$work/tables.err") || table_count=unknown ;;
esac
case "$table_count" in ''|*[!0-9]*) die 'cannot count database tables. Check database access and retry' ;; esac
# A worker may already have created its transport and locks. With a migration
# history, check for installation data even when the schema is still partial.
initial=false
check_initial() {
  local count table
  if [ "${before_dump%%$'\t'*}" = 0 ]; then
    case "$engine" in
      postgres) count=$(db_scalar "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') AND (table_schema<>current_schema() OR table_name NOT IN ('messenger_messages','lock_keys','doctrine_migration_versions'))") || return 1 ;;
      sqlite) count=$(db_table_count " NOT IN ('messenger_messages','lock_keys','doctrine_migration_versions','sqlite_sequence')") || return 1 ;;
      mariadb) count=$(db_table_count " NOT IN ('messenger_messages','lock_keys','doctrine_migration_versions')") || return 1 ;;
    esac
    case "$count" in 0) ;; ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac
  else
    for table in operators settings app_user customer newsletter_subscriber; do
      count=$(db_table_count "='$table'") || return 1
      case "$count" in 0) continue ;; 1) ;; *) return 1 ;; esac
      count=$(db_scalar "SELECT CASE WHEN EXISTS (SELECT 1 FROM $table) THEN 1 ELSE 0 END") || return 1
      case "$count" in 0) ;; 1) return 0 ;; *) return 1 ;; esac
    done
  fi
  initial=true
}
# Before the first migration there is no history table to query.
if [ "${before_dump%%$'\t'*}" != 0 ]; then
  check_installation 2> "$work/installation.err" || die 'cannot verify the installation. Check database access and the PHP image with its dependencies, then retry'
fi
if [ "$installation_ready" = false ]; then
  check_initial 2> "$work/initial.err" || die 'cannot check for an initial installation. Check database access and retry'
  if [ "$initial" = true ]; then
    echo 'backup: empty installation snapshot, local only. Take a new backup after migration and seeding.' >&2
  else
    echo 'backup: recovery unverified, local snapshot only. Check the installed release and its migration history. For a migrated but unseeded development database run make seed, then retry. See docs/operations.md, Installation readiness.' >&2
  fi
fi
[ "$engine" != sqlite ] || copying=$work/dump.err # where php says that it has made its copy: for the trap
# What does not fit is read and counted, not cut off: a dump whose reader is gone could hang in its container and keep the tables locked.
db_dump 2> "$work/dump.err" | {
  head -c "$dump_room" > "$work/stage/$dumpfile" && kept=1 || kept=0
  wc -c > "$work/dump.rest" && [ "$kept" = 1 ]
} || die "$engine dump failed$(dump_cause)"
copying=''
database=$(wc -c < "$work/stage/$dumpfile" | tr -d ' ') && rest=$(tr -d ' ' < "$work/dump.rest") && [ -n "$database" ] && [ -n "$rest" ] || die 'cannot read the size of the dump'
[ "$database" -lt "$dump_room" ] ||
  die "not enough free space for the backup: the dump has $(((database + rest) / 1048576)) MiB, and $((dump_room / 1048576)) MiB are free for it in $backup_dir beside the storage and a reserve of $((reserve / 1024)) MiB$(older_leftovers)"
need_room $((2 * stored + database)) "$database" # the copy of the storage, then the archive
meta=$(db_meta) || die 'cannot read the migration state'
[ "$before_dump" = "$meta" ] || die 'the migration state changed during the dump; retry after migration'
migrations=${meta%%$'\t'*}; latest=${meta#*$'\t'}
case "$migrations" in ''|*[!0-9]*) die 'unexpected migration state' ;; esac
case "$migrations:$latest" in 0:) ;; 0:*|*:) die 'inconsistent migration state' ;; esac
case "$latest" in *[!A-Za-z0-9\\_]*) die 'unexpected migration version' ;; esac
mail_contract=$(db_table_count "='contact_deletion'" 2> "$work/schema.err") || die 'cannot determine the mail recovery contract'
case "$mail_contract" in
  0) manifest_version=1; replay_required=false ;;
  1) manifest_version=2; replay_required=true ;;
  *) die 'unexpected mail recovery schema result' ;;
esac
# The one read of the storage, and it follows nothing: tar takes a link as a link. It fills a folder of this run, and everything after that, the
# list, the checksums and the archive, comes from there. So no wait lies between a check and a use, and a foreign entry shows in the copy.
copy_storage() { # $1: resolved root, $2: folder of the copy, $3...: arguments of tar
  local root=$1 copy=$2; shift 2
  mkdir -p "$copy" || die 'cannot create the copy of the storage'
  { (storage_enter "$root" && exec tar -cf - --exclude=lock --exclude=.snapshot.lock --exclude=.deletions.lock "$@") | tar -xf - -C "$copy"; } 2> "$work/copy.err" ||
    die "cannot copy the storage: $(reason "$work/copy.err")"
}
export COPYFILE_DISABLE=1   # a Mac adds entries for its attributes, and beside a name of 255 bytes there is no room for theirs
folders=mail
# All three dumps are engine snapshots. A withdrawal is durable before its
# transaction commits. Capture a bounded prefix after the dump, including any
# concurrent clicks already recorded. Later appends belong to the next export.
journal=newsletter-withdrawals.jsonl
copy_storage "$mail" "$work/stage/mail" --exclude=./newsletter-withdrawals.jsonl --exclude=./.withdrawals.lock .
withdrawal_prefix() (
  storage_enter "$mail" && [ -f "$journal" ] && [ ! -L "$journal" ] || exit 1
  # macOS head rejects a zero byte count. Still open the journal to check access.
  if [ "$1" = 0 ]; then :; else head -c "$1"; fi < "$journal"
)
withdrawal_present=$(storage_present "$mail" "$journal") || die 'cannot check for newsletter withdrawals'
if [ -n "$withdrawal_present" ]; then
  length=$("${file_size[@]}" "$mail/$journal") || die 'cannot measure the withdrawal journal'
  case "$length" in ''|*[!0-9]*) die 'invalid withdrawal journal size' ;; esac
  LC_ALL=C awk -F '|' -v length_now="$length" 'NF == 8 && $8 == "mail/newsletter-withdrawals.jsonl" && $5 > length_now + 0 { exit 1 }' "$work/before" ||
    die 'the withdrawal journal shrank during backup'
  [ ! -e "$work/stage/mail/$journal" ] && [ ! -L "$work/stage/mail/$journal" ] || die 'unexpected withdrawal journal in storage copy'
  withdrawal_prefix "$length" > "$work/stage/mail/$journal" &&
    [ "$("${file_size[@]}" "$work/stage/mail/$journal")" = "$length" ] || die 'cannot capture newsletter withdrawals'
  # The first click also creates an empty erasure file, possibly after tar.
  if [ ! -e "$work/stage/mail/newsletter-erasures.jsonl" ]; then
    (set -C; : > "$work/stage/mail/newsletter-erasures.jsonl") || die 'cannot stage the erasure companion'
  fi
fi
# contact-attachments (#1027) is a sibling of private/: DoctrineReleaseInventory scans private/ and must not see it.
if [ "${#there[@]}" -gt 0 ]; then
  copy_storage "$media" "$work/stage/media" --exclude=private/work "${there[@]}"
  for folder in "${there[@]}"; do folders="$folders media/$folder"; done
fi
staged_check() { # $1: folder of the copy, $2...: the entries of it, each has to be a folder
  local root found
  root=$(storage_root "$work/stage/$1") && found=$(storage_foreign "$root" '' "${@:2}") || die 'the copy of the storage cannot be read'
  [ -z "$found" ] || die "the storage holds a link, a special file or a name with control characters: $1/$found; move it out of the storage, no archive is written"
}
staged_check mail
# bin/restore.sh leaves its list of deletions in the mail storage until it has erased again whoever came back with the database (#2626).
unfinished=$(LC_ALL=C find "$work/stage/mail" -mindepth 1 -maxdepth 1 -name '.restore-deletions-*' -print) || die 'cannot look for an unfinished restore in the copy of the mail storage'
[ -z "$unfinished" ] || die "a restore was not finished: its list ${unfinished##*/} lies in the mail storage. Persons who were erased may be back in the database, so no backup is made and no deployment goes on. Restore again into an empty stack. If this site has been live since then, it is a leftover (docs/operations.md, \"A restore was not finished\")"
[ "${#there[@]}" = 0 ] || staged_check media "${there[@]}"
# A list of erasures that the application would refuse, for example with a line that a power failure has cut, stops every restore that has nothing but the
# archive (#2626). For everything else the backup is good, so this is a warning, and a word in the note beside the archive for whoever looks there. The
# copy outside the host does not rely on this word: it takes the lists out of the archive and asks again (backend/bin/backup-seal.php). The rules are the
# ones of the application itself. That nobody could look is a failure like any other.
list_check() {
  if [ -n "$container" ]; then docker exec -i "${app}_php" php /var/www/html/backend/bin/erasure-list-check.php "$1"; else php "$PROJECT_DIR/backend/bin/erasure-list-check.php" "$1"; fi
}
torn=''
for list in deletions newsletter-erasures newsletter-withdrawals account-erasures; do
  [ -s "$work/stage/mail/$list.jsonl" ] || continue
  state=$(list_check "$list" < "$work/stage/mail/$list.jsonl") || die "cannot check the list mail/$list.jsonl"
  case "$state" in whole) continue ;; 'damaged: '*) ;; *) die "cannot check the list mail/$list.jsonl" ;; esac
  torn="$torn mail/$list.jsonl"
  echo "backup: Warning: the list mail/$list.jsonl is damaged (${state#damaged: }). If this server is lost, this backup cannot be restored. Repair the list now (docs/operations.md, A damaged list of erasures)" >&2
done
# The fixture importer consumes only the result path and cannot see warnings on stderr.
if [ -n "$result_file" ]; then
  # The fixture console can also invoke the runtime directly.
  if [ "$runtime" = 1 ]; then : "${BACKUP_PROTECT=fixture-import}"; fi
  [ -z "$torn" ] || die 'damaged privacy journal. Repair the list before importing fixtures'
  [ "$installation_ready" = true ] || die 'unverified recovery snapshot. Check the schema and seed the installed release before importing fixtures'
fi
# Keep the fields needed during encryption independent of the size of the media inventory.
jq -cn --argjson schema "$migrations" --argjson installed "$installation_ready" --arg latest "$latest" \
  '{schema_version: $schema, installation_ready: $installed, schema_checked: $installed, doctrine_migration: $latest}' \
  > "$work/stage/db/recovery.json" || die 'cannot write recovery metadata'
# Two names of one file are harmless: the application has them for a moment while it publishes. tar would archive the second one as a link to the
# first, which a restore refuses, so in the copy each name becomes a file of its own.
twice() { find "$work/stage" -type f -links +1 "$@"; }
twice -exec sh -c 'one=$1; shift; for file in "$@"; do cat < "$file" > "$one" && touch -r "$file" "$one" && mv -f "$one" "$file" || exit 1; done' \
  sh "$work/one" {} + || die 'cannot separate two names of one file'
[ -z "$(twice -print || echo unreadable)" ] || die 'cannot separate two names of one file'
(cd -P "$work/stage" && find db $folders -type f -print) > "$work/list" && names=$(cat "$work/list") || die 'listing the files failed'
# The manifest is JSON and holds only UTF-8: what jq gives back differently could not be found again at a restore.
jq -j -Rs . "$work/list" > "$work/list.utf8" || die 'cannot check the file names'
odd=$(LC_ALL=C awk 'NR == FNR { clean[FNR] = $0; next } $0 != clean[FNR] { print; exit }' "$work/list.utf8" "$work/list" | LC_ALL=C tr -c ' -~\n' '?') || die 'cannot check the file names'
[ -z "$odd" ] || die "a file name is not valid UTF-8: $odd; rename the file or move it out of the storage, no archive is written"
# One line per file: path, size, SHA-256 (tab separated; control characters in names are refused above).
: > "$work/files"
while IFS= read -r path; do
  case "$path" in *[[:cntrl:]]*) die 'a file name contains control characters' ;; esac
  size=$({ wc -c < "$work/stage/$path"; } 2>/dev/null | tr -d ' ') && hash=$({ sha < "$work/stage/$path"; } 2>/dev/null | cut -d' ' -f1) \
    && [ -n "$size" ] && [ -n "$hash" ] || die "cannot read $path"
  printf '%s\t%s\t%s\n' "$path" "$size" "$hash" >> "$work/files"
done <<< "$names"
# Compare the append-only file separately. Only its empty companion can appear
# without the mail lock. A nonempty erasure file remains in every comparison.
stable_entries() {
  LC_ALL=C awk -F '|' 'NF != 8 || ($8 != "mail/newsletter-withdrawals.jsonl" && !($8 == "mail/newsletter-erasures.jsonl" && $5 == "0"))'
}
# Nothing is missing in the copy: it has every file of the storage with its size.
LC_ALL=C awk -F '|' -v OFS='|' 'tolower($1) != "directory" { $1 = $2 = $3 = $4 = $6 = $7 = ""; print }' "$work/before" | stable_entries | LC_ALL=C sort > "$work/wanted" &&
  LC_ALL=C awk -F '\t' '$1 !~ /^db\// { print "||||" $2 "|||" $1 }' "$work/files" | stable_entries | LC_ALL=C sort > "$work/got" && lacking=$(differing "$work/wanted" "$work/got") || die 'cannot compare the copy with the storage'
[ -z "$lacking" ] || die "a file of the storage changed during the backup (run it again), or it has the name of a lock file or lies in a folder with one (rename it): $lacking; no archive is written"
# The archive still has to fit; the copy goes before the archive is unpacked in its place.
total=$(awk -F '\t' '{ sum += $2 } END { printf "%.0f", sum }' "$work/files") || die 'cannot add up the sizes of the files'
need_room "$total"
finished=$(now) || die 'cannot read the time'
jq -n --arg engine "$engine" --argjson schema "$migrations" --argjson installed "$installation_ready" --arg latest "$latest" --arg version "${APP_VERSION:-unknown}" \
  --argjson records "$records_withdrawals" --arg commit "${APP_COMMIT:-unknown}" --arg started "$started" --arg finished "$finished" --rawfile files "$work/files" --argjson manifest_version "$manifest_version" --argjson replay_required "$replay_required" \
  '{generator: "basic bin/backup.sh", manifest_version: $manifest_version, mail_deletion_replay_required: $replay_required, engine: $engine, schema_version: $schema, installation_ready: $installed, schema_checked: $installed, doctrine_migration: $latest,
    app_version: $version, records_withdrawals: $records, app_commit: $commit, started_at: $started, finished_at: $finished,
    content_model: (env.APP_CONTENT_MODEL // "unknown"), modules_available: (env.APP_MODULES_AVAILABLE // "unknown"),
    files: ($files | split("\n") | map(select(length > 0) | split("\t") | {path: .[0], size: (.[1] | tonumber), sha256: .[2]}))}' \
  > "$work/stage/manifest.json" || die 'writing the manifest failed'

# --- archive, verification, publication --------------------------------------------------------------------------------
# shellcheck disable=SC2086
tar -czf "$part" -C "$work/stage" manifest.json db $folders || die 'writing the archive failed'
rm -rf "$work/stage" && chmod 600 "$part" && mkdir "$work/check" || die 'cannot prepare the check of the archive'
tar -xzf "$part" -C "$work/check" || die 'the archive is not readable'
manifest=$work/check/manifest.json
# The manifest must parse as JSON and carry the recorded values; the extracted tree must equal it exactly (file set, sizes,
# SHA-256): a file added or changed between inventory and archive creation fails here.
jq -e --arg engine "$engine" --argjson schema "$migrations" --argjson installed "$installation_ready" --arg latest "$latest" --arg version "${APP_VERSION:-unknown}" \
  --argjson records "$records_withdrawals" --arg commit "${APP_COMMIT:-unknown}" --argjson manifest_version "$manifest_version" '.generator == "basic bin/backup.sh" and .manifest_version == $manifest_version and .engine == $engine
  and .installation_ready == $installed and .schema_checked == $installed and .schema_version == $schema and .doctrine_migration == $latest and .app_version == $version and .records_withdrawals == $records and .app_commit == $commit
  and (.started_at | type == "string") and (.finished_at | type == "string") and (.files | type == "array")' "$manifest" > /dev/null \
  || die 'the manifest is not valid JSON or does not match the backup'
jq -e --slurpfile recovery "$work/check/db/recovery.json" \
  '$recovery == [{schema_version, installation_ready, schema_checked, doctrine_migration}]' "$manifest" > /dev/null \
  || die 'the recovery metadata differs from the manifest'
jq -j '.files[] | "\(.path)\t\(.size)\t\(.sha256)\n"' "$manifest" | LC_ALL=C sort > "$work/expected" || die 'the manifest file list is unreadable'
(cd -P "$work/check" && find . -type f ! -path ./manifest.json -print | sed 's|^\./||') > "$work/actual.list" && names=$(cat "$work/actual.list") || die 'listing the archive content failed'
: > "$work/actual"
while IFS= read -r path; do
  case "$path" in *[[:cntrl:]]*) die 'the archive holds a file name with control characters' ;; esac
  size=$(wc -c < "$work/check/$path" | tr -d ' ') && hash=$(sha < "$work/check/$path" | cut -d' ' -f1) \
    && [ -n "$size" ] && [ -n "$hash" ] || die "cannot read $path from the archive"
  printf '%s\t%s\t%s\n' "$path" "$size" "$hash" >> "$work/actual"
done <<< "$names"
LC_ALL=C sort -o "$work/actual" "$work/actual" || die 'sorting the archive content failed'
cmp -s "$work/expected" "$work/actual" || die 'the archive content differs from the manifest (file set, size or SHA-256)'
# The list above holds files only. A restore refuses an archive with anything else in it, so it never gets its name.
checked=$(storage_root "$work/check") && found=$(storage_foreign "$checked" '') && found=$found$(find "$checked" -type f -links +1 -print) || die 'the unpacked archive cannot be read'
[ -z "$found" ] || die "the archive holds something that is neither a file nor a folder: $found; no archive is written"
count=$(wc -l < "$work/expected" | tr -d ' ') && bytes=$(wc -c < "$part" | tr -d ' ') || die 'cannot read the size of the archive'
[ "$engine" != sqlite ] || copying=$work/verify.err
db_verify "$work/check/$dumpfile" 2> "$work/verify.err" || die "the $engine dump is empty or not parseable"
copying=''
# Size and checksum lie beside the archive: the size tells the retention below that it is whole, the checksum whoever copies it.
note() { # $1: archive, $2: its name, $3: its damaged lists, as $torn has them, or nothing. The good answer stands there too: without it nobody has looked.
  local sum bytes lists='lists whole'
  [ -z "$3" ] || lists="damaged$3"
  sum=$(sha < "$1" | cut -d' ' -f1) && bytes=$("${file_size[@]}" "$1") && [ -n "$sum" ] && [ -n "$bytes" ] &&
    printf '%s  %s\n# bytes %s\n# %s\n' "$sum" "$2" "$bytes" "$lists" > "$work/note" &&
    sum_of_archive=$sum
}
note "$part" "$name" "$torn" || die 'cannot read the archive for its checksum'
# The archive is on the disk before it has a name, and before an older one goes for it: a power failure must not leave a name without content.
sync "$part" && sync "$work/note" || die 'cannot write the archive to the disk'
# The storage is as it was before the copy: nothing foreign, and every entry the same. The locks keep the writers of the application away; this finds
# everybody else, and the one writer that takes no lock (docs/operations.md).
storage_check
media_there
look "$work/after"
if [ -n "$withdrawal_present" ]; then
  withdrawal_prefix "$length" | cmp -s - "$work/check/mail/$journal" || die 'the withdrawal journal changed during backup'
elif grep -F '|mail/newsletter-withdrawals.jsonl' "$work/before" > /dev/null; then
  die 'the withdrawal journal disappeared during backup'
else
  [ "$?" -eq 1 ] || die 'cannot check the withdrawal journal in the initial storage snapshot'
fi
for state in before after; do
  stable_entries < "$work/$state" > "$work/$state.stable" || die 'cannot compare the withdrawal snapshot'
done
changed=$(differing "$work/before.stable" "$work/after.stable") || die 'cannot compare the storage with its state before the copy'
[ -z "$changed" ] || die "a file of the storage changed during the backup: $changed; no archive is written, run it again"
# Both locks were held until here, and only the new name follows.
media_lock_check
mail_lock_check
[ -z "$volume_pid" ] || kill -0 "$volume_pid" 2>/dev/null || die "$busy"
# Atomic, collision-safe publication: a hard link fails when the final name exists (a concurrent run in the same second), and
# only a fully verified archive is ever linked; the temporary name is removed by the exit trap.
ln "$part" "$final" || die "cannot publish $name (another backup wrote it first?)"
mv -f "$work/note" "$final.sha256" || die "$name is written, but its checksum is not. The next backup reads it in full"
# The name as well, before anything relies on it: a deployment starts its migration after this, and an older archive goes.
on_disk "$backup_dir" || die "$name is written, but its name is not on the disk yet"
[ "$runtime" = 0 ] || echo "backup: verified $sum_of_archive $started"
if [ "$table_count:$migrations" = 0:0 ]; then
  echo 'backup: database has no tables'
elif [ "$initial" = true ]; then
  echo 'backup: no installation yet'
  echo 'backup: recovery unverified'
elif [ "$installation_ready" = true ]; then
  echo 'backup: schema and base data verified'
else
  echo 'backup: recovery unverified'
fi
echo "backup: wrote $final ($bytes bytes, $count files, migration ${latest:-none})"
[ -z "$torn" ] || echo "backup: damaged lists:$torn" # bin/deploy-host.sh reads this line

# --- retention ----------------------------------------------------------------------------------------------------------
# An archive of a project has its name (APP_NAME, #1030), a time stamp and an engine, and nothing else. No class of the pattern matches a line end, so one
# line is one entry of this folder. Another stack may share the folder: its archives, the starter's included, never match (#1049).
two='[0-9][0-9]'; made_at=$two$two$two${two}T$two$two${two}Z
archives_of() { # $1: project; prints the names of its archives, the newest first
  (cd -P "$backup_dir" && LC_ALL=C find . -mindepth 1 -maxdepth 1 \( -name "$1-backup-$made_at-mariadb.tar.gz" -o -name "$1-backup-$made_at-postgres.tar.gz" \
    -o -name "$1-backup-$made_at-sqlite.tar.gz" \) -print) | sed 's|^\./||' | LC_ALL=C sort -r
}
listed=$(archives_of "$app") || die "$name is written, but the older archives cannot be listed; none is removed"
if [ "$app" != basic ]; then
  legacy=$(archives_of basic) || die "$name is written, but the older archives cannot be listed; none is removed"
  [ -z "$legacy" ] || echo "backup: $(printf '%s\n' "$legacy" | wc -l | tr -d ' ') basic-backup-* archives are left alone (the starter's or from before the rename); remove them by hand, and give each stack its own BACKUP_DIR"
fi
# An archive counts when this script wrote it and it is whole: it has the size and the checksum of the note beside it. One of an earlier version has no
# note. It is read once in full and gets one. The note is no archive: it goes with its own and is not looked at alone.
written_here=$'{\n  "generator": "basic bin/backup.sh",\n'
lists_of() { # $1: an archive at whose lists nobody has looked; prints the damaged ones as $torn has them, and fails when nobody can look
  local list names entry state
  names=$(tar -tzf "$1" 2>/dev/null) || return 1
  for list in deletions newsletter-erasures newsletter-withdrawals account-erasures; do
    entry=mail/$list.jsonl
    case $'\n'$names$'\n' in *$'\n'"$entry"$'\n'*) ;; *$'\n'"./$entry"$'\n'*) entry=./$entry ;; *) continue ;; esac
    tar -xzOf "$1" "$entry" > "$work/old-list" 2>/dev/null && state=$(list_check "$list" < "$work/old-list") || return 1
    case "$state" in whole) ;; 'damaged: '*) printf ' mail/%s.jsonl' "$list" ;; *) return 1 ;; esac
  done
}
torn_says='a list of erasures in it is damaged, so it cannot be restored'
looked_at() { # $1: name of an archive that was read in full: its lists are looked at once, and the answer goes into its note
  local file=$backup_dir/$1 lists
  lists=$(lists_of "$file") || { echo 'its lists of erasures cannot be checked'; return; }
  note "$file" "$1" "$lists" && sync "$work/note" && mv -f "$work/note" "$file.sha256" || { echo 'its checksum cannot be written'; return; }
  [ -z "$lists" ] && echo yes || echo "$torn_says"
}
whole() { # $1: name of an archive, $2: "in full" to compare the checksum too; prints yes, or why it does not count
  # The third line says what list_check has answered. No restore takes a damaged list, so such an archive must not push out one that can be restored. Without
  # this line, as in a note of an earlier version, nobody has looked.
  local file=$backup_dir/$1 bytes text head sum noted lists form=$'^([0-9a-f]{64})  [^\n]+\n# bytes ([0-9]+)\n(# lists whole\n|# damaged( mail/[a-z-]+[.]jsonl)+\n)?[.]$'
  [ -f "$file" ] && [ ! -L "$file" ] || { echo 'it is no file'; return; }
  bytes=$("${file_size[@]}" "$file" 2>/dev/null) || { echo 'its size cannot be read'; return; }
  # The manifest is the first entry. Only what tar on a Mac writes about it may stand before: PaxHeader/manifest.json, up to v3.8 ._manifest.json
  # as well. Only the beginning is read, which ends gzip early, so its status says nothing.
  head=$(gzip -dc < "$file" 2>/dev/null | head -c 8192 | LC_ALL=C tr -cd '\012\040-\176') || true
  case "${head#./}" in manifest.json*"$written_here"*|._manifest.json*"$written_here"*|PaxHeader*/manifest.json*"$written_here"*|PaxHeader*/._manifest.json*"$written_here"*) ;; *) echo 'it is damaged or no archive of this script'; return ;; esac
  # These flags precede all variable length strings in the manifest.
  case "$head" in *'"installation_ready": false'*|*'"schema_checked": false'*) echo 'recovery was not verified'; return ;; esac
  case "$(host_state -f "$file.sha256")" in
    present)
      text=$(cat "$file.sha256" 2>/dev/null && echo .) && [[ "$text" =~ $form ]] || { echo "its checksum and its size are not in $1.sha256"; return; }
      [ "$bytes" = "${BASH_REMATCH[2]}" ] || { echo "it has $bytes bytes and was written with ${BASH_REMATCH[2]}"; return; }
      noted=${BASH_REMATCH[1]} lists=${BASH_REMATCH[3]}
      case "$lists" in '# damaged '*) echo "$torn_says"; return ;; esac
      [ -n "$2" ] || [ -z "$lists" ] || { echo yes; return; }
      sum=$(sha < "$file" 2>/dev/null | cut -d' ' -f1) && [ -n "$sum" ] || { echo 'it cannot be read in full'; return; }
      [ "$sum" = "$noted" ] || { echo 'its content does not fit its checksum'; return; }
      [ -n "$lists" ] && echo yes || looked_at "$1" ;;
    absent)
      gzip -t < "$file" 2>/dev/null || { echo 'it is cut or damaged'; return; }
      looked_at "$1" ;;
    *) echo "$1.sha256 cannot be looked up" ;;
  esac
}
# Pruning has one rule. Newest first: an archive counts when its whole content fits its checksum and its time is not in the future. When as many count as
# BACKUP_KEEP says, the older ones are surplus, but none of the last BACKUP_KEEP_DAYS days, however many there are: in production repeated deployments must
# not push out the ones from before a fault or an attack. What does not count is named and stays.
# And an archive only goes when the backup before this one has named it. So nobody loses one to an update, to a setting that was changed or got lost, or to a
# clock that was wrong for one run, without having had one backup long time to read it.
prune() {
  local cutoff=9 announced=$backup_dir/.retention.$app named='' in_full='' beyond old made state count=1 future=0 surplus=0 goes='' next='' rule # 9: later than every time stamp
  if [ "$keep_days" != 0 ]; then
    cutoff=$(date -u +%s) && cutoff=$((cutoff - keep_days * 86400)) &&
      cutoff=$(date -u -d "@$cutoff" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -r "$cutoff" +%Y%m%dT%H%M%SZ 2>/dev/null) || cutoff=''
    case "$cutoff" in [0-9]*T*Z) ;; *) die "$name is written, but the age of the older archives cannot be computed; none is removed" ;; esac
  fi
  # The names that the last backup has called surplus, one per line, and "end". Missing, empty, damaged, unreadable, a link or a list of rules of an older
  # version: nothing was named, so nothing goes in this run.
  if [ -f "$announced" ] && [ ! -L "$announced" ]; then named=$(note_lines "$announced") || named=''; fi
  # Reading takes time, so the content is only compared when something can go: something was named, and beyond the number one is old enough.
  beyond=$(printf '%s\n' "$listed" | tail -n "+$((keep + 1))" | tail -n 1) || die "$name is written, but the older archives cannot be counted; none is removed"
  [ -z "$named" ] || [ -z "$beyond" ] || ! [[ "${beyond#"$app-backup-"}" < "$cutoff" ]] || in_full='in full'
  for old in $listed; do
    [ "$old" != "$name" ] || continue # it was unpacked and compared above
    made=${old#"$app-backup-"}; made=${made%%-*}
    # Enough of them count: this one is surplus, and so is every one after it. Only its size and its beginning are looked at, whether it is ours and not cut.
    if [ "$count" -ge "$keep" ] && [[ "$made" < "$cutoff" ]]; then surplus=1; in_full=''; fi
    if [[ "$made" > "$stamp" ]]; then state='its time lies in the future'; future=1; else state=$(whole "$old" "$in_full") || state='it cannot be read'; fi
    if [ "$state" != yes ]; then echo "backup: $old stays and does not count: $state" >&2
    elif [ "$surplus" = 0 ]; then count=$((count + 1))
    else case $'\n'$named$'\n' in *$'\n'"$old"$'\n'*) goes="$goes $old" ;; *) next="$next $old" ;; esac; fi
  done
  [ "$future" = 0 ] || echo "backup: Warning: archives lie in the future, so the clock of this machine is wrong now, or it was when they were made. If it is wrong now, this backup will count as an old one" >&2
  # The new list first: if it cannot be written nothing goes, and after a crash behind this line the rest is named once more.
  printf '%s\n' $next end > "$work/named" && give_name "$work/named" "$announced" || {
    echo "backup: Warning: cannot write $announced, the list of the archives that go with the next backup, so older archives stay" >&2; return 0
  }
  rule="the newest $keep"; [ "$keep_days" = 0 ] || rule="$rule and all of the last $keep_days days"
  rule="$rule (DOCKER_MODE=$mode, BACKUP_KEEP ${keep_setting:-is empty}, BACKUP_KEEP_DAYS ${days_setting:-is empty})"
  [ -z "$goes$next" ] || echo "backup: the rule: $rule"
  for old in $goes; do
    rm -f "${backup_dir:?}/${old:?}" "${backup_dir:?}/${old:?}.sha256" || die "$name is written, but $old cannot be removed"
    echo "backup: removed $old, as the last backup has announced"
  done
  [ -z "$next" ] || echo 'backup: the next backup will remove these; to keep more, set BACKUP_KEEP or BACKUP_KEEP_DAYS before it, or copy them away:'
  for old in $next; do echo "backup: goes with the next backup: $old"; done
}
if [ "${BACKUP_PROTECT:-}" = fixture-import ]; then
  echo 'backup: removes nothing during a fixture import'
elif [ "${BACKUP_PROTECT:-}" = migration ]; then
  echo 'backup: removes nothing before a migration'
elif [ -n "${BACKUP_PROTECT+set}" ]; then
  case "${BACKUP_PROTECT:-unknown}" in unknown) stays='the backup from before the migration' ;; *) stays=$BACKUP_PROTECT ;; esac
  echo "backup: removes nothing, because $stays has to stay" # a migration has closed the site, or the same deployment has made that one just before
  # Only for the person who may need it: is the backup from before the migration still good? This decides nothing.
  case $'\n'$listed$'\n' in
    *$'\n'"${BACKUP_PROTECT:-unknown}"$'\n'*) state=$(whole "$BACKUP_PROTECT" 'in full') || state='it cannot be read'
      [ "$state" = yes ] || echo "backup: Warning: the backup from before the migration is no good backup any more: $BACKUP_PROTECT: $state" >&2 ;;
    *) echo "backup: Warning: the backup from before the migration is not here: ${BACKUP_PROTECT:-unknown}" >&2 ;;
  esac
elif [ -n "$torn" ]; then
  echo "backup: removes nothing, because a list of erasures in this backup is damaged:$torn"
elif [ "$installation_ready" = false ]; then
  echo 'backup: removes nothing, because recovery was not verified'
else
  prune
fi
# A word before the space runs out: this run needed $most_needed at its peak, and the next one needs at least as much.
rm -rf "${work:?}/stage" "${work:?}/check" || die "$name is written, but $work, a copy of private data, cannot be removed"
free=$(free_space) || die "$name is written, but nobody knows whether the next backup fits"
stays=0; size=0
listed=$(archives_of "$app") || die "$name is written, but the archives cannot be counted"
for old in $listed; do
  kib=$(du -k "$backup_dir/$old" | cut -f1) || die "$name is written, but the size of $old cannot be read"
  stays=$((stays + 1)); size=$((size + kib))
done
echo "backup: $stays archives here, $((size / 1024)) MiB together; $((free / 1024)) MiB free"
[ "$free" -ge "$most_needed" ] || echo "backup: Warning: the next backup needs about $((most_needed / 1024)) MiB and will not fit. Make room in $backup_dir" >&2
if [ -n "$result_file" ]; then printf '%s\n' "$final" > "$result_file" || die 'cannot write the backup result path'; fi
