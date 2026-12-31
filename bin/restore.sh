#!/usr/bin/env bash
# Restores an archive of bin/backup.sh into an EMPTY, isolated target stack and proves the result (R-23-25, plan E9).
# Usage: DOCKER_ENV_FILE=<env file of the target> bin/restore.sh <archive> --target <compose project> [--db mariadb|postgres|sqlite] --deletion-log <sealed private ledger> --deletion-sha256 <trusted source digest> | --deletion-log archive-only (the source is lost) --newsletter-ledger <live newsletter-erasures.jsonl|archive-only> [--newsletter-sha256 <trusted source digest>]
# The target is a Compose project of its own (own APP_NAME, volumes, network, ports) that is already up with its database and php
# containers and with worker and scheduler OFF. The script touches only containers of that project: the explicit --target must equal
# APP_NAME of the env file (never the default .env), and every container carries the Compose project label before anything is written.
# It refuses a non-empty database or media folder, restores database and media, then reports the operator record, the settings, the
# staff accounts, a sign-in with a throwaway account (removed again) and the migration version. Work files live on disk under
# RESTORE_WORK_DIR (default docker-data/restore-work), unique per run, removed on every exit. No password is read, passed or printed.
set +ax
set -eu -o pipefail
unset password login token reply cookie logout_reply body # secrets of the sign-in below: a name that the caller has exported would stay exported
umask 077
exec < /dev/null # nothing here reads from the caller, and "docker exec -i" would swallow the lines that somebody pasted after the call
. "$(dirname "$0")/_base.sh"
. "$(dirname "$0")/_project.sh"
. "$(dirname "$0")/lib/fs-probe.sh"
die() { echo "restore: $1" >&2; exit "${2:-1}"; }
usage='usage: DOCKER_ENV_FILE=<target env file> bin/restore.sh <archive> --target <compose project>
  [--db mariadb|postgres|sqlite] --deletion-log <sealed private ledger> --deletion-sha256 <trusted source digest>
  --newsletter-ledger <live ledger|archive-only> [--newsletter-sha256 <trusted source digest>] --account-ledger <live ledger|archive-only>
  [--verified-staff-id <UUID> ...] once per independently verified matching staff account
  if the source is lost: --deletion-log archive-only without --deletion-sha256'
archive=''
target=''
engine=''
deletion_log=''
deletion_sha256=''
newsletter_ledger=''
newsletter_sha256=''
account_ledger=''
verified_staff=()
uuid='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
while [ $# -gt 0 ]; do
  case "$1" in
    --verified-staff-id)
      [ $# -ge 2 ] && [[ $2 =~ $uuid ]] || die '--verified-staff-id needs a lowercase staff UUID' 2
      verified_staff+=("$2")
      shift 2
      ;;
    --target) [ $# -ge 2 ] || die '--target needs a value' 2; target=$2; shift 2 ;;
    --deletion-log) [ $# -ge 2 ] || die '--deletion-log needs a path' 2; deletion_log=$2; shift 2 ;;
    --deletion-sha256) [ $# -ge 2 ] || die '--deletion-sha256 needs the trusted source export digest' 2; deletion_sha256=$2; shift 2 ;;
    --newsletter-sha256) [ $# -ge 2 ] || die '--newsletter-sha256 needs a trusted source digest' 2; newsletter_sha256=$2; shift 2 ;;
    --newsletter-ledger) [ $# -ge 2 ] || die '--newsletter-ledger needs a path' 2; newsletter_ledger=$2; shift 2 ;;
    --account-ledger)
      [ $# -ge 2 ] || die '--account-ledger needs a path' 2
      account_ledger=$2
      shift 2
      ;;
    --db) [ $# -ge 2 ] || die '--db needs a value' 2; engine=$2; shift 2 ;;
    -*) die "$usage" 2 ;;
    *) [ -z "$archive" ] || die "$usage" 2; archive=$1; shift ;;
  esac
done
[ -n "$archive" ] && [ -n "$target" ] || die "$usage" 2
[ "$deletion_log" != archive-only ] || [ -z "$deletion_sha256" ] || die '--deletion-log archive-only takes the list out of the archive, so there is no export and no --deletion-sha256' 2
[ -n "$newsletter_ledger" ] || die 'every restore requires --newsletter-ledger with the live newsletter-erasures.jsonl of the source, or the explicit value archive-only to replay only the archive copy (erasures made after the backup then come back)' 2
[ -n "$account_ledger" ] || die 'every restore requires --account-ledger with the live account erasure ledger, or archive-only' 2
command -v jq >/dev/null 2>&1 || die 'jq is required' 2
[ -n "${DOCKER_ENV_FILE:-}" ] || die 'DOCKER_ENV_FILE must name the env file of the target stack (the default .env is never a target)' 2
load_project_env
case "$target" in [a-z0-9]*) ;; *) die 'the target must be a Compose project name (lower case letters, digits, - and _)' 2 ;; esac
case "$target" in *[!a-z0-9_-]*) die 'the target must be a Compose project name (lower case letters, digits, - and _)' 2 ;; esac
[ "$(env_get APP_NAME)" = "$target" ] || die 'APP_NAME of the env file is not the --target: refusing a project that was not given' 2
[ -n "$engine" ] || engine=$(env_get DB mariadb)
case "$engine" in mariadb|postgres|sqlite) ;; *) die 'engine must be mariadb, postgres or sqlite' 2 ;; esac
[ -f "$archive" ] && [ -r "$archive" ] || die "the archive $archive is not a readable file" 2
if command -v sha256sum >/dev/null 2>&1; then sha() { sha256sum "$@"; }; else sha() { shasum -a 256 "$@"; }; fi
sqlite_path=$(env_get SQLITE_PATH var/data/basic.sqlite)
case "$sqlite_path" in /*|*..*|*[!A-Za-z0-9_./-]*) die 'SQLITE_PATH must be a relative path without ..' 2 ;; esac
sqlite_target=/var/www/html/backend/$sqlite_path
media_root=/var/www/html/backend/var

# --- identity: every container is the target's, and worker and scheduler are off -------------------------------------------
php=${target}_php; dbc=${target}_$engine; [ "$engine" != sqlite ] || dbc=$php
cstate() { # prints running, stopped, absent or error; only a successful inspect or "No such object/container" decides (Docker 29 writes it small)
  local out rc=0
  out=$(docker inspect --format '{{.State.Running}}' "$1" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ]; then case "$out" in *[Nn]'o such object'* | *[Nn]'o such container'*) echo absent ;; *) echo error ;; esac; return 0; fi
  case "$out" in true) echo running ;; false) echo stopped ;; *) echo error ;; esac
}
for c in "$php" "$dbc"; do
  [ "$(cstate "$c")" = running ] || die "container $c is not running (start the target stack first)"
  label=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$c") || die "cannot inspect $c"
  [ "$label" = "$target" ] || die "container $c belongs to project '$label', not to $target"
done
workers_off() { # at the start, and again before the restore says so
  local svc
  for svc in worker scheduler media-worker; do
    case "$(cstate "${target}_$svc")" in absent|stopped) ;; running) die "${target}_$svc is running: stop it until a test mail transport is confirmed" ;; *) die "cannot inspect ${target}_$svc" ;; esac
  done
}
workers_off

# --- database access in the target containers -------------------------------------------------------------------------------
sqlite_sql='$s=new SQLite3($argv[1],SQLITE3_OPEN_READWRITE);$s->enableExceptions(true);$r=$s->query($argv[2]);if($r->numColumns())while($x=$r->fetchArray(SQLITE3_NUM))echo implode("\t",$x),"\n";'
sql() { # one statement, rows tab separated without header; any failure is an error
  case "$engine" in
    mariadb) docker exec -i "$dbc" sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --user=root --batch --raw --skip-column-names "$MARIADB_DATABASE" -e "$1"' sh "$1" ;;
    postgres) docker exec -i "$dbc" sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --no-psqlrc --tuples-only --no-align --field-separator="$(printf "\t")" -v ON_ERROR_STOP=1 -c "$1"' sh "$1" ;;
    sqlite) docker exec -i "$php" php -r "$sqlite_sql" "$sqlite_target" "$1" ;;
  esac
}
in_php() { docker exec -i "$php" "$@"; }

# --- storage and application destination belong to the target, proved before ANY write or application mutation -------------------
# Compose labels alone do not isolate storage. Every place this script writes must be backed by storage of this project only: every
# mount that contains, equals or lies inside a destination must be a tmpfs or a named volume of this project, and the directory a
# volume binds must not be, contain or lie inside the directory another volume binds (compared as resolved real paths).
canon() { (cd -P "$1" 2>/dev/null && pwd -P); }   # the real directory behind a path (aliases, trailing slashes, symlinks resolved)
volume_names=$(docker volume ls -q) && all_volumes=$(docker volume inspect $volume_names) || die 'cannot list the Docker volumes'
check_volume() { # $1: volume name
  local row driver label device mine other others name dev
  row=$(printf '%s' "$all_volumes" | jq -r --arg n "$1" '.[] | select(.Name == $n) | [.Driver, (.Labels["com.docker.compose.project"] // ""), (.Options.device // "")] | @tsv') || die "cannot read volume $1"
  [ -n "$row" ] || die "volume $1 is unknown"
  IFS=$'\t' read -r driver label device <<< "$row"
  [ "$driver" = local ] && [ "$label" = "$target" ] || die "volume $1 is not a local volume of project $target"
  [ -n "$device" ] || return 0
  mine=$(canon "$device") || die "cannot resolve the directory $device that volume $1 binds"
  [ -n "$mine" ] || die "cannot resolve the directory $device that volume $1 binds"
  others=$(printf '%s' "$all_volumes" | jq -r '.[] | select((.Options.device // "") != "") | [.Name, .Options.device] | @tsv') || die 'cannot read the volumes'
  while IFS=$'\t' read -r name dev; do
    [ -n "$name" ] && [ "$name" != "$1" ] || continue
    other=$(canon "$dev") || true
    if [ -z "$other" ]; then
      [ "$(host_state -e "$dev")" = absent ] || die "cannot resolve the directory $dev that volume $name binds, so it is not certain that the target is isolated: run the restore with an account that can read it"
      continue
    fi
    case "$mine/" in "$other"/*) die "storage is not isolated: volume $1 ($mine) lies inside the directory of $name ($other)" ;; esac
    case "$other/" in "$mine"/*) die "storage is not isolated: the directory of $name ($other) lies inside that of volume $1 ($mine)" ;; esac
  done <<< "$others"
}
check_mounts() { # $1: container, $2: space separated destinations, or "all" for every mount of the container
  local mounts relevant type name
  mounts=$(docker inspect --format '{{json .Mounts}}' "$1") || die "cannot inspect the mounts of $1"
  relevant=$(printf '%s' "$mounts" | jq -c --arg dests "$2" '.[] | select($dests == "all" or (. as $m | ($dests | split(" ")) | any(. as $d | $d == $m.Destination or ($d | startswith($m.Destination + "/")) or ($m.Destination | startswith($d + "/")))))') || die "cannot read the mounts of $1"
  while IFS= read -r m; do
    [ -n "$m" ] || continue
    type=$(printf '%s' "$m" | jq -r .Type) && name=$(printf '%s' "$m" | jq -r '.Name // ""') || die "cannot read a mount of $1"
    case "$type" in
      tmpfs) ;;
      volume) case "$name" in "${target}_"*) check_volume "$name" ;; *) die "container $1 mounts volume '$name' that does not belong to project $target" ;; esac ;;
      *) die "container $1 has a $type mount on a restore destination: storage of $target must be its own named volumes" ;;
    esac
  done <<< "$relevant"
}
php_dests="$media_root/media/private $media_root/media/public $media_root/media/protected $media_root/media/contact-attachments $media_root/mail ${sqlite_target%/*}"
check_mounts "$php" "$php_dests"
[ "$dbc" = "$php" ] || check_mounts "$dbc" all
# The application must write where this script looks (the throwaway sign-in creates a row through php): same engine, and the host
# name php connects to resolves to the target database container.
[ "$(in_php printenv DB)" = "$engine" ] || die "php of $target uses another database engine than $engine"
case "$engine" in
  sqlite) [ "$(in_php printenv SQLITE_PATH)" = "$sqlite_path" ] || die 'php of the target uses another SQLite path' ;;
  *)
    prefix=DB; dbname_var=MARIADB_DATABASE; [ "$engine" != postgres ] || { prefix=PG; dbname_var=POSTGRES_DB; }
    app_host=$(in_php printenv "${prefix}_HOST") && app_name=$(in_php printenv "${prefix}_NAME") || die 'cannot read the database settings of php'
    app_ip=$(in_php getent hosts "$app_host" | awk 'NR == 1 { print $1 }') && [ -n "$app_ip" ] || die "php cannot resolve $app_host"
    db_ips=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$dbc") || die "cannot read the addresses of $dbc"
    case " $db_ips " in *" $app_ip "*) ;; *) die "php of $target reaches $app_host ($app_ip), which is not the database container $dbc" ;; esac
    db_name=$(docker exec "$dbc" printenv "$dbname_var") && [ "$app_name" = "$db_name" ] || die 'php uses another database name than the target database' ;;
esac

# --- the archive, verified like backup.sh verifies it ------------------------------------------------------------------------
work_base=${RESTORE_WORK_DIR:-$PROJECT_DIR/docker-data/restore-work}
mkdir -p -m 700 "$work_base" || die "cannot create $work_base"
# After a power failure or a kill nobody has removed the unpacked archive.
left=$(find "$work_base" -mindepth 1 -maxdepth 1 -name 'run.??????' -print) || die "cannot look into $work_base"
[ -z "$left" ] || printf 'restore: WARNING an interrupted restore has left an unpacked backup here, private data in the clear. Remove it if no other restore is running: %s\n' "$left" >&2
work=$(mktemp -d "$work_base/run.XXXXXX") || die 'cannot create a work directory'
check_email=''
cleanup() { # also the fallback for a throwaway account left behind by a failure
  local rc=$?
  mail_unlock || rc=1
  media_unlock || rc=1
  if [ -n "$check_email" ]; then sql "DELETE FROM app_user WHERE email = '$check_email'" > /dev/null || { echo "restore: could not remove the throwaway account $check_email" >&2; rc=1; }; fi
  rm -rf "$work" || { echo "restore: cannot remove $work, a copy of private data" >&2; rc=1; }
  [ -n "${RESTORE_WORK_DIR:-}" ] || rmdir "$work_base" 2>/dev/null || true # nothing of a restore stays in a release; another one may still use it
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
. "$(dirname "$0")/lib/media-lock.sh"
. "$(dirname "$0")/lib/mail-lock.sh"
media_lock docker exec -i "$php" php /var/www/html/backend/bin/media-lock.php /var/www/html/backend "$media_root/media"
mail_lock docker exec -i "$php" php /var/www/html/backend/bin/mail-lock.php "$media_root/mail"
tar -tzf "$archive" > "$work/names" || die 'the archive is not a readable tar.gz'
tar -tvzf "$archive" | cut -c1 > "$work/types" || die 'cannot list the archive'
rc=0; grep -qv '^[-d]$' "$work/types" || rc=$?   # 0: a bad entry, 1: none, 2: grep failed
[ "$rc" -eq 1 ] || die 'the archive holds an entry that is neither a file nor a directory (or cannot be read)'
names=$(cat "$work/names") || die 'the list of the archive cannot be read'
while IFS= read -r n; do
  case "$n" in /*|..|../*|*/..|*/../*|*[[:cntrl:]]*) die 'the archive holds an unsafe path' ;; esac
  case "$n" in manifest.json|db|db/*|media|media/*|mail|mail/*) ;; *) die 'the archive contains an unsupported destination' ;; esac
done <<< "$names"
mkdir "$work/check" && tar -xzf "$archive" --no-same-permissions -C "$work/check" || die 'cannot unpack the archive'
manifest=$work/check/manifest.json
# tar escapes special characters in its list, so the names are looked at once more in the unpacked tree.
[ -z "$(storage_foreign "$(storage_root "$work/check")" '' 2>/dev/null || echo unreadable)" ] || die 'the archive holds an unsafe name'
[ -f "$manifest" ] || die 'the archive has no manifest.json'
jq -e '.generator == "basic bin/backup.sh" and (.manifest_version == 1 or .manifest_version == 2) and (.engine | type == "string") and (.schema_version | type == "number")
  and (.doctrine_migration | type == "string") and (.files | type == "array")
  and all(.files[]; (.path | type == "string") and (.size | type == "number") and (.sha256 | test("^[0-9a-f]{64}$")))' "$manifest" > /dev/null \
  || die 'the manifest is not valid JSON of bin/backup.sh'
[ "$(jq -r .engine "$manifest")" = "$engine" ] || die "the archive holds a $(jq -r .engine "$manifest") backup, the target engine is $engine"
records_withdrawals=$(jq -r '.records_withdrawals == true' "$manifest") || die 'cannot read the withdrawal capability from the manifest'
case "$records_withdrawals" in true|false) ;; *) die 'invalid withdrawal capability result' ;; esac
started=$(jq -r '.started_at // empty' "$manifest") || die 'cannot read the backup start time'
[[ "$started" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || started='the start of the backup'
jq -j '.files[] | "\(.path)\t\(.size)\t\(.sha256)\n"' "$manifest" | LC_ALL=C sort > "$work/expected" || die 'the manifest file list is unreadable'
(cd -P "$work/check" && find . -type f ! -path ./manifest.json -print | sed 's|^\./||') > "$work/list" && names=$(cat "$work/list") || die 'listing the archive content failed'
: > "$work/actual"
while IFS= read -r path; do
  size=$(wc -c < "$work/check/$path" | tr -d ' ') && hash=$(sha < "$work/check/$path" | cut -d' ' -f1) \
    && [ -n "$size" ] && [ -n "$hash" ] || die "cannot read $path from the archive"
  printf '%s\t%s\t%s\n' "$path" "$size" "$hash" >> "$work/actual"
done <<< "$names"
LC_ALL=C sort -o "$work/actual" "$work/actual" || die 'sorting the archive content failed'
cmp -s "$work/expected" "$work/actual" || die 'the archive content differs from the manifest (file set, size or SHA-256)'
dump=db/dump.sql; case "$engine" in postgres) dump=db/dump.pgc ;; sqlite) dump=db/database.sqlite ;; esac
grep -q "^$dump	" "$work/expected" || die "the archive has no $dump"
case "$engine" in
  mariadb) head -n 3 "$work/check/$dump" | grep -q 'MariaDB dump' && tail -n 5 "$work/check/$dump" | grep -q '^-- Dump completed' || die 'the MariaDB dump is incomplete' ;;
  postgres) docker exec -i "$dbc" pg_restore --file=- < "$work/check/$dump" > /dev/null || die 'the PostgreSQL dump is incomplete' ;; # reads all of it, --list only the beginning
  sqlite) [ "$(head -c 15 "$work/check/$dump")" = 'SQLite format 3' ] || die 'the SQLite file has no SQLite header' ;;
esac
manifest_version=$(jq -r .manifest_version "$manifest") && migrations=$(jq -r .schema_version "$manifest") && latest=$(jq -r .doctrine_migration "$manifest") \
  && count=$(wc -l < "$work/expected" | tr -d ' ') || die 'cannot read the manifest'
echo "restore: archive verified ($count files, engine $engine, migration ${latest:-none})"

# --- the target must be empty: three states, an error stops ------------------------------------------------------------------
case "$engine" in
  mariadb) tables=$(sql 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()') || die 'cannot read the target database' ;;
  postgres) tables=$(sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')") || die 'cannot read the target database' ;;
  sqlite)
    state=$(in_php sh -c "$fs_probe" sh -f "$sqlite_target") || die 'cannot check the target SQLite file'
    case "$state" in absent) tables=0 ;; present) die "the target already has a SQLite database at $sqlite_path" ;; *) die 'cannot check the target SQLite file' ;; esac ;;
esac
[ "$tables" = 0 ] || die "the target database is not empty ($tables tables): restore only into a fresh stack"
case "$engine" in mariadb)
  # The dump runs as root on the target server: it may switch to the expected database exactly once and create nothing else.
  lines() { local n rc=0; n=$(grep "$@" "$work/check/$dump") || rc=$?; [ "$rc" -le 1 ] || die 'cannot search the dump'; printf '%s' "$n"; } # 1: none
  uses=$(lines -c '^USE ') && creates=$(lines -ci '^CREATE DATABASE') &&
    bad=$(lines -ciE '^[[:space:]]*(CREATE USER|GRANT|ALTER USER|DROP DATABASE|SET PASSWORD)') && wanted=$(lines -m1 '^USE `') || exit 1
  [ "$uses" = 1 ] && [ "$creates" -le 1 ] && [ "$bad" = 0 ] || die 'the dump holds statements beyond one database'
  database=$(sql 'SELECT DATABASE()') || die 'cannot read the name of the target database'
  [ "$wanted" = "USE \`$database\`;" ] || die 'the dump belongs to another database name than the target (set the same DB_NAME)' ;; esac
# "archive-only" is a decision of the person who calls, for a source that is lost (#2626). Nothing here ever falls back to it.
if [ "$deletion_log" != archive-only ]; then
  [ -n "$deletion_log" ] && [ -f "$deletion_log" ] && [ ! -L "$deletion_log" ] && [ -r "$deletion_log" ] || die 'every backup requires --deletion-log with the latest private ledger; an old archive cannot know later deletions. Only if the source is lost: --deletion-log archive-only'
  # The independently preserved source export seal defines the complete recovery cutoff. A checksum
  # computed here from the supplied path would merely bless a concurrently shortened valid prefix.
  [[ "$deletion_sha256" =~ ^[a-f0-9]{64}$ ]] || die 'every backup requires --deletion-sha256 from the locked source export; never compute it from the restore input'
fi
# --- the privacy journals: contact deletions, newsletter (R-30-24), accounts ---
# The database of an archive still holds persons who were erased after the backup, and only the live journal of the source knows them. Each journal
# is copied once, here; the comparison with the archive, the checks and the target use that copy. This host may go on writing its journal during the
# import, so the copy is compared with it once more right before it goes into the target: an erasure that came in between ends the restore.
capture_journal() { # $1: journal on this host, $2: private copy, $3: what it is called
  [ -f "$1" ] && [ ! -L "$1" ] && [ -r "$1" ] || die "the $3 must be a readable regular file"
  cat < "$1" > "$2" || die "cannot capture the $3"
  chmod 0600 "$2" || die "cannot protect the copy of the $3"
  [ -s "$2" ] || echo "restore: Notice: the $3 has no entry ($1). If you know of an erasure on the source, stop: this is not its list" >&2
}
unpacked() { # $1: -d or -f, $2: path in the unpacked archive; fails only when it is certainly not there
  case "$(host_state "$1" "$work/check/$2")" in present) return 0 ;; absent) return 1 ;; *) die "cannot look up $2 in the unpacked archive" ;; esac
}
continues_archive() { # $1: private copy, $2: name in the mail storage, $3: what it is called; the journal of the archive has to be its beginning
  local size old=$work/check/mail/$2
  unpacked -f "mail/$2" || return 0
  size=$(wc -c < "$old" | tr -d ' ') || die "cannot measure the archived $3"
  [ "$size" != 0 ] || return 0
  head -c "$size" "$1" > "$work/prefix" || die "cannot compare the $3 with the archive"
  cmp -s "$old" "$work/prefix" || die "the supplied $3 is older than, or diverges from, the archive"
}
still_the_same() { # $1: journal on this host, $2: private copy, $3: what it is called
  [ -f "$1" ] && [ ! -L "$1" ] && cmp -s "$1" "$2" ||
    die "the $3 on this host changed during the restore or cannot be read again: an erasure could be lost. Keep workers stopped, discard the target stack and restore again"
}
captured_deletion_log=$work/latest-deletions.jsonl
if [ "$deletion_log" = archive-only ]; then
  echo 'restore: WARNING --deletion-log archive-only: contact enquiries that were deleted after the backup come back' >&2
  # A site that never deleted an enquiry has no journal.
  if unpacked -f mail/deletions.jsonl; then capture_journal "$work/check/mail/deletions.jsonl" "$captured_deletion_log" 'deletion ledger of the archive'
  else : > "$captured_deletion_log" || die 'cannot create an empty deletion ledger'; echo 'restore: Notice: the archive holds no deletion ledger, so no deletion is replayed' >&2; fi
else
  capture_journal "$deletion_log" "$captured_deletion_log" 'deletion ledger'
  captured_sha256=$(sha < "$captured_deletion_log" | cut -d' ' -f1) || die 'cannot read the captured deletion ledger'
  [ "$captured_sha256" = "$deletion_sha256" ] || die 'deletion journal differs from the trusted export cutoff; nothing was restored'
  echo "restore: deletion recovery cutoff SHA-256 $deletion_sha256"
  continues_archive "$captured_deletion_log" deletions.jsonl 'deletion ledger'
fi
if [ "$newsletter_ledger" = archive-only ]; then
  [ -z "$newsletter_sha256" ] || die '--newsletter-ledger archive-only cannot verify withdrawals against a source digest' 2
  echo 'restore: WARNING --newsletter-ledger archive-only: newsletter erasures made after the backup are NOT replayed' >&2
else
  captured_newsletter_ledger=$work/newsletter-erasures.jsonl
  capture_journal "$newsletter_ledger" "$captured_newsletter_ledger" 'newsletter erasure ledger'
  continues_archive "$captured_newsletter_ledger" newsletter-erasures.jsonl 'newsletter erasure ledger'
  withdrawals=$(dirname -- "$newsletter_ledger")/newsletter-withdrawals.jsonl || die 'cannot locate the newsletter withdrawals beside the erasure ledger'
  captured_withdrawals=$work/newsletter-withdrawals.jsonl
  withdrawal_state=$(host_state -f "$withdrawals") || die 'cannot inspect newsletter withdrawals'
  case "$withdrawal_state" in
    present) capture_journal "$withdrawals" "$captured_withdrawals" 'newsletter withdrawals' ;;
    absent) [ ! -e "$withdrawals" ] && [ ! -L "$withdrawals" ] || die 'invalid newsletter withdrawals file'
      echo 'restore: WARNING Older releases did not record withdrawals, so reconcile any later unsubscribes before delivery and run bin/backup.sh --container for a new baseline.' >&2
      if [ -z "$newsletter_sha256" ] && unpacked -f mail/newsletter-withdrawals.jsonl; then
        capture_journal "$work/check/mail/newsletter-withdrawals.jsonl" "$captured_withdrawals" 'archived newsletter withdrawals'
      else
        : > "$captured_withdrawals" || die 'cannot create the empty withdrawal journal'
      fi ;;
    *) die 'cannot look up the newsletter withdrawals' ;;
  esac
  continues_archive "$captured_withdrawals" newsletter-withdrawals.jsonl 'newsletter withdrawals'
  if [ -n "$newsletter_sha256" ]; then
    captured_newsletter_sha256=$(cat "$captured_newsletter_ledger" "$captured_withdrawals" | sha | cut -d' ' -f1) || die 'cannot read the newsletter journal'
    [[ "$newsletter_sha256" =~ ^[a-f0-9]{64}$ ]] && [ "$newsletter_sha256" = "$captured_newsletter_sha256" ] ||
      die 'the newsletter journal differs from the trusted source digest'
  fi
fi
if [ "$account_ledger" = archive-only ]; then
  echo 'restore: WARNING account erasures made after the backup are NOT replayed' >&2
else
  captured_account_ledger=$work/account-erasures.jsonl
  capture_journal "$account_ledger" "$captured_account_ledger" 'account erasure ledger'
  continues_archive "$captured_account_ledger" account-erasures.jsonl 'account erasure ledger'
fi
# --- the storage of the target: nothing in it is ever followed (#2284) ---
# The folder that holds media and mail is resolved once. Every later step is one process in the container: it enters a storage, proves that it is
# the resolved folder and works from "." there. A link in the place of a storage or below it is refused, never followed, whenever it appears.
var_root=$(in_php sh -c 'cd -P "$1" && pwd -P' sh "$media_root") && [ -n "$var_root" ] || die 'cannot read the storage of the target'
enter_sh='enter() { cd -P "$1" 2>/dev/null && [ "$(pwd -P)" = "$1" ]; }; '
enter_php='$enter = static function (string $path): void { clearstatcache(true); if (!@chdir($path) || getcwd() !== $path) { throw new \RuntimeException("The storage of the target is a link, was moved or cannot be read."); } }; '
names_php='$names = static function (): array { $all = scandir("."); if (false === $all) { throw new \RuntimeException("A folder of the target cannot be listed."); } return array_values(array_diff($all, [".", ".."])); }; '
# Before anything is written the storage must be empty: only the mail lock may lie in it. The second check also admits this run's staged journals.
empty_target() { # $1: media or mail, $2...: the folders of media
  local root=$var_root/$1 found; shift
  found=$(in_php sh -c "$enter_sh"'root=$1 journal=$2 newsletter=$3 accounts=$4; shift 4
    nl="
"   # a name is missing only when the folder was listed without it
    list() { all=$nl$(find . ! -name . -prune -print)$nl || exit 1; }; there() { case "$all" in *"$nl./$1$nl"*) ;; *) return 1 ;; esac; }
    enter "${root%/*}" || exit 1
    list; there "${root##*/}" || exit 0
    enter "$root" || { echo "is a link, no folder or not readable"; exit 0; }
    if [ $# = 0 ]; then
      [ -r . ] && [ -w . ] && [ -x . ] || exit 1
      left=$(find . ! -name . -prune ! \( -type f \( -name .snapshot.lock -o -name "$journal" -o -name "$newsletter" -o -name "$accounts" \) \) -print) || exit 1
      [ -z "$left" ] || echo "is not empty"; exit 0
    fi
    list
    for name in "$@"; do
      there "$name" || continue
      kind=$(find "$name" -prune ! -type d -print) || exit 1
      [ -z "$kind" ] || { echo "holds a link or no folder at $name"; exit 0; }
      [ -r "$name" ] && [ -w "$name" ] && [ -x "$name" ] || exit 1
      left=$(find "$name" ! -path "$name" -prune -print) || exit 1
      [ -z "$left" ] || { echo "is not empty: $name"; exit 0; }
    done' sh "$root" "${ledger_target##*/}" "${newsletter_stage:-}" "${account_stage:-}" "$@") || die "cannot list the target storage ${root##*/}"
  [ -z "$found" ] || die "the target storage ${root##*/} $found: discard the target stack, or empty it"
}
# One process per storage: a folder of its own that nobody else can enter, the files unpacked and compared with the manifest there, and only then
# moved to their place. A rename does not follow what lies at the target, and the folder is looked at directly before it.
place_php=$enter_php$names_php'
  [, $root, $fresh, $storage] = $argv;
  $from = $root . "/" . $fresh . "/" . $storage;
  $move = static function (string $back, string $from, string $to) use ($enter, $names): void {
    $enter($from); $ready = $names(); $mode = fileperms(".");
    if (false === $mode) { throw new \RuntimeException("Cannot read the mode of a restored folder."); }
    $enter($to);
    if ([] !== array_intersect($ready, $names())) { throw new \RuntimeException("Something appeared in the storage of the target."); }
    foreach ($ready as $name) { if (!rename($back . "/" . $name, $name)) { throw new \RuntimeException("Cannot move a restored entry to its place."); } }
    if (!chmod(".", $mode & 07777)) { throw new \RuntimeException("Cannot set the mode of a restored folder."); }
    // Only an empty folder can be removed: nothing of the archive is left behind without a word.
    if (!rmdir($back)) { throw new \RuntimeException("Not every restored entry was moved."); }
  };
  if ("media" === $storage) {
    $enter($from);
    foreach ($names() as $name) {
      $enter($root);
      if (!in_array($name, $names(), true) && !mkdir($name, 0700)) { throw new \RuntimeException("Cannot create a folder of the target."); }
      $enter($root . "/" . $name);
      if ([] !== $names()) { throw new \RuntimeException("Something appeared in the storage of the target."); }
      $move("../" . $fresh . "/" . $storage . "/" . $name, $from . "/" . $name, $root . "/" . $name);
    }
    $enter($root);
    if (!rmdir($fresh . "/" . $storage)) { throw new \RuntimeException("Not every restored folder was moved."); }
  } else { $move("./" . $fresh . "/" . $storage, $from, $root); }
'
restore_storage() { # $1: media or mail. An archive of an older release can hold the mark of a restore that failed there: it says nothing about this one.
  local files sums=$work/check/.sums
  jq -r --arg prefix "$1/" '.files[] | select(.path | startswith($prefix) and (startswith("mail/.restore-deletions-") | not)) | "\(.sha256)  \(.path)"' "$manifest" > "$sums" \
    && files=$(wc -l < "$sums" | tr -d ' ') || die "the manifest $1 list is unreadable"
  COPYFILE_DISABLE=1 tar --no-xattrs --exclude=.snapshot.lock --exclude='.restore-deletions-*' -cf - -C "$work/check" .sums "$1" | in_php sh -c "$enter_sh"'root=$1 fresh=$2 storage=$3
    say() { echo "$1" >&2; exit 1; }
    [ -e "$root" ] || [ -L "$root" ] || mkdir "$root" || say "cannot create the storage"
    enter "$root" || say "the storage is a link, was moved or cannot be read"
    mkdir -m 700 "$fresh" && enter "$root/$fresh" && [ -O . ] || say "cannot create a folder of its own"
    tar -xf - || say "cannot unpack the files"
    found=$(find . ! -type f ! -type d) && [ -z "$found" ] || say "a link or a special file is among the files"
    [ "$5" = 0 ] || sha256sum -c .sums > /dev/null || say "a file differs from the manifest"
    php -r "$4" "$root" "$fresh" "$storage" || say "cannot move the files to their place"
    enter "$root" && rm -f "./$fresh/.sums" && rmdir "./$fresh" || say "cannot remove the folder of its own"
  ' sh "$var_root/$1" ".restore-${work##*/}" "$1" "$place_php" "$files" || die "the $1 restore failed: keep workers stopped and discard the target stack"
  rm -f "$sums" || die 'cannot remove a work file'
  echo "restore: $1: $files files are in their place"
}
# A journal is written beside its place and renamed, so nothing that lies there is written to. All of it is on the disk afterwards.
journal_php=$enter_php$names_php'
  [, $root, $name, $size, $hash, $new] = $argv;
  $enter($root);
  $there = in_array($name, $names(), true);
  if ($there && ("file" !== filetype($name) || "new" === $new)) { throw new \RuntimeException("Something lies in the place of the journal."); }
  $part = "." . ltrim($name, ".") . "-" . bin2hex(random_bytes(8));
  umask(0077);
  $file = fopen($part, "x+b");
  if (false === $file) { throw new \RuntimeException("Cannot create the journal."); }
  // An entry of the target that the given journal does not have would be lost here.
  $beginning = static function ($stream, int $length): string {
    $hash = hash_init("sha256");
    if (false === $stream || !rewind($stream) || hash_update_stream($hash, $stream, $length) !== $length) { throw new \RuntimeException("The journal of the target cannot be read."); }
    return hash_final($hash);
  };
  $read_back = hash_init("sha256");
  if (stream_copy_to_stream(STDIN, $file) !== (int) $size || !fflush($file) || !rewind($file) || hash_update_stream($read_back, $file) !== (int) $size
    || hash_final($read_back) !== $hash || !fsync($file)
    || ($there && (false === ($length = filesize($name)) || $length > (int) $size || $beginning(fopen($name, "rb"), $length) !== $beginning($file, $length)))
    || !rename($part, $name)) {
    @unlink($part);
    throw new \RuntimeException("The journal differs from the given one or cannot be written.");
  }
  for ($directory = $root; ; $directory = dirname($directory)) {
    $stream = fopen($directory === $root ? "." : $directory, "r");
    if (false === $stream || !fsync($stream)) { throw new \RuntimeException("The directory of the journal cannot be synced."); }
    fclose($stream);
    if (dirname($directory) === $directory) { break; }
  }
'
place_journal() { # $1: name in the mail storage, $2: file on this host, $3: "new" when nothing may lie there
  in_php php -r "$journal_php" "$var_root/mail" "$1" "$(wc -c < "$2" | tr -d ' ')" "$(sha < "$2" | cut -d' ' -f1)" "${3:-}" < "$2"
}
replay_erasures() { # $1: name in the mail storage, $2: command that reads it, $3: what it is called, $4: its private copy, or nothing for the one of the archive
  local wanted=yes
  if [ -n "$4" ]; then
    place_journal "$1" "$4" || die "cannot place the live $3; keep workers stopped and discard the target stack"
  else
    unpacked -f "mail/$1" || { wanted=no; echo "restore: Notice: the archive holds no $3, so nothing is replayed from it" >&2; }
  fi
  # It has to be there, or nothing may be: a journal that is missing or unreadable must not pass for one without entries.
  in_php sh -c "$enter_sh"'enter "$1" && found=$(find . ! -name . -prune -name "$2" -print) && file=$(find . ! -name . -prune -name "$2" -type f -print) || exit 1
    if [ "$3" = yes ]; then [ -n "$file" ]; else [ -z "$found" ]; fi' sh "$var_root/mail" "$1" "$wanted" ||
    die "$1 or the mail folder of the target is missing, a link, a special file or not readable: keep workers stopped and discard the target stack"
  [ "$wanted" = no ] || in_php php bin/console "$2" "$media_root/mail/$1" --no-interaction || die "$3 replay failed: keep workers stopped and discard the target stack"
}
# Backup and deployment treat the staged list as an unfinished restore through the last verification step.
# Sync the directory that held it so a power loss after success cannot bring the marker back.
remove_journal() {
  # An archive may lack either optional list. Keep the contact marker until both are gone.
  in_php sh -c "$enter_sh"'enter "$1" && rm -f "./$2" "./$3"' sh "$var_root/mail" "$newsletter_stage" "$account_stage" || return 1
  in_php php -r "$enter_php"'
    [, $root, $marker] = $argv;
    $enter($root);
    $directory = fopen(".", "r");
    if (false === $directory || "file" !== filetype($marker) || !unlink($marker) || !fsync($directory)) {
      throw new \RuntimeException("Cannot durably remove the restore marker.");
    }
    fclose($directory);
  ' "$var_root/mail" "${ledger_target##*/}"
}
# All three use the backup barrier. An archive copy cannot vouch for later erasures on the source.
stage_name() {
  local source=live
  [ "$2" != archive-only ] || source=archive
  echo ".restore-deletions-${work##*/}.$source.$1.jsonl"
}
. "$(dirname "$0")/lib/restore-commands.sh" || die 'cannot load the restore command checks'
newsletter_mode=$(restore_commands "$engine" in_php) || die 'the PHP image lacks required restore commands or the module switch'
ledger_target='' newsletter_stage='' account_stage=''
empty_target media private public protected contact-attachments
empty_target mail
ledger_target="$media_root/mail/$(stage_name deletions "$deletion_log")"
newsletter_stage=$(stage_name newsletter-erasures "$newsletter_ledger")
account_stage=$(stage_name account-erasures "$account_ledger")

# Stage once, before validation/database writes. Every subsequent consumer reads these same verified bytes.
place_journal "${ledger_target##*/}" "$captured_deletion_log" new || die 'cannot stage the complete trusted deletion ledger; keep workers stopped and discard the target stack'
# Use the application's complete outcome-aware parser before any database write. Pending/legacy outcomes must first
# be reconciled against the ORIGINAL live database; guessing from the old database would erase rolled-back work.
replay_from=$ledger_target
if ! in_php php bin/console app:contact:validate-deletions "$ledger_target" --no-interaction; then
  # A deletion that was interrupted, or that ran when the backup began, has no outcome in the archive, and the original is gone. The journal and the
  # database of one archive belong together, so the restored database knows the answer: it is asked after the import.
  [ "$deletion_log" = archive-only ] || die 'the latest deletion ledger is invalid or has unresolved outcomes; reconcile it on the original live installation'
  jq -s -e 'group_by(.op) | any(length == 1 and .[0].state == "pending")' "$captured_deletion_log" > /dev/null 2>&1 ||
    die 'the list of contact deletions in this archive is damaged, so the archive cannot be restored without the source; nothing was restored. Take an older one: the list was damaged at some time, and before that it was whole'
  [ "$manifest_version" = 2 ] || die 'a version-1 archive cannot resolve pending deletions. Use a version-2 recovery archive. Nothing was restored.'
  replay_from=$media_root/mail/deletions.jsonl
  echo 'restore: a deletion in the archive was interrupted. The restore goes on, and the restored database tells afterwards how it ended'
fi
if [ "$manifest_version" = 1 ]; then
  # The old schema cannot execute current ORM replay. Refuse before writing rather than resurrect erased content.
  jq -s -e 'all(.[]; .state != "committed")' "$captured_deletion_log" > /dev/null || die 'a version-1 archive cannot safely replay committed deletions; use a version-2 recovery archive; nothing was restored'
fi

# Stage before the database can bring anybody back, even when the import of mail never starts.
stage_erasures() {
  local copy=$3
  if [ -z "$copy" ]; then
    unpacked -f "mail/$2" || return 0
    copy=$work/check/mail/$2
  fi
  place_journal "$1" "$copy" new || die "cannot stage $2; discard the target stack"
}
stage_erasures "$newsletter_stage" newsletter-erasures.jsonl "${captured_newsletter_ledger:-}"
stage_erasures "$account_stage" account-erasures.jsonl "${captured_account_ledger:-}"

# --- restore -------------------------------------------------------------------------------------------------------------------
echo "restore: restoring into project $target ($dbc)"
case "$engine" in
  mariadb) docker exec -i "$dbc" sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --user=root' < "$work/check/$dump" || die 'the MariaDB restore failed: discard the target stack'
    if docker exec "$dbc" sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb-check --user=root --analyze -- "$MARIADB_DATABASE"' > /dev/null; then
      echo 'restore: MariaDB table statistics refreshed'
    else
      echo 'restore: WARNING MariaDB statistics refresh failed after import' >&2
    fi
    ;;
  postgres)
    docker exec -i "$dbc" sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec pg_restore --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --no-owner --no-privileges --exit-on-error --single-transaction' < "$work/check/$dump" || die 'the PostgreSQL restore failed: discard the target stack'
    if sql 'ANALYZE' > /dev/null; then
      echo 'restore: PostgreSQL ANALYZE refreshed table statistics'
    else
      echo 'restore: WARNING PostgreSQL ANALYZE failed after import' >&2
    fi
    ;;
  sqlite)
    # A unique temporary file beside the database (data volume, not tmpfs), checked, then linked into place: link never overwrites.
    in_php php -r '$f=$argv[1];$t=dirname($f)."/.restore-".bin2hex(random_bytes(8));register_shutdown_function(function()use($t){if(file_exists($t)&&!unlink($t))exit(1);});$o=fopen($t,"xb");if(stream_copy_to_stream(fopen("php://stdin","rb"),$o)===false)throw new Exception("copy failed");fclose($o);if(!chmod($t,0600))throw new Exception("mode cannot be set");if(filesize($t)!==(int)$argv[2])throw new Exception("size differs from the manifest");$d=new SQLite3($t,SQLITE3_OPEN_READONLY);$d->enableExceptions(true);if($d->querySingle("PRAGMA integrity_check")!=="ok")throw new Exception("integrity check failed");$d->close();if(!link($t,$f))throw new Exception("target exists");' "$sqlite_target" "$(wc -c < "$work/check/$dump" | tr -d ' ')" < "$work/check/$dump" || die 'the SQLite restore failed: discard the target stack' ;;
esac

# Compare the imported database before Doctrine advances its history. Even an empty account
# ledger checks orphaned mail against the current customer tables before the sign-in proof.
meta=$(sql 'SELECT COUNT(*), MAX(version) FROM doctrine_migration_versions') || die 'cannot read the migration state of the restored database'
meta=${meta%NULL}
[ "${meta%%$'\t'*}" = "$migrations" ] && [ "${meta#*$'\t'}" = "$latest" ] \
  || die "the restored migration state ($meta) differs from the manifest"
echo "restore: migration $meta equals the manifest"
echo 'restore: applying pending migrations with doctrine:migrations:migrate before erasure replay and sign-in'
in_php php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration \
  || die 'schema upgrade failed before verification. Discard the target and repeat bin/restore.sh on an empty stack.'
# Older archives can predate these stores. Only the fixed names below enter SQL.
case "$engine" in
  mariadb) catalog='information_schema.tables WHERE table_schema = DATABASE() AND table_name' ;;
  postgres) catalog='pg_catalog.pg_class WHERE pg_catalog.pg_table_is_visible(oid) AND relname' ;;
  sqlite) catalog="sqlite_master WHERE type = 'table' AND name" ;;
esac
for store in app_session customer_session remember_device; do
  present=$(sql "SELECT COUNT(*) FROM $catalog = '$store'") || die "cannot check for $store: discard the target stack"
  case "$present" in
    0) continue ;;
    1) ;;
    *) die "unexpected table count for $store: discard the target stack" ;;
  esac
  sql "DELETE FROM $store" > /dev/null || die "cannot clear $store: discard the target stack"
  remaining=$(sql "SELECT COUNT(*) FROM $store") || die "cannot verify $store: discard the target stack"
  [ "$remaining" = 0 ] || die "$store still holds restored credentials: discard the target stack"
done

if unpacked -d media; then
  # umask 077 and the archive's own modes must not reach the target: nginx (another user) serves public and protected media, and nothing else.
  chmod -R u+rwX,go-rwx "$work/check/media" || die 'cannot restrict the media modes'
  for folder in public protected; do
    ! unpacked -d "media/$folder" || chmod -R go+rX "$work/check/media/$folder" || die 'cannot set the modes of the served media'
  done
  empty_target media private public protected contact-attachments
  restore_storage media
else
  echo 'restore: the archive holds no media'
fi

if unpacked -d mail; then
  chmod -R go-rwx "$work/check/mail" || die 'cannot restrict private mail modes'
  empty_target mail
  restore_storage mail
else
  echo 'restore: the archive holds no mail storage'
fi

[ "$deletion_log" = archive-only ] || still_the_same "$deletion_log" "$captured_deletion_log" 'deletion ledger'
if [ "$manifest_version" = 2 ]; then
  # Zero-match replay never appends to the journal, so its final bytes and the entries of the directories are on the disk before it.
  place_journal deletions.jsonl "$captured_deletion_log" || die 'cannot durably preserve the latest deletion journal; keep workers stopped and discard the target stack'
  if [ ! -s "$captured_deletion_log" ]; then
    known=$(sql 'SELECT COUNT(*) FROM contact_deletion') || die 'cannot read which deletions the restored database knows'
    [ "$known" = 0 ] || echo "restore: WARNING the list of contact deletions is empty, but the database knows of deleted enquiries ($known): the list was lost at some time. Enquiries that were deleted after the backup come back" >&2
  fi
  # The staged copy lay in the target during the whole import: it is written once more, and only if it is still the same.
  place_journal "${ledger_target##*/}" "$captured_deletion_log" || die 'cannot renew the staged deletion ledger; keep workers stopped and discard the target stack'
  # The isolated stack has no workers. Release the filesystem lease before application cleanup obtains that same lease.
  mail_unlock || die 'cannot release the mail snapshot lease'
  mail_lock_pid=''
  if [ "$replay_from" != "$ledger_target" ] && ! in_php php bin/console app:contact:reconcile-deletions --archive-only --no-interaction; then
    die 'the restored database does not tell how an interrupted deletion of the archive ended: keep workers stopped and discard the target stack'
  fi
  if ! in_php php bin/console app:contact:replay-deletions "$replay_from" --no-interaction; then
    die 'deletion replay failed: keep workers stopped and discard the target stack'
  fi
  # A backup may contain committed erasure work whose source rows are already gone. Drain both that work and any
  # newly replayed deletions before declaring recovery complete; an in-memory callback cannot survive a crash.
  if ! in_php php bin/console app:mail:drain-erasures --no-interaction; then
    die 'mail erasure recovery failed: keep workers stopped and discard the target stack'
  fi
fi

check_withdrawals() {
  if [ "$withdrawal_state" = present ]; then
    still_the_same "$withdrawals" "$captured_withdrawals" 'newsletter withdrawals'
  elif [ "$(host_state -e "$withdrawals")" != absent ] || [ -L "$withdrawals" ]; then
    die 'the newsletter withdrawal journal changed during restore. Keep workers stopped and discard the target stack'
  fi
}
if [ "$newsletter_ledger" != archive-only ]; then
  check_withdrawals
  place_journal newsletter-withdrawals.jsonl "$captured_withdrawals" || die 'cannot preserve newsletter withdrawals. Keep workers stopped and discard the target stack'
elif unpacked -f mail/newsletter-withdrawals.jsonl && ! unpacked -f mail/newsletter-erasures.jsonl; then
  die 'the newsletter erasure journal is missing beside the withdrawals'
fi
# Put the live ledger in place of the archive's copy, then erase again whoever came back with the database.
[ "$newsletter_ledger" = archive-only ] || still_the_same "$newsletter_ledger" "$captured_newsletter_ledger" 'newsletter erasure ledger'
# An older PHP image accepts the original command but silently ignores withdrawal evidence.
newsletter_command=app:newsletter:replay-erasures
if [ "$newsletter_mode" = replay ] && { [ -s "${captured_withdrawals:-}" ] || unpacked -f mail/newsletter-withdrawals.jsonl; }; then
  newsletter_command=app:newsletter:replay-erasures-and-withdrawals
fi
replay_erasures newsletter-erasures.jsonl "$newsletter_command" 'newsletter erasure ledger' "${captured_newsletter_ledger:-}"
[ "$account_ledger" = archive-only ] || still_the_same "$account_ledger" "$captured_account_ledger" 'account erasure ledger'
replay_erasures account-erasures.jsonl app:account:replay-erasures 'account erasure ledger' "${captured_account_ledger:-}"
# A rollback leaves the journal on disk, but the old application cannot append
# withdrawals. A deployment backup can name the incoming image in app_version.
archived_withdrawals=absent
if [ "$records_withdrawals" = true ] && unpacked -f mail/newsletter-withdrawals.jsonl; then
  archived_withdrawals=present
  if [ ! -s "$work/check/mail/newsletter-withdrawals.jsonl" ]; then
    echo 'restore: The archived withdrawal list is empty. No withdrawals were recorded at backup.' >&2
  fi
else
  echo "restore: The archive has no reliable withdrawal list. Newsletter withdrawals are unknown since $started." >&2
fi
# The archive prefix alone cannot prove that a later withdrawal was not lost.
# Older archives without the newsletter schema have no recipients to recover.
if [ "$newsletter_mode" = legacy ]; then
  # The old image ignores withdrawals. Store an explicit off choice even when the module used its default.
  sql "UPDATE module_state SET active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE module_id = 'newsletter'" >/dev/null &&
    sql "INSERT INTO module_state (module_id, active, updated_at) SELECT 'newsletter', FALSE, CURRENT_TIMESTAMP WHERE NOT EXISTS (SELECT 1 FROM module_state WHERE module_id = 'newsletter')" >/dev/null &&
    disabled=$(sql "SELECT COUNT(*) FROM module_state WHERE module_id = 'newsletter' AND active = FALSE") &&
    [ "$disabled" = 1 ] || die 'cannot verify Newsletter is off. Keep the site closed'
  if [ "${DEPLOY_ADMIN_ACTION:-}" = restore ] && [ -n "${RESTORE_WORK_DIR:-}" ]; then
    mkdir -p "$work_base/newsletter-off" || die 'cannot record the Newsletter switch for the operator'
  fi
  echo 'restore: Newsletter is off because this release cannot safely replay withdrawals. Reconcile later unsubscribes before switching Newsletter on in Modules.' >&2
elif [ "$archived_withdrawals" = absent ] || [ -z "$newsletter_sha256" ] || [ "${withdrawal_state:-absent}" != present ]; then
  has_newsletter=$(sql "SELECT COUNT(*) FROM doctrine_migration_versions WHERE version LIKE '%Version20261114103600'") ||
    die 'cannot check for the newsletter schema'
  case "$has_newsletter" in
    0) ;;
    1)
      subscribers=$(sql 'SELECT COUNT(*) FROM newsletter_subscriber') || die 'cannot check the restored newsletter subscribers'
      case "$subscribers" in ''|*[!0-9]*) die 'invalid newsletter subscriber count' ;; esac
      if [ "$subscribers" != 0 ]; then
        in_php php bin/console app:newsletter:hold-recovery --no-interaction ||
          die 'cannot hold newsletter delivery. Keep workers stopped and discard the target stack'
        # A startup retry skips the import. Keep the notice in this restore's private directory.
        if [ "${DEPLOY_ADMIN_ACTION:-}" = restore ] && [ -n "${RESTORE_WORK_DIR:-}" ]; then
          mkdir -p "$work_base/newsletter-held" || die 'cannot record the newsletter hold for the operator'
        fi
        echo 'restore: WARNING newsletter withdrawals cannot be verified. Campaigns are on hold. Supply the missing journal or run app:newsletter:release-recovery (docs/operations.md).' >&2
      fi
      ;;
    *) die 'unknown newsletter migration state' ;;
  esac
fi
[ "$newsletter_ledger" = archive-only ] || still_the_same "$newsletter_ledger" "$captured_newsletter_ledger" 'newsletter erasure ledger'
[ "$newsletter_ledger" = archive-only ] || check_withdrawals

# --- proof ---------------------------------------------------------------------------------------------------------------------
# Earlier restores could lose the marker before sign-in. Require independent confirmation for every possible leftover.
pattern='^restore-check-[0-9a-f]{16}@example[.]test$'
case "$engine" in
  mariadb) suspect="LOWER(email) REGEXP '$pattern'" ;;
  postgres) suspect="LOWER(email) ~ '$pattern'" ;;
  sqlite)
    hex=$(printf '[0-9a-f]%.0s' {1..16})
    suspect="LOWER(email) GLOB 'restore-check-$hex@example.test'" ;;
esac
inherited=$(sql "SELECT COUNT(*) FROM app_user WHERE $suspect") || die 'cannot check for inherited restore accounts'
case "$inherited" in ''|*[!0-9]*) die 'cannot check for inherited restore accounts' ;; esac
if [ "$inherited" != 0 ] || [ "${#verified_staff[@]}" != 0 ]; then
  review="an older restore may have left temporary staff accounts, so keep workers stopped and inspect them with docker exec $php php bin/console dbal:run-sql \"SELECT id, email, profiles, status FROM app_user WHERE $suspect\" before retrying on an empty target with --verified-staff-id only for each independently verified legitimate match"
  [ "$inherited" = "${#verified_staff[@]}" ] || die "$review"
  # Compare exact sets outside SQL. A duplicate, unrelated or missing ID must not cover another account.
  actual=$(sql "SELECT id FROM app_user WHERE $suspect" | LC_ALL=C sort) || die 'cannot read inherited staff IDs'
  expected=$(printf '%s\n' "${verified_staff[@]}" | LC_ALL=C sort) || die 'cannot sort verified staff IDs'
  [ "$actual" = "$expected" ] || die "$review"
  for staff_id in "${verified_staff[@]}"; do
    printf 'restore: operator verified staff ID %s in %s\n' "$staff_id" "$target" >&2
  done
fi
operators=$(sql 'SELECT COUNT(*) FROM operators') || die 'cannot read the operator record'
settings=$(sql 'SELECT site_name FROM settings WHERE id = 1 AND site_name IS NOT NULL') || die 'cannot read the settings'
accounts=$(sql 'SELECT COUNT(*) FROM app_user') || die 'cannot read the staff accounts'
case "$accounts" in ''|*[!0-9]*) die 'cannot read the staff accounts' ;; esac
# Only what a worker would still send; accepted, cancelled and failed mails stay in the table for good.
queued=$(sql "SELECT COUNT(*) FROM mail_intent WHERE status IN ('queued', 'sending')") || die 'cannot read the mail queue'
case "$queued" in 0) waiting='no mail waits to be sent' ;; ''|*[!0-9]*) die 'cannot read the mail queue' ;; *) waiting="mails that wait to be sent: $queued. They stay unsent" ;; esac
# Legal revisions (P27): a restored database that ran the migration must carry the table with at most one live revision per document;
# an older archive has no such table yet and is not asked for it.
legal=none
has_legal=$(sql "SELECT COUNT(*) FROM doctrine_migration_versions WHERE version LIKE '%Version20261105000100'") || die 'cannot read the migration list'
case "$has_legal" in 0|1) ;; *) die 'cannot read the migration list' ;; esac
if [ "$has_legal" = 1 ]; then
  legal=$(sql 'SELECT COUNT(*) FROM legal_revision') || die 'cannot read the legal revisions'
  double=$(sql 'SELECT COUNT(*) FROM (SELECT 1 FROM legal_revision WHERE live = 1 GROUP BY kind, locale HAVING COUNT(*) > 1) d') || die 'cannot check the live legal revisions'
  [ "$double" = 0 ] || die 'a legal document has two live revisions'
fi
[ "$operators" = 1 ] || die "the operator record is missing ($operators rows)"
[ -n "$settings" ] || die 'the settings row is missing'
# Sign-in through php-fpm (FastCGI inside the target php container, no published port): a throwaway admin is created, signs in with
# the generated password (kept in a shell variable only), signs out, and is deleted again; the account count must come back.
fcgi() { # method uri [body] [cookie]
  local body=${3:-} query=''
  case "$2" in *\?*) query=${2#*\?} ;; esac
  export HTTP_COOKIE=${4:-}   # by name only: the session cookie never appears in an argument
  # No pipe: a container that has ended before it reads would break printf, and with pipefail a request that succeeded would count as failed.
  docker exec -i -e REQUEST_METHOD="$1" -e REQUEST_URI="$2" -e QUERY_STRING="$query" -e SCRIPT_NAME=/index.php \
    -e SCRIPT_FILENAME=/var/www/html/backend/public/index.php -e HTTP_HOST=localhost -e HTTP_ACCEPT=application/json -e HTTP_ORIGIN="$origin" \
    -e HTTP_COOKIE -e CONTENT_TYPE=application/json -e CONTENT_LENGTH=${#body} -e SERVER_PROTOCOL=HTTP/1.1 -e REMOTE_ADDR=127.0.0.1 "$php" cgi-fcgi -bind -connect 127.0.0.1:9000 < <(printf '%s' "$body")
}
origin=$(in_php printenv APP_PUBLIC_BASE_URL) || die 'APP_PUBLIC_BASE_URL is not set in the target php container'
suffix=$(head -c 8 /dev/urandom | od -An -v -tx1 | tr -d ' \n') && [ "${#suffix}" = 16 ] || die 'cannot name the throwaway account'
# Arm the cleanup trap only after excluding a collision with existing staff.
candidate=restore-check-$suffix@example.test
matches=$(sql "SELECT COUNT(*) FROM app_user WHERE email = '$candidate'") && [ "$matches" = 0 ] || die 'cannot confirm an unused throwaway address'
check_email=$candidate
password=$(in_php php bin/console app:admin:create "$check_email" | tail -n 1) || die 'cannot create the throwaway account'
matches=$(sql "SELECT COUNT(*) FROM app_user WHERE email = '$check_email'") && [ "$matches" = 1 ] || die 'the throwaway account is not in the target database: php writes elsewhere'
token=$(fcgi GET '/api/forms/token?form=login' | tail -n 1) || die 'cannot get a sign-in token'
login=$({ printf '%s\n' "$password"; printf '%s' "$token"; } | jq -Rsc --arg e "$check_email" 'split("\n") | {email: $e, password: .[0], hp: ""} + (.[1:] | join("\n") | fromjson)') || die 'cannot write the sign-in request'
reply=$(fcgi POST /api/login "$login") || die 'the sign-in request failed'
unset password token login
printf '%s\n' "$reply" | tail -n 1 | jq -e --arg e "$check_email" '.email == $e and (.profiles | index("ROLE_ADMIN"))' > /dev/null || die 'the throwaway account cannot sign in'
cookie=$(printf '%s\n' "$reply" | sed -n 's/^Set-Cookie: \([^;]*\);.*/\1/p' | awk 'NR == 1') && [ -n "$cookie" ] || die 'the sign-in sets no session cookie'
logout_reply=$(fcgi POST /api/logout '{}' "$cookie") || die 'the sign-out of the throwaway account failed'
case "$logout_reply" in 'Status: 204'*) ;; *) die 'the sign-out of the throwaway account failed' ;; esac
sql "DELETE FROM app_user WHERE email = '$check_email'" > /dev/null || die 'cannot remove the throwaway account'
matches=$(sql "SELECT COUNT(*) FROM app_user WHERE email = '$check_email'") && [ "$matches" = 0 ] || die 'cannot verify removal of the throwaway account'
check_email=''
remaining=$(sql 'SELECT COUNT(*) FROM app_user') || die 'cannot recount the staff accounts'
[ "$remaining" = "$accounts" ] || die 'the account count changed after the sign-in check'
media_lock_check
[ -z "$mail_lock_pid" ] || mail_lock_check
workers_off
# Only the journals were written through so far. "OK" has to be true after a power failure as well; the containers have one kernel, so this is for all of them.
in_php sync || die 'nobody knows whether the restored files are on the disk; discard the target stack'
# Neither is in the database, and with the other content model the site runs without its pages (#2626).
jq -r 'def said: . // "unknown" | tostring | gsub("[^A-Za-z0-9,_-]"; "?");
  "restore: made with APP_CONTENT_MODEL=\(.content_model | said) and APP_MODULES_AVAILABLE=\(.modules_available | said); the .env needs the same values"' "$manifest" || die 'cannot read the manifest'
echo "restore: operator record present, settings present (site name '$settings'), $accounts staff accounts"
echo "restore: legal revisions: $legal"
echo 'restore: sign-in with a throwaway account works; the account is removed again'
echo "restore: $waiting; worker and scheduler are off in $target, start them only after a test mail transport is confirmed"
remove_journal || die 'cannot confirm durable removal of the restore marker; discard the target stack'
echo "restore: OK into project $target"
