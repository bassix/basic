#!/bin/bash
# bin/restore.sh against every object that does not belong into the storage (#2284), at every level and after each wait.
# The frame, the stand-ins and case_of are in fixtures/storage-objects.sh.
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/fixtures/storage-objects.sh"

make_archive
reset target; restore
assert_rc 0 'the archive is restored into an empty stack'
run cmp "$OBJ/template/mail/2026/11/a.eml" "$OBJ/target/var/mail/2026/11/a.eml"
assert_rc 0 'with its content'


for place in media media/private media/private/new media/public media/protected media/contact-attachments media/contact-attachments/new mail mail/new mail/.snapshot.lock; do
  skip=''; [ "$place" != mail/.snapshot.lock ] || skip=unreadable   # only the lock script opens it, and that is a stand-in here
  case_of restore start "$place" "$skip"
  case_of restore import "$place" "$skip"
done
for place in media/private/asset/original mail mail/2026 mail/new mail/deletions.jsonl; do case_of restore tar "$place"; done
for place in mail mail/deletions.jsonl; do case_of restore tarx "$place"; done
for place in mail mail/newsletter-erasures.jsonl mail/account-erasures.jsonl; do case_of restore replay "$place"; done
for place in mail mail/account-erasures.jsonl; do case_of restore newsletter "$place"; done
finish
