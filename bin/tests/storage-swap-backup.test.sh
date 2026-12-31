#!/bin/bash
# bin/backup.sh never follows an entry of the storage, whenever it is exchanged (#2284): the rule in the source, and the behaviour at every step.
set -u
. "$(dirname "$0")/lib.sh"
plain=$PATH
. "$(dirname "$0")/fixtures/storage-swap.sh"

# --- the source: nothing in the way of a backup or a restore can follow a link ------------------------------------------------------
follows() { # $1 file: lines that do
  sed -e 's/^[[:space:]]*#.*//' -e 's/[[:space:]]#[[:space:]].*//' "$1" | grep -nE \
    '(^|[^[:alnum:]_-])(cd[[:space:]]+([^-]|-[^P])|find[[:space:]][^|;]*-(L|H|follow)([^[:alnum:]]|$)|tar[[:space:]][^|;]*(-[A-Za-z]*h[A-Za-z]*([[:space:]]|$)|--dereference|--hard-dereference)|cp[[:space:]])'
}
for line in 'cd "$1"' '(cd "$media" && find .)' 'find -L "$f" -print' 'find . -follow' 'tar -czhf "$part" x' 'tar -c -h x' 'tar --dereference -cf - x' 'cp -L a b' 'cp -Rp a b'; do
  printf '%s\n' "$line" > "$T_DIR/line"; [ -n "$(follows "$T_DIR/line")" ] && pass "control: '$line' is recognised" || fail "control: '$line' is not recognised"
done
for line in 'cd -P -- "$1"' 'find . -path ./work -prune -o -print' 'tar -czf "$part" -C "$work/stage" db' 'tar --no-xattrs --exclude=.snapshot.lock -cf - .'; do
  printf '%s\n' "$line" > "$T_DIR/line"; assert_eq '' "$(follows "$T_DIR/line")" "control: '$line' is allowed"
done
for script in bin/backup.sh bin/restore.sh bin/lib/fs-probe.sh bin/lib/media-lock.sh bin/lib/mail-lock.sh; do
  assert_eq '' "$(follows "$T_ROOT/$script")" "$script follows nothing: no cd without -P, no find -L, no tar -h, no cp"
done

# --- the behaviour -----------------------------------------------------------------------------------------------------------------------
swap_table backup 'media@media lock' media/private media/private/asset media/private/asset/original media/public/asset/v2 'mail@mail lock' mail/2026 mail/2026/11/a.eml
finish
