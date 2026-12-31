# shellcheck shell=bash
# bin/backup.sh and bin/restore.sh against everything that does not belong into the media and the mail storage (#2284): a link, a
# FIFO, another kind of entry or an unreadable one, at every level, at the beginning and after each wait. Nothing outside the storage
# may be read into an archive, changed or removed; the run ends with a message and without an archive. The database is a stand-in,
# every file operation is real. Sourced after lib.sh by storage-objects-backup, storage-objects-restore and storage-names.
# The same table for the application is backend/tests/Integration/Media/StorageObjectsTest.php.
export DOCKER_MODE=dev OBJ="$T_DIR"
export OBJ_OUT=${OBJ_OUT:-$OBJ/outside} # what lies outside the storage
mkdir -p "$OBJ/stubs" "$OBJ/template/media/private/work/asset" "$OBJ/template/media/private/asset" "$OBJ/template/media/private/tombstones" \
  "$OBJ/template/media/public/asset/v2" "$OBJ/template/media/protected/asset" "$OBJ/template/media/contact-attachments" "$OBJ/template/mail/2026/11"
for file in media/private/asset/original media/private/asset/record.json media/private/asset/lock media/private/tombstones/erased.json media/private/work/asset/input \
  media/public/asset/v2/160.webp media/protected/asset/document media/contact-attachments/a1 mail/2026/11/a.eml mail/2026/11/a.eml.json \
  mail/deletions.jsonl mail/newsletter-erasures.jsonl mail/account-erasures.jsonl mail/.snapshot.lock; do
  : > "$OBJ/template/$file"
  case "$file" in
    *lock) ;;
    *.jsonl) printf '{"inside":"%s"}\n' "$file" > "$OBJ/template/$file" ;; # a line that a backup takes for whole
    *) printf 'inside %s\n' "$file" > "$OBJ/template/$file" ;;
  esac
done
printf 'APP_NAME=objects\nDB=mariadb\n' > "$OBJ/env"
printf '{"op":"1","state":"committed"}\n' > "$OBJ/journal"
cp "$OBJ/journal" "$OBJ/template/mail/deletions.jsonl"

# plant <object> <path>: puts the object in the place of what is there. Prints nothing when it cannot (root reads everything).
cat > "$OBJ/plant" <<'SH'
#!/bin/bash
chmod -R u+rwX "$2" 2>/dev/null
folder=0; [ ! -d "$2" ] || folder=1
[ "$1" = unreadable ] || rm -rf "$2"
mkdir -p "$(dirname "$2")"
case "$1" in
  'link to a file') ln -s "$OBJ_OUT/canary" "$2" ;;
  'link to a folder') ln -s "$OBJ_OUT/folder" "$2" ;;
  'dangling link') ln -s "$OBJ_OUT/missing" "$2" ;;
  'other kind') if [ "$folder" = 1 ]; then echo foreign > "$2"; else mkdir "$2"; echo foreign > "$2/foreign"; fi ;;
  FIFO) mkfifo "$2" ;;
  unreadable) chmod 000 "$2" ;;
esac
SH
# at <moment>: a stand-in calls it where the real run waits. PLANT_DO is a command in place of an object.
cat > "$OBJ/at" <<'SH'
#!/bin/bash
[ "$1" != "${PLANT_AT:-}" ] || { echo planted > "$OBJ/planted"; if [ -n "${PLANT_DO:-}" ]; then eval "$PLANT_DO"; else "$OBJ/plant" "$PLANT_OBJECT" "$PLANT_PATH"; fi; }
SH
cat > "$OBJ/stubs/php" <<'SH'
#!/bin/bash
case "$1" in
  *backup-schema.php)
    # Only the synthetic server clients send this catalogue. Tiny SQLite fixtures lack the release schema.
    awk 'END {print (NR == 1 && $0 == "catalogue" ? "complete" : "incomplete")}'; exit ;;
esac
case "$1" in *mail-lock.php|*media-lock.php) echo locked; read -r release; exit 0 ;; *erasure-list-check.php) exec "$LIST_CHECK" "$2" ;; esac
exec "$OBJ_PHP" "$@"
SH
cat > "$OBJ/stubs/docker" <<'SH'
#!/bin/bash
case "$1" in
  ps) [ -z "${OBJ_WORKERS:-}" ] || printf '%s\n' $OBJ_WORKERS; exit 0 ;;
  info) echo "$OBJ"; exit 0 ;;
  start|stop|update) exit 0 ;;
  volume) if [ "$2" = ls ]; then echo objects_media; else echo '[{"Name":"objects_media","Driver":"local","Labels":{"com.docker.compose.project":"objects"},"Options":null}]'; fi; exit 0 ;;
  inspect)
    case "$*" in
      *Mounts*) echo '[{"Type":"volume","Name":"objects_media","Destination":"/var/www/html/backend/var"}]' ;;
      *IPAddress*) echo '10.0.0.5 ' ;;
      *Labels*) echo objects ;;
      *_worker*|*_media-worker*|*_scheduler*) echo 'Error: No such object: x' >&2; exit 1 ;;
      *) echo true ;;
    esac; exit 0 ;;
esac
shift; [ "$1" != -i ] || shift
if [ "$1" = -w ]; then # bin/backup.sh in the php container, with the settings that the host gives it
  shift 2; settings=(); while [ "$1" = -e ]; do settings+=("$2"); shift 2; done
  [ "$1 $2 $3 $4" = 'objects_php bash bin/backup.sh --runtime' ] || exit 95
  shift 3; exec env DB=mariadb DB_NAME=basic DB_USER=root DB_PASSWORD=x DB_HOST=mariadb APP_NAME=objects DOCKER_MODE=prod ${settings[@]+"${settings[@]}"} bash "$OBJ_ROOT/bin/backup.sh" "$@"
fi
if [ "$1" = -e ]; then
  uri=''; while [ "$1" = -e ]; do case "$2" in REQUEST_URI=*) uri=${2#*=} ;; esac; shift 2; done
  case "$uri" in
    /api/forms/token*) echo '{}' ;;
    /api/login) body=$(cat); printf 'Status: 200\nSet-Cookie: synthetic=session; Secure\n\n'; printf '%s' "$body" | jq -c '{email,profiles:["ROLE_ADMIN"]}' ;;
    /api/logout) while read -r _; do :; done; printf 'Status: 204\n\n' ;;
  esac; exit 0
fi
shift
case "$*" in
  'php -r '*'/var/www/html/backend/var/data backup') exec "$OBJ_PHP" -r "$3" "$OBJ/stubs" backup ;;
  'sh -c if grep -F newsletter-withdrawals.jsonl '*/FilesystemNewsletterErasureLedger.php)
    exec sh -c "$3" sh "$OBJ_ROOT/${5#/var/www/html/}" ;;
  # The storages of the container are the live ones. A link in their place is not followed here: the container has its own mount.
  'mktemp /var/www/html/backend/var/'*) kind=${2#/var/www/html/backend/var/}; kind=${kind%%/*}
    [ ! -L "$OBJ/live/$kind" ] || [ "$OBJ/live/$kind/." -ef "$OBJ/live/shared/$kind/." ] || exit 1
    mktemp "$OBJ/live/$kind/.backup.XXXXXX"; exit ;;
  'rm -f '*/.backup.*) exec "$@" ;;
  *backup-schema.php*) cat >/dev/null || exit 1; echo "${STUB_SCHEMA:-complete}"; exit 0 ;;
  *'table_name IS NOT NULL'*|*'table_schema NOT IN'*|*'name IS NOT NULL'*) echo 5; exit 0 ;;
  *'JSON_ARRAY('*|*'json_build_array('*|*'json_array('*) echo catalogue; exit 0 ;;
  *Version20261105000100*) echo 0; exit 0 ;;
  *'FROM operators'*) echo 1; exit 0 ;;
  *erasure-list-check.php*) exec "$LIST_CHECK" "${!#}" ;;
  *mail-lock.php*) "$OBJ/at" lock; echo locked; read -r release; exit 0 ;;
  *media-lock.php*) echo locked; read -r release; exit 0 ;;
  'printenv DB') echo mariadb; exit 0 ;; 'printenv DB_NAME'|'printenv MARIADB_DATABASE') echo basic; exit 0 ;; 'printenv DB_HOST') echo mariadb; exit 0 ;;
  'getent hosts mariadb') echo '10.0.0.5 mariadb'; exit 0 ;; 'printenv APP_PUBLIC_BASE_URL') echo http://localhost; exit 0 ;;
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
  *doctrine:migrations:migrate*) exit 0 ;;
  *app:contact:validate-deletions*) exit 0 ;;
  *app:contact:replay-deletions*) exit 0 ;;
  *app:mail:drain-erasures*) "$OBJ/at" replay; exit 0 ;;
  *app:newsletter:replay-erasures*) "$OBJ/at" newsletter; exit 0 ;;
  *app:account:replay-erasures*) exit 0 ;;
  *app:admin:create*) touch "$OBJ/account"; echo synthetic-password; exit 0 ;;
  *contact_deletion*|*636f6e746163745f64656c6574696f6e*) echo 1; exit 0 ;;
  *mariadb-dump*) "$OBJ/at" dump; printf -- '-- MariaDB dump\nUSE `basic`;\n-- Dump completed\n'; exit 0 ;;
  *'SELECT COUNT(*), MAX(version)'*) printf '1\tV1\n'; exit 0 ;;
  *'SELECT DATABASE()'*) echo basic; exit 0 ;;
  *information_schema*) echo 0; exit 0 ;;
  *'FROM operators'*) echo 1; exit 0 ;;
  *'SELECT site_name'*) echo Synthetic; exit 0 ;;
  *'SELECT COUNT(*) FROM app_user'*) [ -f "$OBJ/account" ] && echo 1 || echo 0; exit 0 ;;
  *'DELETE FROM app_user'*) rm -f "$OBJ/account"; exit 0 ;;
  *'SELECT COUNT('*) echo 0; exit 0 ;;
  *'mariadb --user=root') cat > "$OBJ/restored.sql"; "$OBJ/at" import; exit 0 ;;
  *'exec mariadb-check '*) exit 0 ;;
esac
args=(); for arg in "$@"; do args+=("${arg//\/var\/www\/html\/backend/$OBJ/target}"); done
exec "${args[@]}"
SH
# The restore unpacks each storage in one process in the container. After that the files wait there for their comparison and their place.
OBJ_TAR=$(command -v tar); export OBJ_TAR
cat > "$OBJ/stubs/tar" <<'SH'
#!/bin/bash
[ "$*" = '-xf -' ] || exec "$OBJ_TAR" "$@"
"$OBJ_TAR" "$@"; rc=$?
"$OBJ/at" "tar$(< "$OBJ/tars")"; echo x >> "$OBJ/tars"; exit "$rc"
SH
# The clients of the database in the php container.
cat > "$OBJ/stubs/mariadb" <<'SH'
#!/bin/bash
case "$*" in
  *contact_deletion*|*"table_name='doctrine_migration_versions'"*) echo 1 ;;
  *'SELECT COUNT(*), MAX(version)'*) printf '1\tV1\n' ;;
  *'table_name IS NOT NULL'*|*'table_schema NOT IN'*) echo 5 ;;
  *'JSON_ARRAY('*|*'json_build_array('*) echo catalogue ;;
  *Version20261105000100*) echo 0 ;;
  *'FROM operators'*) echo 1 ;;
  *) echo "mariadb: unexpected $*" >&2; exit 95 ;;
esac
SH
printf '#!/bin/bash\nprintf -- "-- MariaDB dump\\nUSE \\`basic\\`;\\n-- Dump completed\\n"\n' > "$OBJ/stubs/mariadb-dump"
export OBJ_ROOT="$T_ROOT"
. "$T_ROOT/bin/tests/fixtures/descriptor-lock.sh"
chmod +x "$OBJ/plant" "$OBJ/at" "$OBJ/stubs/"*
OBJ_PHP=$(command -v php); LIST_CHECK="$T_ROOT/bin/tests/fixtures/list-check.sh"; export OBJ_PHP LIST_CHECK
export PATH="$OBJ/stubs:$PATH" DOCKER_ENV_FILE="$OBJ/env" BACKUP_DIR="$OBJ/backups" MEDIA_VOLUME_PATH="$OBJ/live/media" MAIL_VOLUME_PATH="$OBJ/live/mail" RESTORE_WORK_DIR="$OBJ/work"
objects=('link to a file' 'link to a folder' 'dangling link' 'other kind' FIFO)
[ "$(id -u)" = 0 ] && printf '  root reads everything: no cases with an unreadable entry\n' || objects+=(unreadable)

# Names, kinds, modes and contents of everything outside.
outside() { (cd "$OBJ_OUT" && find . -exec ls -ld {} + | awk '{print $1, $5, $NF}' && cat canary folder/canary); }
reset() { # $1: live (the source of a backup) or target (an empty stack)
  chmod -R u+rwX "$OBJ_OUT" "$OBJ/live" "$OBJ/target" 2>/dev/null
  rm -rf "$OBJ_OUT" "$OBJ/live" "$OBJ/target" "$OBJ/planted" "$OBJ/restored.sql" "$OBJ/account" "$OBJ/tars"
  mkdir -p "$OBJ_OUT/folder"; : > "$OBJ/tars"
  echo canary > "$OBJ_OUT/canary"; echo canary > "$OBJ_OUT/folder/canary"; chmod 640 "$OBJ_OUT/canary"
  if [ "$1" = live ]; then cp -Rp "$OBJ/template" "$OBJ/live"; rm -rf "$BACKUP_DIR"; else
    mkdir -p "$OBJ/target/var/media/private" "$OBJ/target/var/media/public" "$OBJ/target/var/media/protected" "$OBJ/target/var/media/contact-attachments" "$OBJ/target/var/mail"
    : > "$OBJ/target/var/mail/.snapshot.lock"
  fi
  before=$(outside)
}
limited() { perl -e 'my $p = fork; if (!$p) { setpgrp; exec @ARGV; } $SIG{ALRM} = sub { kill "KILL", -$p; exit 142; }; alarm 60; waitpid $p, 0; exit($? >> 8)' "$@"; }   # 142: it hangs
backup() { run limited "$T_ROOT/bin/backup.sh" --db mariadb; }
restore() {
  run limited "$T_ROOT/bin/restore.sh" "$archive" --target objects --deletion-log "$OBJ/journal" --deletion-sha256 "$(shasum -a 256 "$OBJ/journal" | cut -d' ' -f1)" \
    --newsletter-ledger "${newsletter_ledger:-$OBJ/template/mail/newsletter-erasures.jsonl}" --account-ledger "${account_ledger:-$OBJ/template/mail/account-erasures.jsonl}"
}
published() { find "$BACKUP_DIR" -name '*.tar.gz' 2>/dev/null | command head -n 1; }

# case_of <backup|restore> <moment> <place> [objects that are no case here, with | between them]: one place, every other object; one line for the whole row.
case_of() {
  local row="$1, $2: $3" object gaps='' base count=0
  [ "$1" = backup ] && base=$OBJ/live || base=$OBJ/target/var
  for object in "${objects[@]}"; do
    case "|${4:-}|" in *"|$object|"*) continue ;; esac
    [ "$object" != unreadable ] || [ -e "$OBJ/template/$3" ] || [ "$1" = restore ] || continue
    if [ "$1" = backup ]; then reset live; else reset target; fi
    [ "$object" != unreadable ] || [ -e "$base/$3" ] || continue
    count=$((count + 1))
    export PLANT_AT=$2 PLANT_OBJECT=$object PLANT_PATH="$base/$3"
    [ "$2" != start ] || "$OBJ/plant" "$object" "$base/$3"
    "$1"
    [ "$2" = start ] || [ -f "$OBJ/planted" ] || gaps="$gaps [$object: the moment never came]"
    [ "$T_RC" != 142 ] || gaps="$gaps [$object: it hangs]"
    [ "$T_RC" != 0 ] || gaps="$gaps [$object: accepted]"
    grep -q "^$1: " "$T_ERR" || gaps="$gaps [$object: no message]"
    [ "$(outside)" = "$before" ] || gaps="$gaps [$object: the outside changed]"
    [ "$1" != backup ] || [ -z "$(published)" ] || gaps="$gaps [$object: an archive is published]"
    [ "$1" != backup ] || [ -z "$(find "$BACKUP_DIR" -mindepth 1 2>/dev/null)" ] || gaps="$gaps [$object: the backup folder is not clean]"
    [ "$1/$2" != restore/start ] || [ ! -e "$OBJ/restored.sql" ] || gaps="$gaps [$object: the database is written]"
  done
  unset PLANT_AT PLANT_OBJECT PLANT_PATH
  if [ "$count" = 0 ]; then fail "$row: no case"; elif [ -z "$gaps" ]; then pass "$row ($count objects)"; else fail "$row" "$gaps"; fi
}

# the archive that the cases of the restore use
make_archive() {
  reset live; backup
  assert_rc 0 'the storage without a foreign object is backed up'
  archive=$OBJ/archive.tar.gz; cp "$(published)" "$archive"
  tar -tzf "$archive" > "$OBJ/names"
}
