# shellcheck shell=bash
# shellcheck disable=SC2154
# Sourced by the recorded deployment script, in the release that served when the backup began.
restore_fail() { echo "Restore: $1" >&2; exit 1; }

restore_sql() {
  case "$db" in
    mariadb) docker exec "${stack}_mariadb" sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --user=root --batch --skip-column-names "$MARIADB_DATABASE" -e "$1"' sh "$1" ;;
    postgres) docker exec "${stack}_postgres" sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" -XAt -v ON_ERROR_STOP=1 -c "$1"' sh "$1" ;;
    sqlite) restore_reader php -r '$d=new SQLite3($argv[1],SQLITE3_OPEN_READONLY); $d->enableExceptions(true); $d->busyTimeout(30000); echo $d->querySingle($argv[2]);' "/store/$sqlite" "$1" ;;
  esac
}

restore_reader() {
  docker run --rm --network none --read-only --cap-drop ALL --entrypoint "$1" -v "${stack}_data:/store:ro" "$image" "${@:2}"
}

restore_live_counts() {
  local table number legacy query profiles=profiles
  # Before the customer split, customer held address books only. The profile lived on the account.
  case "$db" in
    sqlite) query="SELECT COUNT(*) FROM pragma_table_info('customer') WHERE name = 'user_id'" ;;
    mariadb) query="SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'customer' AND column_name = 'user_id'" ;;
    postgres)
      profiles='CAST(profiles AS TEXT)'
      query="SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'customer' AND column_name = 'user_id'" ;;
  esac
  legacy=$(restore_sql "$query") && [[ "$legacy" =~ ^[01]$ ]] || return 1
  for table in contact_request post_comment customer; do
    query="SELECT COUNT(*) FROM $table WHERE created_at >= '$since'"
    if [ "$table" = customer ] && [ "$legacy" = 1 ]; then
      query="SELECT COUNT(*) FROM app_user WHERE created_at >= '$since' AND $profiles LIKE '%\"ROLE!_CUSTOMER\"%' ESCAPE '!'"
    fi
    number=$(restore_sql "$query") && [[ "$number" =~ ^[0-9]+$ ]] || return 1
    printf '%s\n' "$number"
  done
}

restore_record_counts() {
  local since=${1#* } name=.restore-${backup_path##*/}.counts values
  local image=$repository/php:$IMAGE_TAG sqlite=''
  since=${since%Z}; since=${since/T/ }
  if [ "$db" = sqlite ]; then
    sqlite=$(env_get SQLITE_PATH var/data/basic.sqlite) || return 1
    [[ "$sqlite" =~ ^var/data/[a-zA-Z0-9_-]+[.][a-zA-Z0-9]+$ ]] || return 1
    sqlite=${sqlite##*/}
  fi
  values=$(restore_live_counts) && own_place "$base" "$name" f && own_place "$base" "$name.next" f &&
    write_note "$base/$name" "$1"$'\n'"$values"$'\nend'
}

restore_counts() {
  local path name=.restore-$RESTORE_NAME.counts record
  if there "$maintenance_note"; then
    path=$(closed_note "$maintenance_note" backup) || return 1
    if [ "${path##*/}" = "$RESTORE_NAME" ]; then
      own_place "$base" "$name" f && record=$(note_lines "$base/$name") &&
        [ "${record%%$'\n'*}" = "$RESTORE_DIGEST $RESTORE_CUTOFF" ] || return 1
      printf '%s\n' "${record#*$'\n'}"
      return
    fi
  fi
  restore_live_counts
}

restore_confirm() {
  local contacts comments customers answer
  [[ "$1" =~ ^[0-9]+$'\n'[0-9]+$'\n'[0-9]+$ ]] || restore_fail 'cannot read the saved counts'
  { read -r contacts; read -r comments; read -r customers; } <<< "$1"
  printf 'Restore %s to %s (%s). Changes since %s UTC will be lost, including edits and media.\n' "$stack" "$APP_VERSION" "$sha" "$since"
  printf 'Created since backup start: %s contact requests, %s comments, %s customers.\n' "$contacts" "$comments" "$customers"
  printf 'Type %s to continue, anything else stops.\n' "$stack"
  IFS= read -r answer && [ "$answer" = "$stack" ] && return 0
  there "$marker" || exit 2
  restore_fail 'confirmation cancelled'
}

# Before mounting anything for writing, check local volume ownership, the configured bind paths and other volumes that alias them.
restore_volumes() {
  local names volumes kind device wanted other container destination
  # The source database and files must actually be on the volumes that the cold copy will keep.
  names=$(docker volume ls -q)
  # shellcheck disable=SC2086
  volumes=$(docker volume inspect $names)
  for kind in data media mail $database_volume; do
    device=$(jq -er --arg n "${stack}_$kind" --arg s "$stack" '
      .[] | select(.Name == $n and .Driver == "local" and .Labels["com.docker.compose.project"] == $s)
      | if (.Options // {}) == {} then "-" else (.Options.device // false) end' <<< "$volumes") || restore_fail "check ownership of ${stack}_$kind"
    if [ "$phase" = prepare ]; then
      container=php; destination=/var/www/html/backend/var/$kind
      case "$kind" in
        mariadb_data) container=mariadb; destination=/var/lib/mysql ;;
        postgres_data) container=postgres; destination=/var/lib/postgresql/data ;;
      esac
      [ "$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "${stack}_$container")" = "$stack" ] &&
        docker inspect --format '{{json .Mounts}}' "${stack}_$container" | jq -e --arg d "$destination" --arg v "${stack}_$kind" '
          [.[] | select(.Destination == $d or (.Destination | startswith($d + "/"))) | .Name] == [$v]' >/dev/null ||
        restore_fail "check the source mount for $kind"
    fi
    case "$kind" in
      media) wanted=$MEDIA_VOLUME_PATH ;;
      mail) wanted=$MAIL_VOLUME_PATH ;;
      *) [ "$device" = - ] || restore_fail "unexpected backing store for $kind"; continue ;;
    esac
    [ -d "$device" ] && [ -d "$wanted" ] && [ "$device" -ef "$wanted" ] || restore_fail "wrong or missing $kind mount"
    wanted=$(realpath -e "$wanted")
    case "$base/" in "$wanted"/*) restore_fail "unsafe $kind mount" ;; esac
    [ "$wanted" != / ] || restore_fail "unsafe $kind mount"
    other=$(jq -r --arg n "${stack}_$kind" '.[] | select(.Name != $n) | .Options.device // empty' <<< "$volumes")
    while IFS= read -r device; do
      [ -n "$device" ] || continue
      case "$device" in /*) ;; *) continue ;; esac
      device=$(realpath -m "$device")
      case "$wanted/" in "$device"/*) restore_fail "$kind shares storage with another volume" ;; esac
      case "$device/" in "$wanted"/*) restore_fail "$kind contains another volume" ;; esac
    done <<< "$other"
  done
}

restore_quiet() {
  local name active
  maintenance_page || restore_fail 'check the Caddy maintenance page'
  active=$(awake "$stack")
  for name in $active; do
    case "$name" in "${stack}_caddy"|"${stack}_$db") continue ;; esac
    docker stop -t 60 "$name"
  done
}

restore_stop_database() {
  local active kind attached
  active=$(awake "$stack")
  if [ "$db" != sqlite ] && grep -Fxq "${stack}_$db" <<< "$active"; then docker stop -t 60 "${stack}_$db"; fi
  active=$(awake "$stack")
  [ "$active" = "${stack}_caddy" ] || restore_fail 'another writer may still be running'
  for kind in data media mail $database_volume; do
    attached=$(docker ps -q --filter "volume=${stack}_$kind")
    [ -z "$attached" ] || restore_fail "a container still uses the $kind volume"
  done
}

restore_challenge() {
  local ticket
  ticket=$(mktemp "$save/$stack.XXXXXXXXXXXX") || return 1
  printf '%s\n' "${ticket##*/}"
}

# Only the independent erasure record can distinguish a valid prefix from the complete list.
# Bind its answer to this stop of the writers. Never show the answer calculated from the live files.
restore_verify_cutoff() {
  local expected
  local -a journals=(newsletter account)
  if [ -f "$save/newsletter-withdrawals.jsonl" ]; then journals+=(newsletter-withdrawals.jsonl); fi
  expected=$(cd "$save" && { cat challenge && sha256sum "${journals[@]}"; } | sha256sum | cut -d' ' -f1) ||
    restore_fail 'cannot checksum the erasure journals'
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] && [ "$(note_line "$save/proof")" = "$expected" ] ||
    restore_fail 'recover all complete journals from the independent record and verify the cutoff again'
}

restore_journals() {
  local valid known journal challenge answer
  # The checksum and export leave the locked helper together. Only the checksum is a line of text.
  dc run --rm --no-deps -T --entrypoint sh php -ec '
    php -- var/mail --export-deletions /tmp/deletions
    cat /tmp/deletions' < "$tools/backend/bin/mail-lock.php" > "$save/export"
  head -n 1 "$save/export" > "$save/seal"
  tail -n +2 "$save/export" > "$save/deletions"
  [ "$(note_line "$save/seal")" = "$(file_sum "$save/deletions")" ] || restore_fail 'contact export checksum differs'
  valid=$(dc run --rm --no-deps -T php php bin/console app:contact:validate-deletions - < "$save/deletions")
  known=$(restore_sql 'SELECT COUNT(*) FROM contact_deletion')
  [[ "$known" =~ ^[0-9]+$ ]] && [[ "$valid" =~ ^Validated[[:space:]]([0-9]+)[[:space:]] ]] && [ "${BASH_REMATCH[1]}" -ge "$known" ] ||
    restore_fail 'reconcile the contact deletion journal on the original database'
  for journal in newsletter account; do
    dc run --rm --no-deps -T --entrypoint sh php -ec '
      cd var/mail
      names=$(find . -maxdepth 1 -name "$1" -print)
      [ -z "$names" ] || { [ ! -L "$1" ] && [ -f "$1" ] && cat "$1"; }' sh "$journal-erasures.jsonl" > "$save/$journal"
    valid=$(dc run --rm --no-deps -T php php bin/erasure-list-check.php "$journal-erasures" < "$save/$journal")
    [ "$valid" = whole ] || restore_fail "repair the $journal erasure journal before restoring"
  done
  # Preserve absence separately from an independently verified empty ledger.
  dc run --rm --no-deps -T --entrypoint sh php -ec '
    cd var/mail
    file=newsletter-withdrawals.jsonl
    names=$(find . -maxdepth 1 -name "$file" -print)
    if [ -n "$names" ]; then
      [ ! -L "$file" ] && [ -f "$file" ] || exit 1
      echo present
      cat "$file"
    else
      echo absent
    fi' > "$save/withdrawal-export" || restore_fail 'cannot export newsletter withdrawals from mail storage'
  case "$(head -n 1 "$save/withdrawal-export")" in
    present)
      tail -n +2 "$save/withdrawal-export" > "$save/newsletter-withdrawals.jsonl" || restore_fail 'cannot save newsletter withdrawals'
      # Run the recovery release's parser even when the former image predates the journal.
      valid=$(docker run --rm -i --network none --read-only --entrypoint php \
        -v "$tools/backend/bin:/verify/bin:ro" -v "$tools/backend/src:/verify/src:ro" \
        "$image" /verify/bin/erasure-list-check.php newsletter-withdrawals < "$save/newsletter-withdrawals.jsonl") || restore_fail 'cannot validate newsletter withdrawals'
      [ "$valid" = whole ] || restore_fail 'repair the newsletter withdrawal journal before restoring'
      echo 'Include newsletter-withdrawals.jsonl in the independent checksum.'
      ;;
    absent) rm -f "$save/newsletter-withdrawals.jsonl" || restore_fail 'cannot clear the previous withdrawal journal' ;;
    *) restore_fail 'cannot inspect newsletter withdrawals' ;;
  esac
  rm -f "$save/withdrawal-export" || restore_fail 'cannot remove the temporary withdrawal export'
  challenge=$(restore_challenge) || restore_fail 'cannot create the recovery challenge'
  printf '%s\n' "$challenge" > "$save/challenge"
  echo "Writers stopped. Recovery challenge: $challenge"
  echo 'Enter the checksum from the independent newsletter and account records through this stop (docs/operations.md).'
  IFS= read -r -s answer && [[ "$answer" =~ ^[0-9a-f]{64}$ ]] || restore_fail 'obtain fresh independent erasure evidence first'
  printf '\n'
  printf '%s\n' "$answer" > "$save/proof"
  restore_verify_cutoff
}

# A cold copy works even when a migration stopped between two statements. Never remove the data volume containing the backups.
restore_storage() {
  local access=$1
  shift
  docker run --rm --network none --read-only --user 0 --entrypoint sh \
    -v "${stack}_media:/media:$access" -v "${stack}_mail:/mail:$access" -v "${stack}_${database_volume:-data}:/database:$access" \
    "$image" -ec "$@"
}

restore_save() {
  local final_counts
  restore_quiet
  final_counts=$(restore_counts) || restore_fail 'check the loss counts and maintenance record'
  if [ "$counts" != "$final_counts" ]; then counts=$final_counts; restore_confirm "$counts"; fi
  printf '%s\n' "$counts" > "$save/counts"
  restore_journals
  restore_stop_database
  restore_storage ro 'cd / && tar cf - media mail database' | tee "$save/present.tar" | sha256sum > "$save/stream"
  [ "$(file_sum "$save/present.tar")" = "$(cut -d' ' -f1 "$save/stream")" ] || restore_fail 'the cold copy differs from its source stream'
  tar -tf "$save/present.tar" > /dev/null
  printf '%s\n' "$MEDIA_VOLUME_PATH" "$MAIL_VOLUME_PATH" "$db" "$sqlite" > "$save/storage"
  (cd "$save" && sha256sum present.tar counts archive seal deletions newsletter account challenge proof storage > checksums)
  if [ -f "$save/newsletter-withdrawals.jsonl" ]; then
    (cd "$save" && sha256sum newsletter-withdrawals.jsonl >> checksums) || restore_fail 'cannot checksum newsletter withdrawals'
  fi
  on_disk "$save"
  write_note "$save/phase" saved
  echo "The state from before the restore is in $save"
}

restore_import() {
  restore_quiet
  restore_stop_database
  (cd "$save" && sha256sum -c checksums) || restore_fail 'cannot verify the saved recovery files'
  restore_verify_cutoff
  [ "$(file_sum "$save/archive")" = "$RESTORE_DIGEST" ] || restore_fail 'the archive changed during recovery'
  printf '%s\n' "$MEDIA_VOLUME_PATH" "$MAIL_VOLUME_PATH" "$db" "$sqlite" | cmp -s - "$save/storage" || restore_fail 'restore the original storage settings'
  restore_volumes
  local -a proof_args=()
  local digest
  if [ -f "$save/newsletter-withdrawals.jsonl" ]; then
    digest=$(cat "$save/newsletter" "$save/newsletter-withdrawals.jsonl" | sha256sum | cut -d' ' -f1) || restore_fail 'cannot hash newsletter evidence'
    proof_args=(--newsletter-sha256 "$digest")
  fi
  restore_storage rw '
    empty() { rm -rf -- "$1"/* "$1"/.[!.]* "$1"/..?*; }
    empty /mail
    empty /media
    if [ -n "$1" ]; then
      rm -f "/database/$1" "/database/$1-wal" "/database/$1-shm" "/database/$1-journal"
    else
      empty /database
    fi
    sync' sh "$sqlite"
  if [ "$db" != sqlite ]; then dc up -d --no-build --no-deps --force-recreate --wait "$db"; fi
  dc up -d --no-build --no-deps --force-recreate --wait php
  DEPLOY_ADMIN_ACTION=restore DOCKER_ENV_FILE="$ENV_FILE" RESTORE_WORK_DIR="$save/work" "$tools/bin/restore.sh" "$save/archive" --target "$stack" --db "$db" \
    --deletion-log "$save/deletions" --deletion-sha256 "$(note_line "$save/seal")" \
    --newsletter-ledger "$save/newsletter" --account-ledger "$save/account" ${proof_args[@]+"${proof_args[@]}"} || restore_fail 'the importer failed. Keep writers stopped and retry the saved restore'
  # From now on a retry can only start the verified release. It must never erase writes accepted after reopening.
  write_note "$save/phase" ready
}

restore_stack() {
  local tools=$1 image=$repository/php:$IMAGE_TAG sqlite='' database_volume='' phase=prepare
  local counts save since service archive_file marker=$RESTORE_STATE/restoring
  umask 077
  command -v jq >/dev/null || restore_fail 'install jq on the host'
  [[ "$RESTORE_CUTOFF" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] &&
    [[ "$RESTORE_DIGEST" =~ ^[a-f0-9]{64}$ ]] && [[ "$RESTORE_NAME" = *-"$db".tar.gz ]] || restore_fail 'check the engine and backup record'
  since=${RESTORE_CUTOFF%Z}; since=${since/T/ }
  case "$db" in
    sqlite)
      sqlite=$(env_get SQLITE_PATH var/data/basic.sqlite)
      [[ "$sqlite" =~ ^var/data/[a-zA-Z0-9_-]+[.][a-zA-Z0-9]+$ ]] || restore_fail 'check the SQLite file under var/data'
      sqlite=${sqlite##*/} ;;
    mariadb|postgres) database_volume=${db}_data ;;
    *) restore_fail 'unknown database engine' ;;
  esac
  stack_work_lock "$base" 15 Restore || restore_fail 'wait for the backup lock'
  for service in php nginx node; do
    docker image inspect "$repository/$service:$IMAGE_TAG" >/dev/null || restore_fail "recover the retained $service image first"
  done
  # A retry may have no database. Keep the entrypoint's environment setup but skip
  # its database wait for these read-only inventory calls (second argument bin/console).
  . "$tools/bin/lib/restore-commands.sh" || restore_fail 'cannot load the restore command checks'
  restore_commands "$db" dc run --rm --no-deps -T php sh -c 'exec "$@"' sh >/dev/null || restore_fail 'check the former PHP image and module switch'
  if there "$marker"; then
    save=$(note_line "$marker")
    [[ "$save" = "$RESTORE_NAME".?????? ]] || restore_fail 'check the interrupted restore record'
    save=$RESTORE_STATE/$save
    phase=$(note_line "$save/phase")
    case "$phase" in prepare|saved|ready) ;; *) restore_fail 'check the saved restore phase' ;; esac
  fi
  restore_volumes
  if ! there "$marker"; then
    archive_file=$RESTORE_PREFLIGHT
    restore_reader sh -ec 'cd -P /store/backups && [ "$(pwd -P)" = /store/backups ] && [ -f "$1" ] && [ ! -L "$1" ] && cat "$1"' sh "$RESTORE_NAME" > "$archive_file"
  else
    archive_file=$save/archive
  fi
  [ "$(file_sum "$archive_file")" = "$RESTORE_DIGEST" ] || restore_fail 'recover the original archive. The checksum differs'
  if [ "$phase" = prepare ]; then
    if there "$marker" && [ "$db" != sqlite ]; then
      dc up -d --no-build --no-deps --no-recreate --wait "$db"
    fi
    counts=$(restore_counts) || restore_fail 'check the loss counts beside the backup receipt or the live database'
  else
    counts=$(cat "$save/counts")
  fi
  echo "Restore phase: $phase."
  [ "$phase" != ready ] || echo 'The import is complete. These counts describe the original loss. Only startup and health checks will run again.'
  restore_confirm "$counts"
  # As in stack_repair, never let root write through leftover links in tmp.
  rm -rf "${base:?}/tmp"
  (umask 022; mkdir "$base/tmp")
  if ! there "$marker"; then
    save=$(mktemp -d "$RESTORE_STATE/$RESTORE_NAME.XXXXXX")
    mv "$archive_file" "$save/archive"
    write_note "$save/phase" prepare
    write_note "$marker" "${save##*/}"
  fi
  echo "Recovery directory: $save"
  [ -z "$RESTORE_LEFT" ] || write_note "$RESTORE_STATE/left" "$RESTORE_LEFT"$'\nend'
  caddy_config "$release"
  if [ "$phase" = prepare ]; then restore_save; phase=saved; fi
  if [ "$phase" = saved ]; then restore_import; fi
  # A previous startup may have been interrupted after health passed.
  if [ "$phase" = ready ]; then dc stop -t 60 worker media-worker; fi
  start_behind_caddy --no-deps
  start_caddy
  health || { maintenance_page || echo 'Check Caddy immediately. The maintenance page may be down.' >&2; restore_fail 'check the restored release and Caddy'; }
  if ! dc up -d --no-build --no-deps --wait --wait-timeout 180 worker media-worker ||
    ! switch_current "$release" || ! drop_note "$maintenance_note" || ! drop_note "$confirmation_note"; then
    dc stop -t 60 worker media-worker || echo 'Check both workers immediately. They may still be running.' >&2
    maintenance_page || echo 'Check Caddy immediately. The maintenance page may be down.' >&2
    restore_fail 'check the restored workers, current link, maintenance note and confirmation note'
  fi
}
