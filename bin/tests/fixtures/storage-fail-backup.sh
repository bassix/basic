# shellcheck shell=bash
# The stand and the judge of the tables in which every call that bin/backup.sh makes fails once (#2284), for storage-fail-backup, -container and
# -sqlite (#2793); the frame is in storage-fail.sh. Sourced after lib.sh.
. "$T_ROOT/bin/tests/fixtures/storage-fail.sh"
: "${OBJ:?}" "${BACKUP_DIR:?}"

# Seven older archives, the rest of a killed backup and two workers: so a run also removes, pauses and starts.
make_archive; cp "$archive" "$OBJ/older"
live() {
  local day
  reset live; mkdir -m 700 "$BACKUP_DIR" "$BACKUP_DIR/.work.objects.killed"
  for day in 1 2 3 4 5 6 7; do cp "$OBJ/older" "$BACKUP_DIR/objects-backup-2026010${day}T000000Z-mariadb.tar.gz"; done
  # What the last backup has named: all of them, so whatever a failure lets go is really removed. Without the list nothing goes.
  [ "$named" = nothing ] || { for day in 1 2 3 4 5 6 7; do echo "objects-backup-2026010${day}T000000Z-mariadb.tar.gz"; done; echo end; } > "$BACKUP_DIR/.retention.objects"
}
published() { find "$BACKUP_DIR" -name '*.tar.gz' ! -name 'objects-backup-2026010*'; }
export OBJ_WORKERS='objects_worker objects_media-worker'
# Before the scripts have found their own files the shell itself says what is missing. Pipes hold no data, and the old ones go with the next backup.
harmless='^(dirname [^ ]*/bin/|head -n 3$|find [^ ]* -mindepth 1 -maxdepth 1 -name .lock)'
# Workers that cannot be stopped run on, and the locks keep them from the files; a lock that is taken at the second call is one that somebody else held.
harmless="$harmless|^(docker stop -t 60 objects_worker|flock -n 5\$)"
named=all
# Whatever fails, five good archives stay. One that nobody could judge is named, and the new one is good all the same. When the workers stand still, this
# is said and is an error.
complete() {
  [ "$(find "$BACKUP_DIR" -name 'objects-backup-2026010*.tar.gz' | wc -l)" -ge "$least" ] || printf 'a good archive is removed; '
  if grep -q '^Warning: the workers did not start again' "$T_ERR"; then [ "$T_RC" != 0 ] || printf 'the backup ends well'
  elif [ "$T_RC" = 0 ] && grep -q 'removes nothing, because .* has to stay' "$T_OUT"; then
    [ "$(find "$BACKUP_DIR" -name 'objects-backup-2026010*.tar.gz' | wc -l)" -eq 7 ] || printf 'the site is closed, and an archive is removed'
  # The list of the last backup could not be read, or the new one not written: the backup is good, and nothing goes.
  elif [ "$T_RC" = 0 ] && { grep -q 'so older archives stay' "$T_ERR" || { [ "$named" = all ] && grep -q '^backup: goes with the next backup: objects-backup-20260101' "$T_OUT"; }; }; then
    [ "$(find "$BACKUP_DIR" -name 'objects-backup-2026010*.tar.gz' | wc -l)" -eq 7 ] || printf 'nothing was named, and an archive is removed'
  # The look for folders of earlier versions beside the database only names them. The backup is good without it, and the person hears of it.
  elif [ "$T_RC" = 0 ] && grep -q '^backup: Notice: cannot look for old copies of the database' "$T_ERR"; then [ -n "$(published)" ] || printf 'no archive is published'
  elif [ "$FAIL_CONTROL" = 1 ] || [ "$T_RC" != 0 ] || ! grep -q ' stays and does not count: ' "$T_ERR"; then no_archive; fi
}
