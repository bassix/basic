#!/bin/bash
# bin/backup.sh against every object that does not belong into the storage (#2284), at every level and after each wait.
# The frame, the stand-ins and case_of are in fixtures/storage-objects.sh.
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/fixtures/storage-objects.sh"

# --- the control: without a foreign object both work, and a storage behind a link is the layout of a release ---------------------
make_archive
assert_eq 1 "$(grep -Fxc 'db/recovery.json' "$OBJ/names")" 'the archive carries exactly one recovery record'
assert_eq 11 "$(grep -Fxv 'db/recovery.json' "$OBJ/names" | grep -c '[^/]$' | awk '{print $1 - 2}')" 'with every file of the storage except the work folder and the locks'
reset live; mkdir "$OBJ/live/shared"; mv "$OBJ/live/media" "$OBJ/live/mail" "$OBJ/live/shared/"; ln -s shared/media "$OBJ/live/media"; ln -s shared/mail "$OBJ/live/mail"; backup
assert_rc 0 'a storage folder that is itself a link is the release layout and is backed up'
tar -tzf "$(published)" | cmp -s - "$OBJ/names" && pass 'with the same content' || fail 'the archive behind the link has another content'
for object in 'link to a file' 'link to a folder' 'dangling link' FIFO; do
  reset live; "$OBJ/plant" "$object" "$OBJ/live/media/private/work/asset/input"; backup
  assert_rc 0 "work in progress is never read, so a $object there does not stop the backup"
  tar -tzf "$(published)" | cmp -s - "$OBJ/names" && [ "$(outside)" = "$before" ] && pass 'and nothing of it is in the archive' || fail 'the work folder changed the archive'
done

# --- the table ---------------------------------------------------------------------------------------------------------------------
places=(media/private media/private/work media/private/new media/private/asset media/private/asset/original media/private/asset/lock media/private/tombstones media/private/tombstones/erased.json
  media/public media/public/asset media/public/asset/v2 media/public/asset/v2/160.webp media/protected media/protected/asset media/protected/asset/document
  media/contact-attachments media/contact-attachments/a1 media/public/work mail/work mail/new mail/2026 mail/2026/11 mail/2026/11/a.eml mail/2026/11/a.eml.json
  mail/deletions.jsonl mail/newsletter-erasures.jsonl mail/account-erasures.jsonl mail/.snapshot.lock)
# A backup copies the regular files and folders it finds, so a folder in the place of a file is content of the storage; only its fixed folders have a kind.
for place in "${places[@]}"; do
  case "$place" in
    media/private/work) case_of backup start "$place" unreadable ;;   # nobody reads it
    media/private|media/public|media/protected|media/contact-attachments) case_of backup start "$place" ;;
    *lock) case_of backup start "$place" 'other kind|unreadable' ;;   # left out of every archive
    *) case_of backup start "$place" 'other kind' ;;
  esac
done
case_of backup start media 'link to a folder'   # the release layout, above
case_of backup start mail 'link to a folder'
for place in media media/private media/private/asset media/private/asset/original media/public/asset/v2/160.webp media/protected/asset media/contact-attachments/a1 mail mail/2026/11 mail/2026/11/a.eml; do
  case "$place" in media|mail|media/private) skip='' ;; *) skip='other kind' ;; esac
  case_of backup lock "$place" "$skip"
  case_of backup dump "$place" "$skip"
done
finish
