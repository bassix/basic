#!/bin/bash
# Every name a file system allows, for everything that can have it, against bin/backup.sh and bin/restore.sh (#2284). A name never hides an entry.
# The frame, the stand-ins and case_of are in fixtures/storage-objects.sh.
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/fixtures/storage-objects.sh"

names=(original.png -rf '   ' 'Ärger ß.jpg' ... 'a\b' '*' 'a?b' $'\n' $'\na' $'a\nb' $'a\n' $'\t' $'\001\033\177' $'a\rb' $'a\377' "$(printf '%0255d' 0)")
bad() { case "$1" in *[[:cntrl:]]*|*$'\377'*) return 0 ;; *) return 1 ;; esac; } # no file and no folder may have it
shown() { printf '%q' "$(printf '%s' "$1" | cut -c1-20)"; }
make() { # $1 kind, $2 folder, $3 name
  case "$1" in
    link) ln -s "$OBJ_OUT/missing" "$2/$3" ;;
    'link to an empty folder') mkdir -p "$OBJ_OUT/empty"; ln -s "$OBJ_OUT/empty" "$2/$3" ;;
    FIFO) mkfifo "$2/$3" ;;
    socket) (cd "$2" && perl -MSocket -e 'socket(S, PF_UNIX, SOCK_STREAM, 0) && bind(S, sockaddr_un(".s")) && rename(".s", $ARGV[0]) or exit 1' -- "$3") ;;
    folder) mkdir "$2/$3" ;;
    file) echo content > "$2/$3" ;;
  esac 2>/dev/null
}

# --- the detection itself: name x kind x neighbours, which make it the first, a middle or the last entry of the listing -----------
. "$T_ROOT/bin/lib/fs-probe.sh"
try=$(cd -P "$OBJ" && pwd -P)/try
allowed=()
for name in "${names[@]}"; do
  mkdir "$OBJ/try"
  if make file "$OBJ/try" "$name"; then allowed+=("$name"); else printf '  this file system does not allow the name %s\n' "$(shown "$name")"; fi
  rm -rf "$OBJ/try"
done
[ "${#allowed[@]}" -ge 16 ] && pass "${#allowed[@]} of ${#names[@]} names are tried" || fail "only ${#allowed[@]} names are possible here"
for name in "${allowed[@]}"; do
  gaps='' count=0
  for kind in link FIFO socket folder file; do
    for neighbours in none before after both; do
      for below in . a/b; do
        rm -rf "$OBJ/try"; mkdir -p "$OBJ/try/$below"
        case "$neighbours" in before|both) : > "$OBJ/try/$below/0" ;; esac
        make "$kind" "$OBJ/try/$below" "$name" || { gaps="$gaps [$kind cannot be made]"; continue; }
        case "$neighbours" in after|both) : > "$OBJ/try/$below/z" ;; esac
        count=$((count + 1))
        found=$(storage_foreign "$try" '') || gaps="$gaps [$kind, $neighbours, $below: it fails]"
        wanted=found; case "$kind" in folder|file) bad "$name" || wanted='' ;; esac
        [ "${found:+found}" = "$wanted" ] || case "$name" in *$'\377'*) [ "$kind" = file ] || [ "$kind" = folder ] || gaps="$gaps [$kind, $neighbours, $below: missed]" ;; *) gaps="$gaps [$kind, $neighbours, $below: '$found' instead of '$wanted']" ;; esac
        case "$found" in *[[:cntrl:]]*) gaps="$gaps [$kind: the message holds control characters]" ;; esac
      done
    done
  done
  [ -z "$gaps" ] && pass "detected, $count cases: $(shown "$name")" || fail "detected: $(shown "$name")" "$gaps"
done
rm -rf "$OBJ/try"; mkdir "$OBJ/try"; ln -s missing "$OBJ/try/work"; assert_eq work "$(storage_foreign "$try" work)" 'a link in the place of the folder that is left out is found'
rm "$OBJ/try/work"; mkdir "$OBJ/try/work"; ln -s missing "$OBJ/try/work/link"; assert_eq '' "$(storage_foreign "$try" work)" 'what lies in it is not looked at'
chmod 000 "$OBJ/try"; if [ "$(id -u)" != 0 ]; then storage_foreign "$try" '' > /dev/null 2>&1; assert_eq 1 "$?" 'a folder that cannot be read is a failure, not a clean one'; fi; chmod 700 "$OBJ/try"
mkdir "$OBJ/try/closed"; chmod 000 "$OBJ/try/closed"; if [ "$(id -u)" != 0 ]; then storage_foreign "$try" '' > /dev/null 2>&1; assert_eq 1 "$?" 'nor is one with a closed folder in it'; fi; chmod 700 "$OBJ/try/closed"

# --- the real scripts: the entry beside an ordinary link that brings the outside with it ---------------------------------------------
folders=(media/private media/public media/protected media/contact-attachments mail)
turn=0
for name in "${allowed[@]}"; do
  folder=${folders[$((turn % 5))]}; kind='link to an empty folder'; [ $((turn % 3)) != 2 ] || kind=socket; turn=$((turn + 1))
  reset live; make "$kind" "$OBJ/live/$folder" "$name"; ln -s "$OBJ_OUT/canary" "$OBJ/live/$folder/zz"; before=$(outside)
  backup
  if [ "$T_RC" != 0 ] && [ -z "$(published)" ] && [ -z "$(find "$BACKUP_DIR" -mindepth 1 2>/dev/null)" ] && grep -q '^backup: .*holds a link, a special file or a name with control characters: .' "$T_ERR" && [ "$(outside)" = "$before" ]; then
    pass "no archive with a $kind named $(shown "$name") in $folder"
  else fail "a $kind named $(shown "$name") in $folder" "rc $T_RC: $(cat "$T_ERR")"; fi
done
# As a file: an ordinary name comes back from the archive, one that the manifest cannot hold is refused with its name.
# The tar of a Mac unpacks an umlaut in another spelling. The backup notices that and writes no archive; Linux keeps the bytes.
foreign_spelling() { [ "$(uname)" = Darwin ] && case "$1" in *Ä*) return 0 ;; *) return 1 ;; esac; }
reset live; good=0
for name in "${allowed[@]}"; do bad "$name" || foreign_spelling "$name" || { for folder in "${folders[@]}"; do make file "$OBJ/live/$folder" "$name"; done; good=$((good + 1)); }; done
rm -rf "$OBJ/wanted"; cp -Rp "$OBJ/live" "$OBJ/wanted"; backup
assert_rc 0 "$good ordinary names are backed up"
archive=$OBJ/archive.tar.gz; cp "$(published)" "$archive"
reset target; restore
assert_rc 0 'and restored'
missing=''
for name in "${allowed[@]}"; do bad "$name" || foreign_spelling "$name" || for folder in "${folders[@]}"; do cmp -s "$OBJ/wanted/$folder/$name" "$OBJ/target/var/$folder/$name" || missing="$missing $(shown "$name")"; done; done
assert_eq '' "$missing" 'with their content'
for name in "${allowed[@]}"; do
  bad "$name" || continue
  reset live; make file "$OBJ/live/media/private/asset" "$name"; backup
  if [ "$T_RC" != 0 ] && [ -z "$(published)" ] && grep -qE '^backup: .*(control characters|not valid UTF-8): .' "$T_ERR"; then pass "a file named $(shown "$name") is refused with its name"; else fail "a file named $(shown "$name")" "rc $T_RC: $(cat "$T_ERR")"; fi
done
# The target of a restore is empty, whatever the names in it are; and nothing with such a name appears in it unnoticed.
turn=0
for name in "${allowed[@]}"; do
  folder=${folders[$((turn % 5))]}; turn=$((turn + 1))
  reset target; make 'link to an empty folder' "$OBJ/target/var/$folder" "$name"; before=$(outside); restore
  if [ "$T_RC" != 0 ] && [ ! -e "$OBJ/restored.sql" ] && grep -q "the target storage ${folder%%/*} is not empty" "$T_ERR" && [ "$(outside)" = "$before" ]; then pass "a target with a link named $(shown "$name") in $folder is not empty"; else fail "a target with a link named $(shown "$name") in $folder" "rc $T_RC: $(cat "$T_ERR")"; fi
done
# An archive that somebody packed by hand.
mkdir "$OBJ/unpacked"; tar -xzf "$archive" -C "$OBJ/unpacked"; mkdir "$OBJ/unpacked/media/public/"$'a\nb'; tar -czf "$archive" -C "$OBJ/unpacked" manifest.json db media mail
reset target; restore
assert_rc 1 'an archive with a line break in a name is refused'
assert_contains "$T_ERR" 'the archive holds an unsafe' 'with the reason'
[ ! -e "$OBJ/restored.sql" ] && pass 'before the database is written' || fail 'the database is written'
finish
