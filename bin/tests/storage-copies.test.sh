#!/bin/bash
# bin/backup.sh and bin/restore.sh read once and work on a copy of their own (#2284): two names of one file, and the three erasure journals, which
# the host may go on writing while a restore runs.
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/fixtures/storage-objects.sh"

# --- two names of one file: the application has them for a moment while it publishes, and a backup made then has to be a good one ---
twins='media/private/asset/original media/private/asset/original.new
media/public/asset/v2/160.webp media/public/asset/v2/320.webp
media/protected/asset/document media/protected/other/document
media/contact-attachments/a1 media/contact-attachments/a2
mail/2026/11/a.eml mail/2026/11/b.eml
mail/2026/11/a.eml mail/copy.eml'
reset live
while read -r first second; do mkdir -p "$(dirname "$OBJ/live/$second")"; ln "$OBJ/live/$first" "$OBJ/live/$second"; done <<< "$twins"
inodes() { (cd "$OBJ/live" && find . -type f -exec ls -i {} + | awk '{print $1, $NF}' | sort); }
seen=$(inodes)
backup
assert_rc 0 'a storage with a second name for a file is backed up'
assert_eq "$seen" "$(inodes)" 'and stays as it is'
assert_eq '' "$(cat "$T_ERR")" 'without a word on the error output'
archive=$OBJ/twins.tar.gz; cp "$(published)" "$archive"
assert_eq '-d' "$(tar -tvzf "$archive" | cut -c1 | LC_ALL=C sort -u | tr -d '\n')" 'the archive holds files and folders and no link'
reset target; restore
assert_rc 0 'the archive is restored'
gaps=''
while read -r first second; do
  for name in "$first" "$second"; do cmp -s "$OBJ/template/$first" "$OBJ/target/var/$name" || gaps="$gaps [$name]"; done
done <<< "$twins"
assert_eq '' "$gaps" 'with every name and its content'

# --- something foreign that lies in the storage only while it is copied: the source is clean again before the last look at it ---
mv "$OBJ/stubs/tar" "$OBJ/stubs/tar.first"
cat > "$OBJ/stubs/tar" <<'SH'
#!/bin/bash
case "$1 $2" in '-cf -') [ -z "${COPY_PLACE:-}" ] || [ ! -e "$(dirname "$COPY_PLACE")" ] || "$OBJ/plant" "$COPY_OBJECT" "$COPY_PLACE" ;; esac
"$OBJ/stubs/tar.first" "$@"; rc=$?
case "$1 $2" in '-cf -') [ -z "${COPY_PLACE:-}" ] || { [ -L "$COPY_PLACE" ] || [ -p "$COPY_PLACE" ]; } && rm -f "$COPY_PLACE" && echo x >> "$OBJ/copied" ;; esac
exit "$rc"
SH
chmod +x "$OBJ/stubs/tar"
gaps=''
for place in media/private/asset/new media/private/new media/public/asset/v2/new.webp media/protected/new media/contact-attachments/new mail/new mail/2026/11/new.eml; do
  for object in 'link to a file' 'link to a folder' 'dangling link' FIFO; do
    reset live; rm -f "$OBJ/copied"
    COPY_PLACE=$OBJ/live/$place COPY_OBJECT=$object backup
    [ -s "$OBJ/copied" ] || gaps="$gaps [$place, $object: it was not there during the copy]"
    [ "$T_RC" != 0 ] && [ -z "$(published)" ] || gaps="$gaps [$place, $object: an archive is published]"
    grep -q "^backup: the storage holds a link, a special file.*: $place" "$T_ERR" || gaps="$gaps [$place, $object: not named]"
  done
done
assert_eq '' "$gaps" 'a link or a special file that only the copy has caught stops the backup and is named, at every level'
mv "$OBJ/stubs/tar.first" "$OBJ/stubs/tar"

# --- the storage is not the same any more when the archive is finished as it was before the copy ---
mv "$OBJ/stubs/tar" "$OBJ/stubs/tar.first"
cat > "$OBJ/stubs/tar" <<'SH'
#!/bin/bash
[ "$1" != -czf ] || "$OBJ/at" archive
exec "$OBJ/stubs/tar.first" "$@"
SH
chmod +x "$OBJ/stubs/tar"
later() { # $1: moment; $2: folder that is not there at the start, or -; $3: what happens; $4: refused with these words, or empty: an archive is published
  reset live; cp -p "$OBJ/template/media/public/asset/v2/160.webp" "$OBJ/old"; touch -t 202001010000 "$OBJ/old"
  find "$OBJ/live" -type f -exec touch -t 202101010000 {} +
  [ "$2" = - ] || rm -rf "${OBJ:?}/live/${2:?}"
  export PLANT_AT=$1 PLANT_DO="cd '$OBJ/live' && $3"
  backup
  [ -f "$OBJ/planted" ] || gaps="$gaps [$2, $3: the moment never came]"
  if [ -n "$4" ]; then
    [ "$T_RC" != 0 ] && [ -z "$(find "$BACKUP_DIR" -mindepth 1)" ] || gaps="$gaps [$2, $3: accepted]"
    grep -q "^backup: $4" "$T_ERR" || gaps="$gaps [$2, $3: $(cat "$T_ERR")]"
  else [ "$T_RC" = 0 ] && [ -n "$(published)" ] || gaps="$gaps [$2, $3: refused: $(cat "$T_ERR")]"; fi
}
changed='a file of the storage changed during the backup[^:]*:'
gaps=''
for folder in media/private media/public media/protected media/contact-attachments; do
  later archive "$folder" "mkdir -p $folder/new && echo late > $folder/new/file" "$changed $folder"
  later archive "$folder" "mkdir $folder" "$changed $folder"
  later archive "$folder" "ln -s '$OBJ_OUT/folder' $folder" 'the media storage holds a link'
  later archive - "rm -rf $folder" "$changed $folder"
done
assert_eq '' "$gaps" 'a folder of the media that appears, with or without a file, or that disappears ends the backup and is named'
# Each row for a file of the media and one of the mail, while the database is written and while the archive is. No row changes the time that a program can set.
gaps='' cases=0
while IFS='|' read -r what words; do
  for file in media/private/asset/original media/public/asset/v2/160.webp media/contact-attachments/a1 mail/2026/11/a.eml mail/newsletter-erasures.jsonl; do
    for moment in dump archive; do
      cases=$((cases + 1)); folder=${file%/*}
      later "$moment" - "f=$file d=$folder; $what" "$changed ${words//@/$file}"
    done
  done
done <<'ROWS'
rm $f|@
cp -p "$OBJ/old" $f.moved|@.moved
mv $f $f.other|@, @.other
printf x >> $f; touch -t 202101010000 $f|@
tr a-z n-za-m < $f > $f.new; cat $f.new > $f; rm $f.new; touch -t 202101010000 $f|@
tr a-z n-za-m < $f > $f.new; touch -t 202101010000 $f.new; mv $f.new $f|@
cp -p $f $f.new; mv $f.new $f|@
chmod 640 $f|@
ln $f $f.second; rm $f.second|@
mkdir $d/later|
chmod 750 $d|
ROWS
[ -z "$gaps" ] && [ "$cases" = 110 ] && pass "$cases times something changes and nothing gives it away but the last look: the backup ends and names it" || fail "$cases times something changes" "$gaps"
gaps=''
for harmless in 'cat media/private/asset/original mail/2026/11/a.eml > /dev/null; ls media/private mail/2026 > /dev/null' 'touch media/private/asset/lock media/private/tombstones/lock mail/.snapshot.lock mail/.deletions.lock' \
  'rm -r media/private/work/asset; mkdir -p media/private/work/other; echo x > media/private/work/other/1.webp' 'echo x > media/sf.media-write.lock'; do later archive - "$harmless" ''; done
assert_eq '' "$gaps" 'reading, the lock files and the work of the converters change nothing that counts'
unset PLANT_AT PLANT_DO; mv "$OBJ/stubs/tar.first" "$OBJ/stubs/tar"

# --- what the copy lacks is not published: a folder that has the name of a lock file ---
reset live; mkdir "$OBJ/live/media/protected/asset/lock"; echo x > "$OBJ/live/media/protected/asset/lock/file"; mkdir "$OBJ/live/media/own-folder"; backup
assert_rc 1 'a file that the copy leaves out ends the backup'
assert_contains "$T_ERR" 'or it has the name of a lock file or lies in a folder with one (rename it): media/protected/asset/lock/file; no archive is written' 'and is named'
assert_contains "$T_OUT" 'Notice: not in this backup, because the application has no such folder: ./own-folder' 'a folder that no backup holds is named'
# The application has its lock files in three places. A file with such a name anywhere else is content: the backup never leaves it out without a word.
gaps=''
for place in media/public/lock media/public/asset/v2/lock media/protected/asset/.snapshot.lock media/contact-attachments/lock media/private/lock media/private/asset/deeper/lock \
  media/private/asset/.deletions.lock mail/lock mail/2026/lock mail/2026/11/.snapshot.lock mail/2026/.deletions.lock; do
  reset live; mkdir -p "$(dirname "$OBJ/live/$place")"; echo content > "$OBJ/live/$place"; backup
  [ "$T_RC" != 0 ] && [ -z "$(published)" ] && grep -qF "(rename it): $place; no archive is written" "$T_ERR" || gaps="$gaps [$place: $T_RC $(tail -n 1 "$T_ERR")]"
done
assert_eq '' "$gaps" 'a file with the name of a lock file, in eleven places where the application has none: each is refused and named'
for storage in media mail; do
  reset live; rm -rf "${OBJ:?}/live/$storage"; backup
  assert_rc 1 "a path without the $storage storage, while the application runs with one, is a wrong path"
  assert_contains "$T_ERR" "backup: there is no $storage storage at $OBJ/live/$storage, but objects_php uses one" 'and is named'
  [ ! -e "$OBJ/live/$storage" ] && [ -z "$(published)" ] && pass 'nothing is created and nothing published' || fail 'an empty storage is taken for the real one'
done
. "$T_ROOT/bin/lib/fs-probe.sh"
run storage_present "$OBJ/template" media/private
assert_rc 1 'a name below the root cannot be judged from its entries, and is no "not there"'

# --- a journal of this host changes during the import ---
make_archive
host=$OBJ/host; mkdir "$host"
export PLANT_LINE='{"op":"2","state":"committed"}'
message() { grep -q "$1" "$T_ERR" || gaps="$gaps [$2: no message]"; }
for journal in 'deletion ledger' 'newsletter erasure ledger' 'account erasure ledger'; do
  gaps=''
  for change in 'printf "%s\n" "$PLANT_LINE" >> "$PLANT_PATH"' ': > "$PLANT_PATH"' 'mv "$PLANT_PATH" "$PLANT_PATH.old"; { cat "$PLANT_PATH.old"; printf "%s\n" "$PLANT_LINE"; } > "$PLANT_PATH"' \
    'mv "$PLANT_PATH" "$PLANT_PATH.old"' 'mv "$PLANT_PATH" "$PLANT_PATH.old"; ln -s "$PLANT_PATH.old" "$PLANT_PATH"'; do
    reset target
    rm -rf "${host:?}"; mkdir "$host"
    cp "$OBJ/template/mail/"*erasures.jsonl "$host/"
    printf '{"op":"1","state":"committed"}\n' > "$OBJ/journal"
    newsletter_ledger=$host/newsletter-erasures.jsonl account_ledger=$host/account-erasures.jsonl
    case "$journal" in deletion*) PLANT_PATH=$OBJ/journal ;; newsletter*) PLANT_PATH=$newsletter_ledger ;; *) PLANT_PATH=$account_ledger ;; esac
    export PLANT_AT=import PLANT_DO=$change PLANT_PATH
    restore
    [ ! -L "$OBJ/journal" ] || rm -f "$OBJ/journal"
    [ -f "$OBJ/planted" ] || gaps="$gaps [$change: the moment never came]"
    [ "$T_RC" != 0 ] || gaps="$gaps [$change: accepted]"
    message "^restore: the $journal on this host changed during the restore or cannot be read again" "$change"
    ! grep -q '^restore: OK' "$T_OUT" || gaps="$gaps [$change: the target is called ready]"
  done
  assert_eq '' "$gaps" "the $journal of this host is written to, cut, replaced, removed or exchanged for a link during the import: the restore ends and says so"
done
printf '{"op":"1","state":"committed"}\n' > "$OBJ/journal"

# --- a journal of the target gets an entry that the given one does not have: it would be lost ---
gaps='' newsletter_ledger='' account_ledger=''
for row in 'import .restore-deletions' 'replay newsletter-erasures.jsonl' 'newsletter account-erasures.jsonl'; do
  reset target
  export PLANT_AT=${row%% *} PLANT_NAME=${row#* } PLANT_DO='for f in "$OBJ/target/var/mail/$PLANT_NAME"*; do printf "%s\n" "$PLANT_LINE" >> "$f"; done'
  restore
  [ -f "$OBJ/planted" ] && [ "$T_RC" != 0 ] && ! grep -q '^restore: OK' "$T_OUT" || gaps="$gaps [$row: accepted]"
  message '^restore: cannot ' "$row"
done
unset PLANT_AT PLANT_DO PLANT_NAME PLANT_PATH
assert_eq '' "$gaps" 'an entry that only the target has is never replaced without a word'

# --- only the journals of the archive, or none ---
newsletter_ledger=archive-only account_ledger=archive-only
reset target; restore
assert_rc 0 'archive-only replays the journals of the archive'
reset live; rm "$OBJ/live/mail/newsletter-erasures.jsonl" "$OBJ/live/mail/account-erasures.jsonl"; backup; cp "$(published)" "$archive"
reset target; restore
assert_rc 0 'an archive without these journals is restored as well'
finish
