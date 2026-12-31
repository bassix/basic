#!/bin/bash
# bin/backup.sh: retention. Which archives of a project go and which stay: number and age, whole and damaged ones, lists of erasures, the clock, a
# closed site, a power failure and the names announced for the next backup. Docker is a stub (fixtures/backup.sh, with the stand-ins for the locks of
# backend/bin/media-lock.php and mail-lock.php and for backend/bin/erasure-list-check.php). The rest of bin/backup.sh is in backup.test.sh.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/backup.sh"

# Retention prunes only archives this script wrote.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
for i in 1 2 3 4; do
  mkdir "$T_DIR/r$i"
  printf '{\n  "generator": "basic bin/backup.sh",\n  "engine": "x"\n}\n' > "$T_DIR/r$i/manifest.json"
  tar -czf "$BACKUP_DIR/bkptest-backup-2026010${i}T000000Z-mariadb.tar.gz" -C "$T_DIR/r$i" manifest.json
done
mkdir "$T_DIR/foreign"; printf '{ "generator": "somebody else" }\n' > "$T_DIR/foreign/manifest.json"
tar -czf "$BACKUP_DIR/bkptest-backup-20250101T000000Z-mariadb.tar.gz" -C "$T_DIR/foreign" manifest.json
echo data > "$BACKUP_DIR/notes.txt"; echo data > "$BACKUP_DIR/other-20240101.tar.gz"
printf 'APP_NAME=bkptest\nDB=mariadb\n' > "$T_DIR/env"
name_all() { { ls "$BACKUP_DIR" | grep "^${1:-bkptest}-backup-.*\.tar\.gz$"; echo end; } > "$BACKUP_DIR/.retention.${1:-bkptest}"; } # as if the last backup had named every archive that is here
name_all
run env BACKUP_KEEP=3 "$script"
assert_rc 0 'backup with retention succeeds'
assert_eq 3 "$(ls "$BACKUP_DIR" | grep -c '^bkptest-backup-2026.*mariadb\.tar\.gz$')" 'the newest three of our archives remain'
assert_file "$BACKUP_DIR/bkptest-backup-20260104T000000Z-mariadb.tar.gz" 'a newer archive is kept'
[ ! -e "$BACKUP_DIR/bkptest-backup-20260101T000000Z-mariadb.tar.gz" ] && pass 'the oldest archive of ours is pruned' || fail 'oldest archive kept'
assert_file "$BACKUP_DIR/bkptest-backup-20250101T000000Z-mariadb.tar.gz" 'a matching name with a foreign manifest is never pruned'
assert_file "$BACKUP_DIR/notes.txt" 'other files are never pruned'
assert_file "$BACKUP_DIR/other-20240101.tar.gz" 'other archives are never pruned'

# The prefix is the project (#1030, #1049): a build-out never prunes `basic-` archives (the starter may share the directory) or
# another project's, however often it runs and however much newer the starter's archives are.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
mkarc() { # prefix timestamp
  mkdir -p "$T_DIR/m$1$2"; printf '{\n  "generator": "basic bin/backup.sh",\n  "engine": "x"\n}\n' > "$T_DIR/m$1$2/manifest.json"
  tar -czf "$BACKUP_DIR/$1-backup-$2-mariadb.tar.gz" -C "$T_DIR/m$1$2" manifest.json
}
mkarc basic 20250101T000000Z; mkarc basic 20250102T000000Z; mkarc other 20260101T000000Z
mkarc basic-shop 20260101T000000Z; mkarc basic-shop 20260102T000000Z; mkarc basic-shop 20260103T000000Z
printf 'APP_NAME=basic-shop\nDB=mariadb\n' > "$T_DIR/env"; name_all basic-shop
for round in 1 2 3; do
  mkarc basic "2026020${round}T000000Z"  # the starter keeps backing up into the shared folder
  run env DOCKER_MODE=prod BACKUP_KEEP=2 "$script"
  assert_rc 0 "build-out backup $round in a shared folder succeeds"
  sleep 1
done
assert_eq 5 "$(ls "$BACKUP_DIR" | grep -c '^basic-backup-.*mariadb\.tar\.gz$')" 'none of the starter archives disappears'
assert_eq 1 "$(ls "$BACKUP_DIR" | grep -c '^other-backup-')" 'archives of another project are never pruned'
assert_eq 0 "$(ls "$BACKUP_DIR" | grep -c '^basic-shop-backup-2026010')" 'a project named basic-shop removes its own old ones, with their checksums'
assert_eq 3 "$(ls "$BACKUP_DIR" | grep -c '^basic-shop-backup-.*\.tar\.gz$')" 'and keeps the three it has just made, although BACKUP_KEEP is 2'
assert_eq 3 "$(ls "$BACKUP_DIR" | grep -c '^basic-shop-backup-.*\.sha256$')" 'with their checksums'
assert_contains "$T_OUT" 'basic-backup-* archives are left alone' 'the run says legacy archives are left alone'

# An archive counts when it is whole. The size beside it tells, so only one of an earlier version is read in full, and once.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"; printf 'APP_NAME=bkptest\nDB=mariadb\n' > "$T_DIR/env"; name_all
real_gzip=$(command -v gzip)
printf '#!/bin/bash\necho "$*" >> "$STUB_CALLS.gzip"\nexec %q "$@"\n' "$real_gzip" > "$T_DIR/stubs/gzip"; chmod +x "$T_DIR/stubs/gzip"
reads() { grep -cx -e -t "$STUB_CALLS.gzip"; } # in full: not the calls of tar, and not the look at the beginning
arc() { echo "$BACKUP_DIR/bkptest-backup-$1-mariadb.tar.gz"; }
cut_off() { head -c "$(($(wc -c < "$1") - 20))" "$1" > "$T_DIR/cut"; cat "$T_DIR/cut" > "$1"; }
whole_ones() { ls "$BACKUP_DIR" | grep '\.tar\.gz$' | sed -E 's/^bkptest-backup-([0-9]{8}).*/\1/' | tr '\n' ' '; }
sleep 1; run "$script"; new=$(final_archive)
assert_eq "$(shasum -a 256 "$new" | cut -d' ' -f1)  ${new##*/}" "$(head -n 1 "$new.sha256")" 'the checksum lies beside the archive, in the form of sha256sum'
assert_eq "# bytes $(wc -c < "$new" | tr -d ' ')" "$(sed -n 2p "$new.sha256")" 'and the size'
case "$(ls -l "$new.sha256")" in -rw-------*) pass 'nobody else can read it' ;; *) fail 'mode of the checksum' ;; esac
rm "$new" "$new.sha256"
for day in 01 02 03 04 05; do mkarc bkptest "202601${day}T000000Z"; done
for day in 04 05; do # these two are cut below: large enough that gzip on a Mac prints the beginning of a cut archive
  head -c 300000 /dev/urandom > "$T_DIR/mbkptest202601${day}T000000Z/db"; tar -czf "$(arc "202601${day}T000000Z")" -C "$T_DIR/mbkptest202601${day}T000000Z" manifest.json db
done
tar --format=pax -czf "$(arc 20260102T000000Z)" -C "$T_DIR/mbkptest20260102T000000Z" manifest.json # as on a Mac, with an entry before the manifest
gzip -dc < "$(arc 20260102T000000Z)" | head -c 100 | grep -aq PaxHeader && pass 'control: one archive begins with the attributes of its first file' || fail 'the archive has no such entry'
echo attributes > "$T_DIR/mbkptest20260101T000000Z/._manifest.json"
COPYFILE_DISABLE=1 tar -czf "$(arc 20260101T000000Z)" -C "$T_DIR/mbkptest20260101T000000Z" ._manifest.json manifest.json # and as up to v3.8 there
cut_off "$(arc 20260105T000000Z)"; name_all; : > "$STUB_CALLS.gzip"
sleep 1; run env BACKUP_KEEP=3 "$script"
assert_rc 0 'a backup beside a cut archive of an earlier version succeeds'
assert_contains "$T_ERR" 'backup: bkptest-backup-20260105T000000Z-mariadb.tar.gz stays and does not count: it is cut or damaged' 'the cut one is named'
[ ! -e "$(arc 20260105T000000Z).sha256" ] && pass 'and gets no checksum' || fail 'a cut archive got a checksum'
today=$(date -u +%Y%m%d)
assert_eq "20260103 20260104 20260105 $today " "$(whole_ones)" 'it pushes out no good one: the new one and two good ones stay beside it'
assert_eq 5 "$(reads)" 'each of the five without a checksum is read in full, the new one is not'
cut_off "$(arc 20260104T000000Z)"; name_all; : > "$STUB_CALLS.gzip"
sleep 1; run env BACKUP_KEEP=3 "$script"
assert_contains "$T_ERR" 'backup: bkptest-backup-20260104T000000Z-mariadb.tar.gz stays and does not count: it has ' 'one that is cut later is found by its size'
assert_eq "20260103 20260104 20260105 $today $today " "$(whole_ones)" 'and pushes out no good one either'
assert_eq 1 "$(reads)" 'only the one that is still without a checksum is read again'
echo broken > "$(arc 20260103T000000Z).sha256"
name_all; sleep 1; run env BACKUP_KEEP=1 BACKUP_KEEP_DAYS=0 "$script"
assert_contains "$T_ERR" 'backup: bkptest-backup-20260103T000000Z-mariadb.tar.gz stays and does not count: its checksum and its size are not in' 'a checksum file without a size decides nothing'
assert_eq "20260103 20260104 20260105 $today " "$(whole_ones)" 'and one that does not count is never removed'
# A name and a checksum file of its own are not enough: the archive has to come from this script.
mkdir "$T_DIR/stranger"; printf '{\n  "generator": "somebody else"\n}\n' > "$T_DIR/stranger/manifest.json"; tar -czf "$(arc 20260106T000000Z)" -C "$T_DIR/stranger" manifest.json
printf '%s  x\n# bytes %s\n' "$(shasum -a 256 "$(arc 20260106T000000Z)" | cut -d' ' -f1)" "$(wc -c < "$(arc 20260106T000000Z)" | tr -d ' ')" > "$(arc 20260106T000000Z).sha256"
mkarc bkptest 20260102T000000Z
name_all; sleep 1; run env BACKUP_KEEP=2 "$script"
assert_contains "$T_ERR" 'backup: bkptest-backup-20260106T000000Z-mariadb.tar.gz stays and does not count: it is damaged or no archive of this script' 'an archive of somebody else with a right checksum file does not count'
assert_file "$(arc 20260106T000000Z)" 'and is not removed'
rm "$(arc 20260106T000000Z)" "$(arc 20260106T000000Z).sha256"

# The locks hold until the archive gets its name: one that runs out while its checksum is made or while it goes to the disk publishes and removes nothing.
for tool in sha256sum shasum sync; do
  real=$(PATH=/usr/bin:/bin:/usr/sbin:/sbin command -v "$tool") || continue
  cat > "$T_DIR/stubs/$tool" <<SH
#!/bin/bash
moment=no
case "\${STUB_LOCK_UNTIL##*/}" in
  sync) [ $tool != sync ] || moment=now ;;
  checksum) if [ $tool != sync ]; then # the archive is recognised by its content: on a Mac /dev/stdin is never the same file as another name of it
      cat > "\$STUB_LOCK_UNTIL.input"; ! cmp -s "\$STUB_LOCK_UNTIL.input" "\$BACKUP_DIR"/.part.* || moment=now; exec < "\$STUB_LOCK_UNTIL.input"
    fi ;;
esac
[ \$moment = no ] || { : > "\$STUB_LOCK_UNTIL.expired"; sleep 1; }
exec $real "\$@"
SH
  chmod +x "$T_DIR/stubs/$tool"
done
for moment in checksum sync; do
  name_all; before=$(ls -A "$BACKUP_DIR"); sleep 1
  run env STUB_LOCK_UNTIL="$T_DIR/$moment" BACKUP_KEEP=1 "$script"
  assert_file "$T_DIR/$moment.expired" "$moment: the locks ran out at this moment"
  assert_rc 1 "$moment: the backup ends"
  assert_contains "$T_ERR" 'lock lease expired' "$moment: and says why"
  assert_eq "$before" "$(ls -A "$BACKUP_DIR")" "$moment: nothing is published and nothing removed"
done
rm -f "$T_DIR/stubs/"{sha256sum,shasum,sync}
# The clock: a time in the future says nothing, and the new archive is never the one that goes.
mkarc bkptest 20990101T000000Z; mkarc bkptest 20990102T000000Z
name_all; sleep 1; run env BACKUP_KEEP=1 "$script"; new=$(ls "$BACKUP_DIR"/bkptest-backup-"$today"*.tar.gz)
assert_file "$new" 'the new archive stays beside two from the future, and the one of today before it goes'
assert_contains "$T_ERR" 'backup: bkptest-backup-20990101T000000Z-mariadb.tar.gz stays and does not count: its time lies in the future' 'which are named'
warned='backup: Warning: archives lie in the future, so the clock of this machine is wrong now, or it was when they were made'
assert_eq 1 "$(grep -c "^$warned" "$T_ERR")" 'and one warning says what that means'
name_all; run env STUB_FIXED_STAMP=20200101T000000Z BACKUP_KEEP=1 "$script"
assert_file "$(arc 20200101T000000Z)" 'a clock that went back does not remove the archive that was just made'
assert_file "$new" 'nor any other'
assert_eq 1 "$(grep -c "^$warned" "$T_ERR")" 'and the same warning'
rm "$T_DIR/stubs/gzip"
# Default retention of production is 14 (R-23-25): 14 older archives plus the new one leave 14, the oldest goes.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
mkdir "$T_DIR/d"; printf '{\n  "generator": "basic bin/backup.sh",\n  "engine": "x"\n}\n' > "$T_DIR/d/manifest.json"
for i in 01 02 03 04 05 06 07 08 09 10 11 12 13 14; do
  tar -czf "$BACKUP_DIR/bkptest-backup-202601${i}T000000Z-mariadb.tar.gz" -C "$T_DIR/d" manifest.json
done
name_all
run env -u BACKUP_KEEP DOCKER_MODE=prod "$script"
assert_rc 0 'backup with the default retention succeeds'
assert_eq 14 "$(ls "$BACKUP_DIR" | grep -c '^bkptest-backup-.*\.tar\.gz$')" 'the default keeps 14 archives'
[ ! -e "$BACKUP_DIR/bkptest-backup-20260101T000000Z-mariadb.tar.gz" ] && pass 'the 15th (oldest) archive is pruned by default' || fail 'oldest kept'
assert_file "$BACKUP_DIR/bkptest-backup-20260102T000000Z-mariadb.tar.gz" 'the second oldest is kept'

# In production nothing younger than 14 days is removed, however many there are (#2095): whoever can trigger backups cannot push the older ones out.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
ago() { php -r 'echo gmdate("Ymd\THis\Z", time() - (int) $argv[1]);' -- "$1"; } # $1 seconds
for i in $(seq 1 20); do tar -czf "$BACKUP_DIR/bkptest-backup-$(ago $((i * 60000)))-mariadb.tar.gz" -C "$T_DIR/d" manifest.json; done
border="$BACKUP_DIR/bkptest-backup-$(ago $((14 * 86400 - 3600)))-mariadb.tar.gz"
tar -czf "$border" -C "$T_DIR/d" manifest.json
old="$BACKUP_DIR/bkptest-backup-$(ago $((14 * 86400 + 3600)))-mariadb.tar.gz"; tar -czf "$old" -C "$T_DIR/d" manifest.json
young=$(archives); name_all
run env DOCKER_MODE=prod BACKUP_KEEP=1 "$script"
assert_rc 0 'a backup beside many young ones succeeds'
assert_eq "$young" "$(archives)" 'only one archive went and one came, although BACKUP_KEEP is 1'
[ ! -e "$old" ] && pass 'the archive older than 14 days went' || fail 'the archive older than 14 days stayed'
assert_file "$border" 'the one an hour younger than 14 days stays'
# A stolen deployment key can do one thing: ask for deployments that fail, and each makes a backup. The good one from before stays among them.
attacked() { # the last backup before the attack, three days old, and forty of the attack since then, or $1 of them
  local i
  rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
  good="$BACKUP_DIR/bkptest-backup-$(ago $((3 * 86400)))-mariadb.tar.gz"; tar -czf "$good" -C "$T_DIR/d" manifest.json ${beside_it:-}
  for i in $(seq 1 "${1:-40}"); do cp "$good" "$BACKUP_DIR/bkptest-backup-$(ago $((i * 600)))-mariadb.tar.gz"; done
  name_all
}
for mode in prod '' unknown; do
  attacked
  run env -u BACKUP_KEEP DOCKER_MODE="$mode" "$script"
  assert_rc 0 "DOCKER_MODE='$mode': the next backup of the attack succeeds"
  assert_file "$good" "DOCKER_MODE='$mode': a stolen key cannot push out the backup from before the attack"
  assert_eq 42 "$(archives)" "DOCKER_MODE='$mode': nothing at all was removed"
done
# Dev and stage deploy many times a day and hold no data of their own: the newest five, whatever their age.
for mode in dev staging; do
  attacked
  run env -u BACKUP_KEEP DOCKER_MODE="$mode" "$script"
  assert_rc 0 "$mode: a backup beside many young ones succeeds"
  assert_eq 5 "$(archives)" "$mode keeps the newest five"
  [ ! -e "$good" ] && pass "$mode: the age keeps no archive" || fail "$mode: an archive stayed because of its age"
  [[ "$(basename "$(final_archive)")" > "bkptest-backup-$(ago 60)" ]] && pass "$mode: the new archive is among them" || fail "$mode: the new archive is missing"
done
# Both values are settings, in the .env file as well, and each works alone.
attacked; printf 'APP_NAME=bkptest\nDB=mariadb\nBACKUP_KEEP_DAYS=4\n' > "$T_DIR/env"
run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq 42 "$(archives)" 'stage with BACKUP_KEEP_DAYS=4 keeps every archive of the last four days'
attacked; printf 'APP_NAME=bkptest\nDB=mariadb\nBACKUP_KEEP=7\nBACKUP_KEEP_DAYS=0\n' > "$T_DIR/env"
run env -u BACKUP_KEEP DOCKER_MODE=prod "$script"
assert_eq 7 "$(archives)" 'production follows an operator who decides against the age'
printf 'APP_NAME=bkptest\nDB=mariadb\n' > "$T_DIR/env"
# While a migration keeps the site closed nothing goes, whatever is here and whatever the caller knows about the backup from before it.
closed_site() { # $1 what BACKUP_PROTECT says, $2 description, $3 the warning, or nothing
  local before; before=$(ls -A "$BACKUP_DIR" | grep -v '\.sha256$')
  run env -u BACKUP_KEEP DOCKER_MODE=staging BACKUP_PROTECT="$1" "$script"
  assert_rc 0 "a closed site, $2: the backup is made"
  assert_eq "$before" "$(ls -A "$BACKUP_DIR" | grep -v '\.sha256$' | grep -vxF "$(basename "$(final_archive)")")" "$2: nothing goes"
  case "$1" in ''|unknown) set -- 'the backup from before the migration' "${@:2}" ;; esac
  assert_contains "$T_OUT" "backup: removes nothing, because $1 has to stay" "$2: and the run says why"
  if [ -n "$3" ]; then assert_contains "$T_ERR" "Warning: the backup from before the migration $3" "$2: the person hears what is wrong with it"
  else assert_not_contains "$T_ERR" 'Warning: the backup from before' "$2: no warning"; fi
}
attacked; closed_site "$(basename "$good")" 'the backup from before is good' ''
rm "$good"; sleep 1; closed_site "$(basename "$good")" 'it is missing' "is not here: $(basename "$good")"
attacked; closed_site unknown 'nobody knows which one it is' 'is not here: unknown'
attacked; closed_site '' 'an empty name, as an older script hands it over' 'is not here: unknown'
attacked; closed_site '../canary' 'a name that leads out of the folder' 'is not here: ../canary'
attacked; head -c 100 "$good" > "$T_DIR/half"; cat "$T_DIR/half" > "$good"; closed_site "$(basename "$good")" 'it is cut' 'is no good backup any more'
# One other byte behind the beginning, the size is the same: only the checksum shows it. Such an archive does not count, so an older good one takes its
# place, wherever it lies among those that stay.
head -c 60000 /dev/urandom > "$T_DIR/d/contents"; beside_it=contents
# In the checksum that gzip keeps at the end: the beginning stays readable whatever the clock has put into the archive. In the middle of a tiny
# archive the byte can also make the manifest unreadable, and then the script rightly says something else (#2787).
other_byte() { # $1 archive
  local at byte=X; at=$(($(wc -c < "$1") - 6))
  [ "$(dd if="$1" bs=1 skip="$at" count=1 2>/dev/null)" != X ] || byte=Y
  printf '%s' "$byte" | dd of="$1" bs=1 seek="$at" conv=notrunc 2>/dev/null
}
with_checksums() { # forty archives, each with its size and checksum
  local file sum; attacked
  sum=$(shasum -a 256 < "$good" | cut -d' ' -f1)
  for file in "$BACKUP_DIR"/*.tar.gz; do printf '%s  %s\n# bytes %s\n# lists whole\n' "$sum" "${file##*/}" "$(wc -c < "$good" | tr -d ' ')" > "$file.sha256"; done
}
nth() { ls "$BACKUP_DIR" | grep '\.tar\.gz$' | sort -r | sed -n "$1p"; }
good_ones() { # how many archives have the content that belongs to their name
  local file n=0; for file in "$BACKUP_DIR"/*.tar.gz; do [ "$(shasum -a 256 < "$file" | cut -d' ' -f1)" != "$(sed -n '1s/ .*//p' "$file.sha256")" ] || n=$((n + 1)); done; echo $n
}
with_checksums; run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq '5 of 5' "$(good_ones) of $(archives)" 'control: whole archives, and the older ones go'
for which in 1 2 3 4 '1 3' '1 2 3 4'; do # among the four that stay beside the new one
  with_checksums; bad=''; for i in $which; do bad="$bad $(nth "$i")"; done
  for file in $bad; do size=$(wc -c < "$BACKUP_DIR/$file"); other_byte "$BACKUP_DIR/$file"; [ "$size" = "$(wc -c < "$BACKUP_DIR/$file")" ] || fail 'the damaged archive has another size'; done
  set -- $which; run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
  assert_eq "0, 5 of $((5 + $#))" "$T_RC, $(good_ones) of $(archives)" "damaged inside: archive $which of those that stay: five good ones stay, and the damaged beside them"
  assert_eq "$#" "$(grep -c 'stays and does not count: its content does not fit its checksum' "$T_ERR")" "$which: and the run names each of them"
done
set --
with_checksums; other_byte "$good"; closed_site "$(basename "$good")" 'the backup from before has one other byte' "is no good backup any more: $(basename "$good"): its content does not fit its checksum"
with_checksums; other_byte "$BACKUP_DIR/$(nth 7)"; run env BACKUP_KEEP=41 BACKUP_KEEP_DAYS=2 "$script"
assert_file "$good" 'with an age as well: the older one stays for a young one that is damaged'
with_checksums; run env BACKUP_KEEP=41 BACKUP_KEEP_DAYS=2 "$script"
[ ! -e "$good" ] && pass 'control: without the damage it goes' || fail 'the older one stays in any case'
with_checksums; other_byte "$good"; run env BACKUP_KEEP=50 "$script"
assert_not_contains "$T_ERR" 'does not fit its checksum' 'when nothing can go no archive is read in full'
beside_it=''
# A name with a line end in it: its second line looks like an archive, or like a file in the folder in which the script was started.
mkdir -p "$T_DIR/canary/abcde"; echo mine > "$T_DIR/canary/abcde/file"
with_checksums; second=$(nth 1); : > "$BACKUP_DIR/x"$'\n'"$second"; : > "$BACKUP_DIR/bkptest-backup-20250101T000000Z-mariadb.tar.gz"$'\n'
run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq '5 good' "$(good_ones 2>/dev/null | sed 's/$/ good/')" 'an archive is not counted twice because another name ends like its own'
[ -e "$BACKUP_DIR/x"$'\n'"$second" ] && [ -e "$BACKUP_DIR/bkptest-backup-20250101T000000Z-mariadb.tar.gz"$'\n' ] && pass 'and such a name is no archive' || fail 'a foreign file is gone'
rm -f "$BACKUP_DIR"/*$'\n'*
for rest in "ab"$'\n'"cde" "abcde"$'\n' $'\n'"abcde"; do
  mkdir -p "$BACKUP_DIR/.work.bkptest.$rest" "$BACKUP_DIR/.lock.bkptest.$rest"; touch -t 202601010000 "$BACKUP_DIR/.lock.bkptest.$rest"
done
mkdir "$BACKUP_DIR/.work.bkptest.a1B2c3" "$BACKUP_DIR/.lock.bkptest.a1B2c3"; : > "$BACKUP_DIR/.part.bkptest.Zz9Yy8"; touch -t 202601010000 "$BACKUP_DIR/.lock.bkptest.a1B2c3"
sleep 1; cd "$T_DIR/canary" || exit 1; run "$script"; cd "$T_ROOT" || exit 1
assert_rc 0 'the rest of interrupted backups beside names with a line end'
assert_file "$T_DIR/canary/abcde/file" 'nothing outside the folder of the backups goes'
assert_eq '6 0' "$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.[wl]o[rc]k.bkptest.*' -exec echo one \; | grep -c one) $(ls -A "$BACKUP_DIR" | grep -c 'a1B2c3\|Zz9Yy8')" 'the six foreign names stay, and only what mktemp has named goes'
assert_eq 2 "$(grep -cE '^backup: removed \.(work\.bkptest\.a1B2c3|part\.bkptest\.Zz9Yy8), the rest of an interrupted backup$' "$T_OUT")" 'and is named'
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.[wl]o[rc]k.bkptest.*' -exec rm -rf {} +
# The folder of the backups is a link, for example to another disk: the same rest goes from there, and the same archives.
attacked; mkdir "$BACKUP_DIR/.work.bkptest.a1B2c3" "$BACKUP_DIR/.lock.bkptest.a1B2c3" "$BACKUP_DIR/.work.a1B2c3"; : > "$BACKUP_DIR/.part.bkptest.Zz9Yy8"; touch -t 202601010000 "$BACKUP_DIR/.lock.bkptest.a1B2c3"
ln -s "$BACKUP_DIR" "$T_DIR/linked"; run env -u BACKUP_KEEP BACKUP_DIR="$T_DIR/linked" DOCKER_MODE=staging "$script"
assert_eq '0 5 .work.a1B2c3' "$T_RC $(archives) $(ls -A "$BACKUP_DIR" | grep 'a1B2c3\|Zz9Yy8')" 'a linked folder: the rest of an interrupted backup goes, and so do the older archives'
assert_eq 2 "$(grep -c ', the rest of an interrupted backup$' "$T_OUT")" 'and is named'
: > "$STUB_CALLS.df"; sleep 1; run env BACKUP_DIR="$T_DIR/linked" STUB_DF='1000 1000 1000 1000' "$script"
assert_contains "$T_ERR" 'an interrupted backup may have left .work.a1B2c3' 'what an older release has left there is named when the room does not suffice'
# The three notes that decide what goes, damaged (fixtures/damage.sh): the backup is made, and no archive goes that a whole note would have kept.
. "$T_ROOT/bin/tests/fixtures/damage.sh"
mkdir "$T_DIR/stack"; closed="$T_DIR/stack/.deploy-maintenance"
protects() { # what a deployment and a timer hand over (bin/lib/stack-work.sh)
  (. "$T_ROOT/bin/lib/stack-work.sh"; env_get() { :; }; backup_settings "$T_DIR/stack" 2> "$T_DIR/notice"; printf '%s\n' "${backup_options[@]}") | sed -n 's/^BACKUP_PROTECT=//p'
}
for kind in none $DAMAGES; do
  attacked; printf 'release 0123456789012345678901234567890123456789\nbackup /x/%s\nmigration Version20270115120000\nend\n' "$(basename "$good")" > "$closed"
  [ "$kind" = none ] || damage "$closed" "$kind"
  run env -u BACKUP_KEEP DOCKER_MODE=staging BACKUP_PROTECT="$(protects)" "$script"
  assert_rc 0 "the note of a closed site, damaged: $kind: the backup is made"
  assert_eq 42 "$(archives)" "the note of a closed site, damaged: $kind: no archive goes"
  if [ "$kind" = none ]; then assert_not_contains "$T_ERR" 'is not here' 'control: a whole note names the backup'
  else assert_contains "$T_DIR/notice" 'does not say which backup is from before the migration' "$kind: and somebody hears why"
  fi
  rm -r "$closed"
done
for kind in $DAMAGES; do
  attacked; damage "$BACKUP_DIR/.retention.bkptest" "$kind"
  run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
  assert_rc 0 "the names of the last backup, damaged: $kind: the backup is made"
  if [ "$kind" = doubled ]; then assert_eq 5 "$(archives)" 'the same names twice are these names'
  else
    assert_eq 42 "$(archives)" "the names of the last backup, damaged: $kind: no archive goes"
    if [ "$kind" = unreadable ]; then assert_contains "$T_ERR" 'so older archives stay' 'a directory in its place: no list can be written, and the run says that nothing goes'
    else assert_eq 37 "$(grep -c '^backup: goes with the next backup: ' "$T_OUT")" "$kind: all of them are named again"
      sleep 1; run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"; assert_eq 6 "$(archives)" "$kind: the next backup removes them"; fi
  fi
  attacked; printf '%s  %s\n# bytes %s\n' "$(shasum -a 256 < "$good" | cut -d' ' -f1)" "$(basename "$good")" "$(wc -c < "$good" | tr -d ' ')" > "$good.sha256"; damage "$good.sha256" "$kind"
  run env BACKUP_KEEP=41 BACKUP_KEEP_DAYS=0 "$script"
  assert_file "$good" "the size and checksum of an archive that would go, damaged: $kind: it stays"
done
# A power failure: the archive and its checksum are on the disk before they get a name, and the names after it, also those of folders that are new.
real_sync=$(PATH=/usr/bin:/bin:/usr/sbin:/sbin command -v sync)
printf '#!/bin/bash\nprintf "%%s\\n" "$*" >> "%s"\n[ "$1" != "${STUB_SYNC_FAILS:-}" ]\n' "$T_DIR/synced" > "$T_DIR/stubs/sync"; chmod +x "$T_DIR/stubs/sync"; hash -r
: > "$T_DIR/synced"; run env BACKUP_DIR="$T_DIR/first/of/all" "$script"
assert_rc 0 'the first backup makes its folder'
assert_eq "part note -f $T_DIR/first/of/all named -f $T_DIR/first/of/all" "$(sed -E 's#.*/\.part\.[^/]*$#part#; s#.*/(note|named)$#\1#' "$T_DIR/synced" | paste -sd' ' -)" 'content first, then the whole file system with the names of the new folders, and the list of what goes next in the same way'
run env STUB_SYNC_FAILS=-f BACKUP_DIR="$T_DIR/second/of/all" "$script"
assert_rc 1 'a disk that does not take the names is no backup, so no migration starts after it'
assert_contains "$T_ERR" 'its name is not on the disk yet' 'with the reason'
assert_not_contains "$T_OUT" 'backup: wrote' 'and without the line that a deployment waits for'
attacked; : > "$T_DIR/synced"; run env -u BACKUP_KEEP DOCKER_MODE=prod "$script"
[ "$(grep -c '/note$' "$T_DIR/synced")" -gt 40 ] && pass 'the checksum of an older archive goes to the disk before its name as well' || fail 'a checksum can be empty after a power failure'
rm "$T_DIR/stubs/sync"; hash -r; : "$real_sync"
# An archive only goes when the backup before this one has named it: after an update, a changed setting and one that got lost.
here() { ls "$BACKUP_DIR" | grep '\.tar\.gz$' | sort > "$1"; }
gone_now() { here "$T_DIR/now"; comm -23 "$1" "$T_DIR/now"; } # $1 list from before: what is not here any more
goes_next() { grep '^backup: goes with the next backup: ' "$T_OUT" | sed 's/^.*: //' | sort; }
# A backup with a damaged list of erasures can be read and cannot be restored. It must not push out the last one that can.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"; cp "$MAIL_VOLUME_PATH/newsletter-erasures.jsonl" "$T_DIR/newsletter.kept"
one() { sleep 1; run env BACKUP_KEEP="${1:-1}" BACKUP_KEEP_DAYS=0 "$script"; }
one; assert_rc 0 'control: a backup with whole lists'; good=$(final_archive)
echo '{}' >> "$MAIL_VOLUME_PATH/newsletter-erasures.jsonl"
for round in first second third; do
  one; assert_rc 0 "$round backup with a damaged list, BACKUP_KEEP=1: it is made"
  assert_file "$good" "$round: the one that can be restored is still there"
  assert_contains "$T_OUT" 'backup: removes nothing, because a list of erasures in this backup is damaged: mail/newsletter-erasures.jsonl' "$round: and the run says why"
  assert_eq '' "$(goes_next)" "$round: no archive is named for the next backup"
done
[ ! -s "$BACKUP_DIR/.retention.bkptest" ] || [ "$(cat "$BACKUP_DIR/.retention.bkptest")" = end ] && pass 'nor in the list for it' || fail 'a name is in the list for the next backup' "$(cat "$BACKUP_DIR/.retention.bkptest")"
assert_eq 4 "$(archives)" 'all four are there'
cp "$T_DIR/newsletter.kept" "$MAIL_VOLUME_PATH/newsletter-erasures.jsonl"
one; assert_file "$good" 'the first backup after the repair removes nothing'
assert_eq "${good##*/}" "$(goes_next)" 'and names the one that is surplus now'
assert_eq 3 "$(grep -c 'stays and does not count: a list of erasures in it is damaged' "$T_ERR")" 'the three with the damaged list are named and do not count'
one; [ ! -e "$good" ] && pass 'the second one removes it' || fail 'the surplus archive stays for ever'
assert_eq 5 "$(archives)" 'and nothing else'
# One of them among good ones: the others are counted without it.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"; for day in 01 02 03 04; do mkarc bkptest "202601${day}T000000Z"; done
marked=$(arc 20260103T000000Z); printf '%s  %s\n# bytes %s\n# damaged mail/deletions.jsonl\n' "$(shasum -a 256 < "$marked" | cut -d' ' -f1)" "${marked##*/}" "$(wc -c < "$marked" | tr -d ' ')" > "$marked.sha256"
name_all; one 4; assert_eq '5 ' "$(archives) $(goes_next)" 'four that can be restored and one that cannot, BACKUP_KEEP=4: none goes, although all were named'
assert_contains "$T_ERR" "${marked##*/} stays and does not count: a list of erasures in it is damaged" 'the marked one is named with the reason'
name_all; one 3; assert_eq "$(arc 20260104T000000Z)" "$(ls "$BACKUP_DIR"/bkptest-backup-202601*.tar.gz | grep -v 20260103)" 'BACKUP_KEEP=3: the two oldest good ones go, and the marked one stays'
assert_file "$marked" 'because nobody removes what does not count'
# At the first backup with this script every older archive has no note, and nobody has looked at its lists. The ones after a power failure hold the cut line.
with_list() { # $1 time stamp, $2 prefix of the names in the archive, $3 what the list of deletions holds; nothing: no list
  local from="$T_DIR/old$1"; mkdir -p "$from/mail"; printf '{\n  "generator": "basic bin/backup.sh",\n  "engine": "x"\n}\n' > "$from/manifest.json"; echo mail > "$from/mail/a.eml"
  [ -z "$3" ] || printf '%s' "$3" > "$from/mail/deletions.jsonl"
  (cd "$from" && tar -czf "$(arc "$1")" "$2manifest.json" "$2mail")
}
entry='{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-9000-000000000001","state":"pending"}'
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
with_list 20260101T000000Z '' ''; with_list 20260102T000000Z '' "$entry"$'\n'; with_list 20260103T000000Z '' "${entry%?????}"; with_list 20260104T000000Z ./ "${entry%?????}"
name_all; one 2; assert_rc 0 'the first backup beside archives without a note'
for day in 03 04; do
  assert_contains "$T_ERR" "bkptest-backup-202601${day}T000000Z-mariadb.tar.gz stays and does not count: a list of erasures in it is damaged" "January $day: an old archive with a cut line stays and does not count"
  assert_eq '# damaged mail/deletions.jsonl' "$(tail -n 1 "$(arc "202601${day}T000000Z").sha256")" 'and its new note has the mark'
done
assert_file "$(arc 20260102T000000Z)" 'so the old one with a whole list is the second that counts'
assert_eq '# lists whole' "$(tail -n 1 "$(arc 20260102T000000Z).sha256")" 'and its note says that somebody has looked'
[ ! -e "$(arc 20260101T000000Z)" ] && pass 'one without any list counts too, and it is the surplus one' || fail 'the oldest one stays'
: > "$STUB_CALLS"; one 2; own=0; for list in deletions newsletter-erasures account-erasures; do [ ! -s "$MAIL_VOLUME_PATH/$list.jsonl" ] || own=$((own + 1)); done
assert_eq "$own" "$(grep -c 'erasure-list-check.php' "$STUB_CALLS" || true)" 'the next backup looks only at its own lists: the notes are there now'
with_list 20260105T000000Z '' 'nobody can look'; name_all; one 3
assert_contains "$T_ERR" 'bkptest-backup-20260105T000000Z-mariadb.tar.gz stays and does not count: its lists of erasures cannot be checked' 'when nobody can look at a list the archive does not count'
[ ! -e "$(arc 20260105T000000Z).sha256" ] && pass 'and gets no note, so the next backup looks again' || fail 'it has a note'
# A note of the version before says nothing about the lists, and a mark can get lost: without the third line somebody looks once.
rm -rf "$BACKUP_DIR"; mkdir -m 700 "$BACKUP_DIR"
with_list 20260101T000000Z '' "$entry"$'\n'; for day in 02 03 04; do with_list "202601${day}T000000Z" '' "${entry%?????}"; done
for day in 01 02 03 04; do file=$(arc "202601${day}T000000Z"); printf '%s  %s\n# bytes %s\n' "$(shasum -a 256 < "$file" | cut -d' ' -f1)" "${file##*/}" "$(wc -c < "$file" | tr -d ' ')" > "$file.sha256"; done
name_all; one 2; assert_file "$(arc 20260101T000000Z)" 'three archives with a damaged list and a note without an answer do not push out the good one'
assert_eq 3 "$(grep -c 'stays and does not count: a list of erasures in it is damaged' "$T_ERR")" 'they are named'
assert_eq '# lists whole,# damaged mail/deletions.jsonl' "$(for day in 01 04; do tail -n 1 "$(arc "202601${day}T000000Z").sha256"; done | paste -sd, -)" 'and every note has its answer now'
other_byte "$(arc 20260101T000000Z)"; sed -i.bak '$d' "$(arc 20260101T000000Z).sha256"; rm "$(arc 20260101T000000Z).sha256.bak"; one 2
assert_contains "$T_ERR" 'bkptest-backup-20260101T000000Z-mariadb.tar.gz stays and does not count: its content does not fit its checksum' 'nobody writes a new checksum for an archive that has changed'
attacked 29; mv "$BACKUP_DIR/.retention.bkptest" "$T_DIR/unused-list"; here "$T_DIR/before-first"
run env BACKUP_KEEP=30 DOCKER_MODE=staging "$script"
assert_eq '31, 1 named' "$(archives), $(goes_next | wc -l | tr -d ' ') named" 'thirty archives and BACKUP_KEEP=30: the first backup removes none and names the one beyond the number'
assert_eq "$(command head -n 1 "$T_DIR/before-first")" "$(goes_next)" 'the oldest'
goes_next > "$T_DIR/announced"; here "$T_DIR/before-second"; sleep 1
run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq "$(cat "$T_DIR/announced")" "$(gone_now "$T_DIR/before-second")" 'the setting is lost: only the one that was named before goes in this run'
assert_eq 26 "$(goes_next | wc -l | tr -d ' ')" 'and the 26 that stand above the five of stage are named'
assert_contains "$T_OUT" 'backup: the rule: the newest 5 (DOCKER_MODE=staging, BACKUP_KEEP is empty, BACKUP_KEEP_DAYS is empty)' 'with the rule, and that the setting is empty'
assert_contains "$T_OUT" 'to keep more, set BACKUP_KEEP or BACKUP_KEEP_DAYS before it' 'and what a person can do'
goes_next > "$T_DIR/announced"; here "$T_DIR/before-third"; cp -Rp "$BACKUP_DIR" "$T_DIR/kept"; sleep 1
run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq "$(cat "$T_DIR/announced")" "$(gone_now "$T_DIR/before-third")" 'nobody sets it: the next backup removes exactly the named ones'
assert_eq 26 "$(grep -c '^backup: removed .*, as the last backup has announced$' "$T_OUT")" 'and says so for each'
assert_contains "$T_OUT" 'backup: 6 archives here' 'and the end counts what is left'
line_of() { grep -n -- "$1" "$T_OUT" | command head -n 1 | cut -d: -f1; }
[ "$(line_of 'backup: the rule: ')" -lt "$(line_of 'as the last backup has announced')" ] && pass 'the rule comes before the first removal' || fail 'an archive went before the rule was named'
run env BACKUP_DIR="$T_DIR/kept" BACKUP_KEEP=30 DOCKER_MODE=staging "$script"
ls "$T_DIR/kept" | grep '\.tar\.gz$' | sort > "$T_DIR/now"
assert_eq "$(command head -n 2 "$T_DIR/before-third")" "$(comm -23 "$T_DIR/before-third" "$T_DIR/now")" 'somebody sets it again in time: only the two beyond thirty go, and the other 24 stay, although they were named'
attacked
run env BACKUP_KEEP=3 BACKUP_KEEP_DAYS=2 DOCKER_MODE=prod "$script"
assert_contains "$T_OUT" 'backup: the rule: the newest 3 and all of the last 2 days (DOCKER_MODE=prod, BACKUP_KEEP is 3, BACKUP_KEEP_DAYS is 2)' 'the rule of an operator'
assert_eq 1 "$(grep -c 'as the last backup has announced' "$T_OUT")" 'removes the one that is older'
# A clock that is one year ahead for one run: every archive looks old, and the one it makes lies in the future afterwards.
attacked; mv "$BACKUP_DIR/.retention.bkptest" "$T_DIR/unused-list"
run env -u BACKUP_KEEP STUB_CLOCK=31536000 DOCKER_MODE=prod "$script"
assert_rc 0 'a clock one year ahead: the backup is made'
assert_eq '42, 28 named' "$(archives), $(goes_next | wc -l | tr -d ' ') named" 'and removes nothing, although by this clock 28 are too old'
sleep 1; run env -u BACKUP_KEEP DOCKER_MODE=prod "$script"
assert_eq '43, 0 named' "$(archives), $(goes_next | wc -l | tr -d ' ') named" 'the clock is right again: every archive stays, also the 28 that were named'
assert_eq 1 "$(grep -c "^$warned" "$T_ERR")" 'and one warning tells of the archive from the future'
# A link in the place of the list, and the list of rules of an older version.
attacked; mv "$BACKUP_DIR/.retention.bkptest" "$T_DIR/list-elsewhere"; cp "$T_DIR/list-elsewhere" "$T_DIR/list-elsewhere.before"; ln -s "$T_DIR/list-elsewhere" "$BACKUP_DIR/.retention.bkptest"
run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq 42 "$(archives)" 'a link in the place of the list names nothing'
cmp -s "$T_DIR/list-elsewhere" "$T_DIR/list-elsewhere.before" && [ ! -L "$BACKUP_DIR/.retention.bkptest" ] && pass 'the new list takes its place, and nothing is written through it' || fail 'the link was written through'
attacked; printf '5 0\n14 14\n' > "$BACKUP_DIR/.retention.bkptest"
run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq '42 37' "$(archives) $(goes_next | wc -l | tr -d ' ')" 'the list of rules of an older version names nothing either'
# A backup on the host beside a site that a migration has closed: the same rule as in the container.
for kind in none $DAMAGES; do
  attacked; printf 'release 0123456789012345678901234567890123456789\nbackup /x/%s\nmigration Version20270115120000\nend\n' "$(basename "$good")" > "$T_DIR/.deploy-maintenance"
  [ "$kind" = none ] || damage "$T_DIR/.deploy-maintenance" "$kind"
  run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
  assert_eq '0 42' "$T_RC $(archives)" "a backup on the host beside a closed site, its note damaged: $kind: it is made, and no archive goes"
  grep -q '^backup: removes nothing, because .* has to stay$' "$T_OUT" && pass "$kind: with the reason" || fail "$kind: without a reason" "$(cat "$T_OUT")"
  [ "$kind" = none ] || assert_contains "$T_ERR" 'does not say which backup is from before the migration' "$kind: and what is wrong with the note"
  rm -r "${T_DIR:?}/.deploy-maintenance"
done
attacked; run env -u BACKUP_KEEP DOCKER_MODE=staging "$script"
assert_eq 5 "$(archives)" 'control: without the note the older ones go'
# What the caller says about a closed site reaches the script in the container, also an empty word and also without a note.
for word in some-archive ''; do
  : > "$STUB_CALLS"; run env -u BACKUP_KEEP BACKUP_PROTECT="$word" "$script" --container
  assert_contains "$STUB_CALLS" "exec -i -w /var/www/html -e BACKUP_PROTECT=$word bkptest_php bash bin/backup.sh --runtime" "BACKUP_PROTECT='$word' of the caller goes into the container"
done
finish
