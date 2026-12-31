#!/bin/bash
# Every call that bin/backup-copy.sh makes fails once (#2626): the frame is in fixtures/fail-once.sh. Whatever fails, a copy that has its name is whole and
# opens, an older good one is untouched, a damaged one is never called good, and no opened archive or private key stays without a word.
set -u
. "$(dirname "$0")/lib.sh"
needs_php sodium zlib
plain=$PATH
. "$T_ROOT/bin/tests/fixtures/backup-copy.sh"
. "$T_ROOT/bin/tests/fixtures/fail-once.sh"
: "${tree:?}" "${script:?}" "${target:?}" "${backups:?}" "${conf:?}" "${real_php:?}"
seal="$tree/backend/bin/backup-seal.php"
"$real_php" "$seal" keygen > "$T_DIR/key"; chmod 600 "$T_DIR/key"
write_conf "$target" "$("$real_php" "$seal" public-key < "$T_DIR/key")"
echo acme-prod > "$target/.backup-target"
archive() { # $1 hours ago: an archive of the stack with its checksum, as bin/backup.sh writes it
  local name
  name="acme-prod-backup-$("$real_php" -r 'echo gmdate("Ymd\THis\Z", time() - 3600 * (int) $argv[1]);' -- "$1")-sqlite.tar.gz"
  mkdir -p "$backups"; small_archive "$backups/$name" "$(head -c 3000 /dev/urandom | od -An -tx1)"
  echo "$name"
}
older=$(archive 5); host copy; assert_rc 0 'an older copy is there'; older_copy=$(newest_copy)
newer=$(archive 2)
fresh="$T_DIR/fresh"; cp -Rp "$target" "$fresh"; cp -p "$record" "$fresh.record"; cp -p "$T_DIR/.backup-ready" "$fresh.ready"   # the older copy only
host copy; assert_rc 0 'and a newer one'; newer_copy=$(newest_copy)
both="$T_DIR/both"; cp -Rp "$target" "$both"; cp -p "$record" "$both.record"; cp -p "$T_DIR/.backup-ready" "$both.ready"       # both copies
cut="$T_DIR/cut"; cp -Rp "$target" "$cut"; cp -p "$record" "$cut.record"; cp -p "$T_DIR/.backup-ready" "$cut.ready"; head -c 1000 "$both/$newer_copy" > "$cut/$newer_copy" # the newer one has lost its end
fail_tools "$T_DIR/stubs" "$plain"

from=$fresh
reset() { rm -rf "$target"; cp -Rp "$from" "$target"; rm -f "$record"*; cp -p "$from.record" "$record"; rm -f "$T_DIR/.backup-ready" "$T_DIR/.backup-ready.next"; cp -p "$from.ready" "$T_DIR/.backup-ready"; rm -rf "$tree/docker-data" "$T_DIR"/out "$T_DIR/restored.tar.gz"; mkdir "$T_DIR/out"; }
limited() { run perl -e 'alarm 30; exec @ARGV' "$script" "$@"; }
whole() { # $1 name of a copy: it has its checksum and opens
  [ "$(head -n 1 "$target/$1.sha256" 2>/dev/null)" = "$(shasum -a 256 < "$target/$1" | cut -d' ' -f1)  $1" ] &&
    { cat "$T_DIR/key" "$target/$1"; } | "$real_php" "$seal" open 2>/dev/null | cmp -s - "$backups/${1%-*}"
}
rest() { # what a run may leave behind only with a word
  [ -z "$(find "$target" "$T_DIR/out" "$tree/docker-data" -name '.unfinished-*' -o -name '.copy-*' 2>/dev/null)" ] || grep -q 'cannot be removed' "$T_ERR" || printf 'something unfinished stays without a word; '
}
copied() {
  rest
  local file name
  for file in "$from"/*.sealed; do cmp -s "$file" "$target/${file##*/}" || printf 'a copy that was there has changed or is lost; '; done
  whole "$older_copy" || printf 'the older copy is no longer good; '
  for file in "$target"/*.sealed; do
    [ -e "$from/${file##*/}" ] || whole "${file##*/}" || printf 'a copy has its name and is not good; '
  done
  name=''; [ ! -e "$record" ] || name=$(newest_copy)
  [ "$T_RC" != 0 ] || { [ "${name%-*}" = "$newer" ] && whole "$name"; } || printf 'it says success without a good copy in the last line of the record; '
  [ "$T_RC" != 0 ] || grep -q "^copy $name [0-9]* $(shasum -a 256 < "$target/$name" | cut -d' ' -f1) " "$record" || printf 'it says success without a line in the record; '
  [ ! -e "$record" ] || [ "$(tail -n 1 "$record")" = end ] || printf 'the record is cut'
}
copy() { limited --env-file "$conf" copy; }
# Before the scripts have found their own files the shell itself says what is missing. The memory of the host is only advice, and after the first look at
# the lock the script waits for it. The folder for restores is removed when it is empty; if not, an empty folder stays.
harmless='^(dirname [^ ]*/bin/|rmdir [^ ]*/restore-work$|dd iflag=nocache count=0$|flock -n 5$)'
export FAIL_LEAST=30
seen() { sed 's/^[0-9]* //' "$FAIL/all" > "$FAIL/seen"; } # what this table has; the next one for the same command fails only the calls that are new
fail_table 'copy' reset copy copied "$harmless"; seen
from=$cut; FAIL_LEAST=2 FAIL_SKIP="$FAIL/seen" fail_table 'copy, the one that is there is damaged' reset copy copied "$harmless"
from=$both; fail_table 'copy, it is there already' reset copy copied "$harmless"

never_good() { [ "$T_RC" != 0 ] || printf 'a damaged copy counts as good'; }
checked() { :; }
check() { limited --env-file "$conf" check; }
check_all() { limited --env-file "$conf" check --read; }
FAIL_LEAST=5
from=$both; fail_table 'check' reset check checked "$harmless"; seen
FAIL_LEAST=1 FAIL_SKIP="$FAIL/seen" fail_table 'check --read' reset check_all checked "$harmless"
from=$cut; FAIL_REFUSED=1 fail_table 'check, the newest copy is damaged' reset check never_good "$harmless"; seen
FAIL_LEAST=1 FAIL_SKIP="$FAIL/seen" FAIL_REFUSED=1 fail_table 'check --read, the newest copy is damaged' reset check_all never_good "$harmless"

from=$both
opened() {
  rest
  if [ -e "$T_DIR/out/opened" ]; then cmp -s "$T_DIR/out/opened" "$backups/$newer" || printf 'a part of the archive has the name of the whole'
  elif [ "$T_RC" = 0 ]; then printf 'it says success without an archive'; fi
}
open_it() { limited open "$target/$newer_copy" --key "$T_DIR/key" --sha256 unknown --output "$T_DIR/out/opened"; }
fail_table 'open' reset open_it opened "$harmless"; seen
newer_sum=$(shasum -a 256 < "$both/$newer_copy" | cut -d' ' -f1)
restored() { rest; [ ! -e "$T_DIR/restored.tar.gz" ] || cmp -s "$T_DIR/restored.tar.gz" "$backups/$newer" || printf 'bin/restore.sh got something else'; [ "$T_RC" != 0 ] || [ -e "$T_DIR/restored.tar.gz" ] || printf 'it says success without a restore'; }
restore_it() { limited restore "$target/$newer_copy" --key "$T_DIR/key" --sha256 "$newer_sum" -- --target acme-drill; }
FAIL_SKIP="$FAIL/seen" fail_table 'restore' reset restore_it restored "$harmless"
made() { rest; if [ -e "$T_DIR/out/new.key" ]; then "$real_php" "$seal" public-key < "$T_DIR/out/new.key" >/dev/null 2>&1 || printf 'a key file without a key'; elif [ "$T_RC" = 0 ]; then printf 'it says success without a key'; fi; }
make_key() { limited keygen "$T_DIR/out/new.key"; }
fail_table 'keygen' reset make_key made "$harmless"
finish
