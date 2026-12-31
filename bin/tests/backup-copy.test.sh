#!/bin/bash
# The encrypted copy of the backup outside the host (#2626): a real backup of a SQLite database with a media file goes through bin/backup-copy.sh, the
# original is deleted, and the copy gives everything back. Then every failure that must leave the last good copy alone. The real
# encryption runs with the local PHP; Docker is a stand-in, nothing is contacted.
set -u
. "$(dirname "$0")/lib.sh"
needs_php sodium zlib SQLite3
. "$T_ROOT/bin/tests/fixtures/backup-copy.sh"
: "${tree:?}" "${script:?}" "${target:?}" "${backups:?}" "${conf:?}" "${canary:?}"
backup() { # a real backup with bin/backup.sh, in the place where the container has it
  run env DOCKER_ENV_FILE="$conf" BACKUP_DIR="$backups" BACKUP_SQLITE_FILE="$T_DIR/app.sqlite" MEDIA_VOLUME_PATH="$T_DIR/media" MAIL_VOLUME_PATH="$T_DIR/mail" "$T_ROOT/bin/backup.sh"
  assert_rc 0 "control: a verified backup exists ($1)"
}

# ---- the keys are made elsewhere ----
run "$script" keygen "$T_DIR/acme.key"
assert_rc 0 'the operator makes the two keys'
public=$(sed -n 's/^BACKUP_PUBLIC_KEY=//p' "$T_OUT")
private=$(cat "$T_DIR/acme.key")
case "$public" in backup-public:*=) pass 'the line for the host holds the public key' ;; *) fail 'no public key printed' ;; esac
assert_not_contains "$T_OUT" "${private#*:}" 'the private key is not printed'
assert_eq -rw------- "$(ls -l "$T_DIR/acme.key" | cut -c1-10)" 'its file is private'
run "$script" keygen "$T_DIR/acme.key"
assert_rc 2 'an existing key is never overwritten'
assert_eq "$private" "$(cat "$T_DIR/acme.key")" 'and stays as it is'
# Two at the same time: the other one is ready first. Whoever read a public key here would have no private one for it.
STUB_MEANWHILE="[ -e $T_DIR/race.key ] || echo of-the-other-one > $T_DIR/race.key" run "$script" keygen "$T_DIR/race.key"
assert_rc 1 'a key file that appears meanwhile is not overwritten'
assert_eq of-the-other-one "$(cat "$T_DIR/race.key")" 'it stays as it is'
assert_not_contains "$T_OUT" BACKUP_PUBLIC_KEY 'and no public key is printed'
assert_contains "$T_ERR" 'race.key was not written' 'the message names the file'
assert_eq '' "$(ls -A "$T_DIR" | grep unfinished)" 'nothing of the second key stays'

# The disk loses its power or takes nothing more. The public key is the promise that the private one is kept, so it comes last.
cat > "$T_DIR/stubs/sync" <<SH
#!/bin/bash
[ "\${STUB_FULL_DISK:-0}" = 0 ] || case "\$2" in \$STUB_FULL_DISK) echo 'sync: Input/output error' >&2; exit 1 ;; esac
[ -e "$T_DIR/durable.key" ] && echo "\$* named" >> "$T_DIR/syncs" || echo "\$* unnamed" >> "$T_DIR/syncs"
SH
chmod +x "$T_DIR/stubs/sync"
run "$script" keygen "$T_DIR/durable.key"
assert_rc 0 'control: keygen with a disk that says what it takes'
assert_eq "-f $T_DIR/.unfinished-?????? unnamed|-f $T_DIR named" "$(sed -E 's/(unfinished-)[A-Za-z0-9]{6}/\1??????/' "$T_DIR/syncs" | paste -sd'|' -)" 'first the private key is on the disk, then its name'
for place in "$T_DIR/.unfinished-*" "$T_DIR"; do
  STUB_FULL_DISK=$place run "$script" keygen "$T_DIR/lost.key"
  assert_rc 1 "a disk that does not take the private key (${place##*/}) ends keygen"
  assert_not_contains "$T_OUT" BACKUP_PUBLIC_KEY 'and no public key is printed'
  rm -f "$T_DIR/lost.key"
done

# ---- opt-in ----
write_conf '' ''
host copy
assert_rc 2 'without BACKUP_TARGET there is nothing to do'
assert_contains "$T_ERR" 'BACKUP_TARGET is empty' 'and the command says so'

# ---- the whole way: backup, copy, loss of the original, restore ----
sum_of() { shasum -a 256 < "$1" | cut -d' ' -f1; }
php -r '$d=new SQLite3($argv[1]);$d->exec("CREATE TABLE doctrine_migration_versions(version TEXT);INSERT INTO doctrine_migration_versions VALUES(\"DoctrineMigrations\\\\Version1\");
CREATE TABLE operators(id INTEGER);INSERT INTO operators VALUES(1);CREATE TABLE settings(id INTEGER,site_name TEXT);INSERT INTO settings VALUES(1,\x27Site\x27);
CREATE TABLE app_user(id,version,registered_at,registration_expired,email,display_name,password_hash,profiles,status,prior_status,deactivated_from,locale,security_version,created_at,last_login_at,locale_chosen_at);
CREATE TABLE mail_intent(status TEXT);CREATE TABLE note(text TEXT)");$d->exec("INSERT INTO note VALUES(\"$argv[2]\")");' "$T_DIR/app.sqlite" "$canary"
head -c 3000000 /dev/urandom > "$T_DIR/media/private/uuid/original"
write_conf "$target" "$public"
export STUB_SCHEMA=1 # Synthetic transport fixture. backup-installation tests the release schema.
backup first
archive=$(ls "$backups"/acme-prod-backup-*.tar.gz)
host copy
assert_rc 1 'a share without the mark of the stack is refused'
assert_contains "$T_ERR" 'is not set up for acme-prod' 'and the message says so'
assert_not_contains "$T_ERR" 'must hold' 'without a line that somebody could write in a hurry'
assert_eq '' "$(ls -A "$target")" 'and nothing was written into it'
echo acme-dev > "$target/.backup-target"
host copy
assert_rc 1 'the target of another stack is refused'
# The mark comes from this share and from nowhere else: the other machine could put a link there that leads to a file of the host.
echo acme-prod > "$T_DIR/elsewhere"; ln -sf "$T_DIR/elsewhere" "$target/.backup-target"
host copy; assert_rc 1 'a link in the place of the mark is no mark'
assert_contains "$T_ERR" 'its file .backup-target is missing, a link or names another stack' 'and the message says so'
assert_eq .backup-target "$(ls -A "$target")" 'nothing was written'
away "$target/.backup-target"
echo acme-prod > "$target/.backup-target"
mkdir "$T_DIR/way"; ln -s "$target" "$T_DIR/way/share"; ln -s "$T_DIR" "$T_DIR/way/parent"
for link in "$T_DIR/way/share" "$T_DIR/way/parent/target"; do
  write_conf "$link" "$public"; host copy; assert_rc 1 "a target behind a link is refused (${link#"$T_DIR"/})"
  assert_contains "$T_ERR" 'BACKUP_TARGET must be the directory itself' 'and the message says what to write'
done
write_conf "$target" "$public"
# The share is not mounted, and somebody has written the mark into the empty mount point: every copy would lie on this host, beside the original.
mkdir "$T_DIR/docker-root"; export STUB_DOCKER_ROOT="$T_DIR/docker-root"
for disk in stack system docker media mail; do
  for command in copy check 'check --read'; do
    # shellcheck disable=SC2086
    STUB_DISK=$disk host $command
    assert_rc 1 "$command: a target on the file system of the $disk is refused, with the right mark in it"
    assert_contains "$T_ERR" "no share is mounted at $target" "$command: and the message says what is wrong"
    assert_contains "$T_ERR" 'Mount the share of the other machine first' "$command: and what to do"
  done
done
assert_eq .backup-target "$(ls -A "$target")" 'nothing was written there'
STUB_DOCKER_ROOT='' host copy
assert_rc 1 'when Docker does not say where its volumes are, nothing is copied'
assert_contains "$T_ERR" 'cannot see where Docker keeps its volumes' 'and the message says so'
unset STUB_DOCKER_ROOT
write_conf "$T_DIR/missing" "$public"; host copy
assert_rc 1 'a directory that is missing is refused'
assert_contains "$T_ERR" "there is no directory $T_DIR/missing, or it cannot be entered. Mount the share" 'with the same advice'
write_conf "$target" "$public"
printf '#!/bin/bash\ncase "$3" in %%d) exit 1 ;; esac\nexec %q "$@"\n' "$T_DIR/stubs/stat" > "$T_DIR/blind"; mkdir "$T_DIR/blind-stubs"; mv "$T_DIR/blind" "$T_DIR/blind-stubs/stat"; chmod +x "$T_DIR/blind-stubs/stat"
PATH="$T_DIR/blind-stubs:$PATH" host copy
assert_rc 1 'when nobody can tell on which file system it lies, nothing is copied'
assert_contains "$T_ERR" "cannot see on which file system $target lies" 'and the message says so'
: > "$T_DIR/calls"
host copy
assert_rc 0 'the backup is copied'
name=$(newest_copy)
assert_file "$target/$name" 'the copy is there'
assert_eq "$(basename "$archive")-$(sum_of "$target/$name" | cut -c1-16).sealed" "$name" 'its name is the one of the archive with the beginning of its own checksum'
assert_contains "$T_OUT" "bin/backup-copy.sh restore <directory of the copies>/$name --key - --sha256 $(sum_of "$target/$name") -- " 'the log has the line for a restore, so nobody has to type the name'
assert_contains "$T_OUT" "sha256 $(shasum -a 256 < "$target/$name" | cut -d' ' -f1)" 'the log names the checksum of the copy'
assert_contains "$T_OUT" "the copy $name is good, 0 hours old" 'and says that exactly this copy is a good one'
assert_eq "copy $name $(wc -c < "$target/$name" | tr -d ' ') $(sum_of "$target/$name") $(tail -c 1048576 "$target/$name" | shasum -a 256 | cut -d' ' -f1) $(sum_of "$archive") T $public whole|end" \
  "$(sed -E 's/ [0-9]{8}T[0-9]{6}Z backup/ T backup/' "$record" | paste -sd'|' -)" 'the host keeps a record of its own of what it has written'
assert_eq -rw------- "$(ls -l "$record" | cut -c1-10)" 'which is private'
only_finished 'copy'
tar -tzf "$archive" >/dev/null 2>&1 && pass 'control: tar opens the original' || fail 'tar cannot open the original'
tar -tzf "$target/$name" >/dev/null 2>&1 && fail 'tar opens the sealed copy without a key' || pass 'tar cannot unpack the sealed copy without a key'
grep -aqF "$canary" "$backups"/*.gz "$target/$name" && fail 'the canary is readable (or the archive is not compressed)' || pass 'the canary is not readable at the target'
gzip -dc "$archive" | grep -aqF "$canary" && pass 'control: the canary is in the original' || fail 'the canary is not in the original'
grep -qF "${private#*:}" "$T_DIR/calls" "$T_OUT" "$T_ERR" "$conf" "$target"/* && fail 'the private key leaked' || pass 'the host never saw the private key'
before=$(shasum "$target/$name")
STUB_FULL_DISK=$target host copy
assert_rc 1 'a copy that the other machine does not confirm is not taken for one'
assert_contains "$T_ERR" 'is in the record, but the other machine does not confirm it' 'and the message says so'
host copy
assert_rc 0 'the same backup again changes nothing'
assert_contains "$T_OUT" 'already at the target, unchanged' 'and says so'
assert_eq "$before" "$(shasum "$target/$name")" 'a finished copy is never written again'
mkdir "$T_DIR/original" "$T_DIR/again"
tar -xzf "$archive" -C "$T_DIR/original"
rm "$archive"
good_sum=$(sum_of "$target/$name")
run "$script" open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/opened.tar.gz"
assert_rc 0 'the copy opens with the private key after the original is lost'
assert_contains "$T_OUT" "sha256 $good_sum as expected" 'and is the one of the log'
tar -xzf "$T_DIR/opened.tar.gz" -C "$T_DIR/again"
run diff -r "$T_DIR/original" "$T_DIR/again"
assert_rc 0 'every file of the backup is back, database and media included'
assert_eq -rw------- "$(ls -l "$T_DIR/opened.tar.gz" | cut -c1-10)" 'the opened archive is private'
run "$script" restore "$target/$name" --key - --sha256 "$good_sum" -- --target acme-drill --newsletter-ledger archive-only < "$T_DIR/acme.key"
assert_rc 0 'the restore takes the key from standard input'
run cmp "$T_DIR/opened.tar.gz" "$T_DIR/restored.tar.gz"
assert_rc 0 'bin/restore.sh gets the archive'
assert_eq "--target acme-drill --newsletter-ledger archive-only" "$(tail -n +2 "$T_DIR/restore-arguments" | paste -sd' ' -)" 'and its options unchanged'
assert_eq drwx------ "$(cat "$T_DIR/restore-mode")" 'the plain archive lies in a private directory'
[ ! -e "$tree/docker-data/restore-work" ] && pass 'and is gone afterwards, with the folder that was made for it' || fail 'something of the restore stays'
STUB_RESTORE_RC=3 run "$script" restore "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" -- --target acme-drill
assert_rc 3 'the result of the restore is passed on'
[ ! -e "$tree/docker-data/restore-work" ] && pass 'also after a failed restore no plain archive remains' || fail 'something of the failed restore stays'
STUB_NO_SODIUM=1 run "$script" open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/no-php.tar.gz"
assert_rc 2 'without PHP and sodium the command names the other way'
assert_contains "$T_ERR" '--image' 'namely a PHP image'
# Somebody pastes the call and more lines after it: docker must not take them from the shell.
printf '%q --image php:8.5-fpm-alpine keygen %q\necho "the next line, after result $?"\n' "$script" "$T_DIR/pasted.key" | STUB_FORWARD=1 bash > "$T_OUT" 2> "$T_ERR"
assert_contains "$T_OUT" 'the next line, after result 0' 'a line after it on the same input still runs'
mkdir "$T_DIR/old-php"; printf '#!/bin/bash\n# the real PHP, which answers as 7.4\nset -- "${@//PHP_VERSION_ID/70433}"\nexec "%s" "$@"\n' "$real_php" > "$T_DIR/old-php/php"; chmod +x "$T_DIR/old-php/php"
PATH="$T_DIR/old-php:$PATH" run "$script" open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/no-php.tar.gz"
assert_rc 2 'nor does a PHP that is too old start'
assert_contains "$T_ERR" 'PHP 8 with sodium is missing here' 'and the message says which one it needs'
: > "$T_DIR/calls"
STUB_NO_SODIUM=1 run "$script" --image php:8.5-fpm-alpine open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/by-image.tar.gz"
assert_rc 0 'any PHP image opens the copy'
assert_contains "$T_DIR/calls" '--entrypoint php php:8.5-fpm-alpine bin/backup-seal.php open' 'the command inside is the one of this checkout'
assert_contains "$T_DIR/calls" 'run --rm -i --network none --log-driver none ' 'in a container without network, and Docker keeps no log of the archive'
STUB_NO_SODIUM=1 run "$script" --image php:8.5-fpm-alpine keygen "$T_DIR/image.key"
assert_eq "$(grep -c '^docker run' "$T_DIR/calls")" "$(grep -c '^docker run .* --log-driver none ' "$T_DIR/calls")" 'nor of a private key'

STUB_NO_SODIUM=1 STUB_DOWN=1 run "$script" --image php:8.5-fpm-alpine open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/no-docker.tar.gz"
assert_contains "$T_ERR" 'the encryption did not start' 'a container that does not start is said in words'

# ---- a copy that cannot be opened ----
open_refused() { # $1 copy, $2 key file, $3 text, $4 description, $5 the expected checksum, if there is one
  run "$script" open "$1" --key "$2" --sha256 "${5:-unknown}" --output "$T_DIR/refused.tar.gz"
  [ "$T_RC" -ne 0 ] && pass "$4" || fail "$4"
  assert_contains "$T_ERR" "$3" "$4: the reason is named"
  [ ! -e "$T_DIR/refused.tar.gz" ] && [ -z "$(ls -A "$T_DIR" | grep unfinished)" ] && pass "$4: nothing remains" || fail "$4: a part of the archive remains"
}
mkdir "$T_DIR/power"; : > "$T_DIR/power/.unfinished-AbCdEf"; mkdir -p "$tree/docker-data/restore-work/.copy-AbCdEf"
for command in keygen open restore; do
  case "$command" in keygen) run "$script" keygen "$T_DIR/power/key" ;; open) run "$script" open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/power/opened" ;;
    restore) run "$script" restore "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" -- --target acme-drill ;; esac
  assert_rc 0 "$command works beside what a power failure has left"
  assert_contains "$T_ERR" 'an interrupted run has left an opened backup or a private key here' "$command: and names it"
done
[ -e "$T_DIR/power/.unfinished-AbCdEf" ] && pass 'it is not removed: another run could be working on it' || fail 'the file of another run was removed'
rm -rf "$T_DIR/power" "$tree/docker-data/restore-work/.copy-AbCdEf"
run "$script" keygen "$T_DIR/other.key"
open_refused "$target/$name" "$T_DIR/other.key" 'the private key does not belong to this copy' 'another private key'
(umask 077; echo "$public" > "$T_DIR/public.key")
open_refused "$target/$name" "$T_DIR/public.key" 'backup-private:' 'the public key in the place of the private one'
chmod 644 "$T_DIR/other.key"; open_refused "$target/$name" "$T_DIR/other.key" 'chmod 600' 'a key file that others can read'
mkdir "$T_DIR/moved"
head -c 100000 "$target/$name" > "$T_DIR/moved/$name"
open_refused "$T_DIR/moved/$name" "$T_DIR/acme.key" 'damaged or incomplete' 'a copy that was cut off'
cp "$target/$name.sha256" "$T_DIR/moved/"
open_refused "$T_DIR/moved/$name" "$T_DIR/acme.key" 'damaged or incomplete' 'also beside its checksum file'
cp "$target/$name" "$T_DIR/moved/$name"; printf '%064d  %s\n' 7 "$name" > "$T_DIR/moved/$name.sha256"
open_refused "$T_DIR/moved/$name" "$T_DIR/acme.key" 'differs from its checksum file' 'a whole copy with the checksum of another one'
: > "$T_DIR/moved/$name.sha256"
open_refused "$T_DIR/moved/$name" "$T_DIR/acme.key" 'move the checksum file away and try again' 'a whole copy with an empty checksum file'
rm "$T_DIR/moved/$name.sha256"
run "$script" open "$T_DIR/moved/$name" --key "$T_DIR/acme.key" --sha256 unknown --output "$T_DIR/without-sum.tar.gz"
assert_rc 0 'and the advice works'
assert_contains "$T_ERR" 'nobody can tell whether somebody has exchanged the copy' 'without a checksum from a log the output says what nobody knows'
STUB_MEANWHILE="echo of-somebody-else > $T_DIR/race.tar.gz" run "$script" open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/race.tar.gz"
assert_rc 1 'an archive that appears meanwhile is not overwritten'
assert_eq of-somebody-else "$(cat "$T_DIR/race.tar.gz")" 'it stays as it is'
# Whoever holds the other machine and knows the public key exchanges the copy after it was read once. The checksum that is printed belongs to what was opened.
mkdir "$T_DIR/forged"; small_archive "$T_DIR/forged/${name%-*}" another-archive
"$real_php" "$tree/backend/bin/backup-seal.php" seal "$public" "$T_DIR/forged/${name%-*}" > "$T_DIR/forged/copy" 2>/dev/null
# It lies in the place of the good copy, with a checksum file that fits. Only the line in the log tells the two apart, and it has to be asked before anything runs.
cp "$T_DIR/forged/copy" "$T_DIR/moved/$name"; printf '%s  %s\n' "$(sum_of "$T_DIR/forged/copy")" "$name" > "$T_DIR/moved/$name.sha256"
mkdir "$T_DIR/not-restored"; mv "$T_DIR/restore-arguments" "$T_DIR/restored.tar.gz" "$T_DIR/not-restored/"
nothing_restored() { [ ! -e "$T_DIR/restore-arguments" ] && [ -z "$(ls -A "$tree/docker-data/restore-work" 2>/dev/null)" ] && pass "$1: bin/restore.sh was not started, and nothing opened remains" || fail "$1: the exchanged copy was restored"; }
run "$script" restore "$T_DIR/moved/$name" --key "$T_DIR/acme.key" -- --target acme-drill
assert_rc 2 'without an expected checksum nothing is restored'
nothing_restored 'without an expected checksum'
assert_contains "$T_ERR" '--sha256 <value>: the 64 characters after "sha256" in the line "backup-copy: wrote ..."' 'the message says where the value is'
assert_contains "$T_ERR" '--sha256 unknown: nobody has this line any more' 'and what to do without it'
run "$script" restore "$T_DIR/moved/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" -- --target acme-drill
assert_rc 1 'an exchanged copy is refused'
nothing_restored 'an exchanged copy'
assert_contains "$T_ERR" "this is not the copy that you expect: its sha256 is $(sum_of "$T_DIR/forged/copy")" 'the message names the checksum that it has'
open_refused "$T_DIR/moved/$name" "$T_DIR/acme.key" 'this is not the copy that you expect' 'open refuses it as well' "$good_sum"
run "$script" open "$T_DIR/moved/$name" --key "$T_DIR/acme.key" --output "$T_DIR/refused.tar.gz"; assert_rc 2 'and wants an answer too'
for wrong in "${good_sum%?}" "${good_sum%?}X" ''; do open_refused "$T_DIR/moved/$name" "$T_DIR/acme.key" 'the 64 characters' "a value that is no checksum (${#wrong} characters)" "${wrong:- }"; done
cp "$target/$name" "$T_DIR/moved/$name"
run "$script" open "$T_DIR/moved/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/by-log.tar.gz"
assert_rc 0 'the checksum of the log counts more than a file on the share that says something else'
mkdir "$T_DIR/linked"; ln -s "$target/$name" "$T_DIR/linked/$name"
open_refused "$T_DIR/linked/$name" "$T_DIR/acme.key" 'is a link' 'a link in the place of the copy'
mkdir "$T_DIR/noted"; cp "$target/$name" "$T_DIR/noted/"; ln -s "$target/$name.sha256" "$T_DIR/noted/$name.sha256"
open_refused "$T_DIR/noted/$name" "$T_DIR/acme.key" 'the checksum file of the copy is a link' 'a link in the place of its checksum file'
mkdir "$T_DIR/exchange"; cp "$target/$name.sha256" "$T_DIR/moved/"
for tool in cat shasum sha256sum perl; do
  printf '#!/bin/bash\n"%s" "$@"; rc=$?\ncase "%s:$*" in perl:*" head "*|cat:*.key) ;; *) cp "%s" "%s" ;; esac; exit "$rc"\n' "$(command -v "$tool" || echo /bin/false)" "$tool" "$T_DIR/forged/copy" "$T_DIR/moved/$name" > "$T_DIR/exchange/$tool"
done
chmod +x "$T_DIR/exchange/"*; command -v sha256sum > /dev/null || rm "$T_DIR/exchange/sha256sum"
PATH="$T_DIR/exchange:$PATH" run "$script" open "$T_DIR/moved/$name" --key "$T_DIR/acme.key" --sha256 unknown --output "$T_DIR/exchanged.tar.gz"
assert_rc 0 'a copy that is exchanged after it was read is opened as it was read'
assert_contains "$T_ERR" "sha256 $good_sum." 'the printed checksum is the one of the good copy'
run cmp "$T_DIR/forged/copy" "$T_DIR/moved/$name"; assert_rc 0 'control: it was exchanged'
run cmp "$T_DIR/opened.tar.gz" "$T_DIR/exchanged.tar.gz"; assert_rc 0 'and so is the archive'
for renamed in "acme-prod-backup-20300101T000000Z-sqlite.tar.gz-${good_sum:0:16}.sealed" "${name%-*}-0123456789abcdef.sealed"; do
  cp "$target/$name" "$T_DIR/moved/$renamed"
  open_refused "$T_DIR/moved/$renamed" "$T_DIR/acme.key" "has been renamed or exchanged: with this content its name is $name" 'an old copy under another name'
done
cp "$target/$name" "$T_DIR/moved/${name%-*}.sealed"; run "$script" open "$T_DIR/moved/${name%-*}.sealed" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/refused.tar.gz"
assert_rc 2 'a name without the digits is no name of a copy'

# ---- who else sees the private key ----
# The caller has exported each name that holds a secret here, and wants the shell to export all the others. Every program that the script starts notes its
# arguments and its environment.
. "$T_ROOT/bin/tests/fixtures/watched.sh"
watched "$T_DIR/watched" "$T_DIR/seen" perl php docker cat cut mktemp sed rm rmdir ln ls mkdir dirname basename readlink uname find sync head tail tr od date awk grep df mv stat shasum sha256sum flock cp test
exported() { run env SHELLOPTS=allexport key=outer copy_key=outer said=outer public=outer line=outer value=outer text=outer v=outer PATH="$T_DIR/watched:$PATH" "$script" "$@"; }
unseen() { # $1 description, $2 the private key, $3 so many programs at least
  [ "$(grep -c '^call ' "$T_DIR/seen")" -ge "$3" ] && pass "$1: control: the programs have noted what they got" || fail "$1: only $(grep -c '^call ' "$T_DIR/seen") calls"
  ! grep -qF -- "${2#*:}" "$T_DIR/seen" && pass "$1: none of them got the private key" || fail "$1: the private key is in the environment or the arguments of $(grep -c -F -- "${2#*:}" "$T_DIR/seen") programs"
  : > "$T_DIR/seen"
}
exported open "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" --output "$T_DIR/seen-1.tar.gz"; assert_rc 0 'open with a key file and exported names'; unseen 'open' "$private" 10
exported open "$target/$name" --key - --sha256 "$good_sum" --output "$T_DIR/seen-2.tar.gz" < "$T_DIR/acme.key"; assert_rc 0 'the same with standard input'; unseen 'open, standard input' "$private" 10
exported restore "$target/$name" --key "$T_DIR/acme.key" --sha256 "$good_sum" -- --target acme-drill; assert_rc 0 'restore as well'; unseen 'restore and what it starts' "$private" 12
exported keygen "$T_DIR/seen.key"; assert_rc 0 'and keygen'; unseen keygen "$(cat "$T_DIR/seen.key")" 5
write_conf "$target" "$private"
exported --env-file "$conf" copy; assert_rc 1 'the private key in the place of the public one is refused'; unseen 'copy with the wrong key' "$private" 5
write_conf "$target" "$public"

# ---- failures on the host: the last good copy stays, nothing unfinished remains ----
sleep 1
backup second
good=$(shasum "$target"/*.sealed)
failing() { # $1 text, $2 description; the variables of the case are set by the caller
  host copy
  assert_rc 1 "$2"
  assert_contains "$T_ERR" "$1" "$2: the reason is named"
  assert_eq "$good" "$(shasum "$target"/*.sealed)" "$2: the last good copy is unchanged and no other is there"
  only_finished "$2"
}
STUB_FREE=100 failing 'the target is full' 'a full target'
STUB_FREE=100 STUB_SHARE_NAME='//nas/my backup 5' failing '0 MiB free' 'a full target whose name holds blanks'
assert_contains "$T_ERR" 'MiB needed, 0 MiB free' 'the free space is the right column'
STUB_SEAL_FAIL=1 failing 'writing failed (is the target full?)' 'a target that fills up while it is written'
STUB_DAMAGE=1 host copy; assert_rc 1 'a file that was damaged on its way'
assert_contains "$T_ERR" 'differs from what was sent: its content is not what was written' 'the reason is named'
host check; assert_rc 0 'the last good copy still counts'; assert_not_contains "$T_ERR" 'files on the share that do not count' 'no damaged file has a final name'
only_finished damage; assert_eq "$good" "$(shasum "$target"/*.sealed)" 'the last good copy is unchanged'
STUB_DOWN=1 failing 'cannot be asked for its backups' 'a stack that does not run'
STUB_OLD_RELEASE=1 failing 'the encryption did not say what it has written, or the container belongs to another release than these scripts' 'a container of another release'
real_perl=$(command -v perl)
printf '#!/bin/bash\n%q "$@"; rc=$?; [ "$4" != store ] || exit 13; exit "$rc"\n' "$real_perl" > "$T_DIR/stubs/perl"; chmod +x "$T_DIR/stubs/perl"
failing 'the target did not take the whole copy' 'a share that reports only at the end that it is full'
away "$T_DIR/stubs/perl"
second=$(ls "$backups"/*.tar.gz | tail -n 1); cp -p "$second" "$T_DIR/second"; cp -p "$second.sha256" "$T_DIR/second.sha256"
printf x >> "$second"; failing 'the archive differs from its checksum file' 'an archive that is damaged on the host'
cp -p "$T_DIR/second" "$second"; away "$second.sha256"; failing 'has no checksum file that can be read' 'an archive without a checksum'
cp -p "$T_DIR/second.sha256" "$second.sha256"
chmod 500 "$target"; if [ "$(id -u)" -ne 0 ]; then failing 'cannot be written' 'a target that is read-only'; fi; chmod 700 "$target"
mv "$target/.backup-target" "$T_DIR/mark"; failing 'is not set up for acme-prod' 'another share in its place'; mv "$T_DIR/mark" "$target/.backup-target"
STUB_DISK=stack failing 'no share is mounted at' 'a share that is gone'
STUB_FULL_DISK=$target failing 'is written, but the other machine does not confirm it. It does not count and is removed' 'a share that does not confirm the new copy'
assert_not_contains "$T_OUT" 'backup-copy: wrote' 'and nothing says that there is a copy'
STUB_SEAL_WAITS="mv $target/.backup-target $T_DIR/mark" failing 'is not set up for acme-prod' 'a share that goes away while the copy is written'
mv "$T_DIR/mark" "$target/.backup-target"
# A failed migration has closed the site: its repair waits for the lock that an upload would hold.
note=$T_DIR/.deploy-maintenance
printf 'release x\nbackup y\nmigration z\nend\n' > "$note"; failing 'the site is closed after a failed migration' 'a closed site'; rm "$note"
: > "$T_DIR/.work-lock"
( exec 5< "$T_DIR/.work-lock"; flock -n 5; : > "$T_DIR/held"; sleep 2; printf 'release x\nbackup y\nmigration z\nend\n' > "$note" ) &
for wait in 1 2 3 4 5 6 7 8 9 10; do [ ! -e "$T_DIR/held" ] || break; sleep 0.2; done
failing 'the site is closed after a failed migration' 'a site that was closed while the copy waited for the deployment'
assert_contains "$T_OUT" 'waits up to 60 minutes' 'control: it did wait'
wait; rm "$note" "$T_DIR/held"
# Meanwhile somebody has changed the .env: what counts is what is there when the lock is free.
mkdir "$T_DIR/target-new"; echo acme-prod > "$T_DIR/target-new/.backup-target"
( exec 5< "$T_DIR/.work-lock"; flock -n 5; : > "$T_DIR/held"; sleep 2; write_conf "$T_DIR/target-new" "$public" ) &
for wait in 1 2 3 4 5 6 7 8 9 10; do [ ! -e "$T_DIR/held" ] || break; sleep 0.2; done
host copy; wait
assert_rc 0 'a target that was changed while the copy waited is taken'
assert_eq 1 "$(ls "$T_DIR/target-new" | grep -c '\.sealed$')" 'the copy is there'
assert_eq "$good" "$(shasum "$target"/*.sealed)" 'and not at the former one'
write_conf "$target" "$public"
write_conf "$target" "$private"; failing 'BACKUP_PUBLIC_KEY must hold the public key' 'the private key on the host'
assert_not_contains "$T_ERR" "${private#*:}" 'the refusal does not show it'
write_conf relative/dir "$public"; failing 'must be an absolute directory' 'a relative target'
write_conf "$target" "$public"
touch "$target/.unfinished-copy-0123456789abcdef0123456789abcdef"
# Other files on the share belong to somebody, also with a name that looks a little like one of the script.
mkdir "$target/.unfinished-copy-fedcba9876543210fedcba9876543210"
for file in .unfinished-copy-notes.txt .unfinished-copy-0123456789ABCDEF0123456789ABCDE .unfinished-copy-0123456789abcdef0123456789abcdef.txt acme-prod-backup-notes.txt; do echo 'of somebody' > "$target/$file"; done
others() { (cd "$target" && LC_ALL=C ls -Ad .unfinished-copy-* acme-prod-backup-notes.txt | grep -vx '.unfinished-copy-0123456789abcdef0123456789abcdef' | paste -sd' ' -); }
before=$(others)
cat > "$T_DIR/stubs/dd" <<SH
#!/bin/bash
echo "\$*" >> "$T_DIR/dd-calls"
exec "$(PATH=${PATH#*:} command -v dd)" "\$@"
SH
chmod +x "$T_DIR/stubs/dd"; hash -r
: > "$T_DIR/seen"
STUB_FREE=9000000 STUB_SHARE_NAME='//nas/my backup' PATH="$T_DIR/watched:$PATH" host copy 6< "$conf" 7< "$conf" 8< "$conf" 9< "$conf"; hash -r
assert_rc 0 'the next copy succeeds, also with a blank in the name of the share'
# A program that hangs on the share for ever must not keep a lock: not the one of the stack (5), not the one of a deployment (9), and none of the others.
for lock in 5 6 7 8 9; do assert_contains "$T_DIR/seen" "lock $lock docker exec" "control: descriptor $lock is open in the script"; done
assert_contains "$T_DIR/seen" 'call sync -f' 'control: the share is asked'
assert_eq '' "$(grep '^lock ' "$T_DIR/seen" | grep -F "$target")" 'no program that works on the share holds one of them'
assert_eq "$before" "$(others)" 'whatever is not from the script stays, also with a similar name'
[ ! -e "$target/.unfinished-copy-0123456789abcdef0123456789abcdef" ] && pass 'the file of the interrupted run is gone' || fail 'the file of the interrupted run stays'
away "$target"/.unfinished-copy-* "$target/acme-prod-backup-notes.txt"
assert_eq 2 "$(copies)" 'both copies are there: nothing is deleted at the target'
assert_contains "$T_DIR/dd-calls" 'iflag=nocache' 'what is read back does not come from the memory of the host, where the system can do that'
: > "$T_DIR/dd-calls"; host check --read
assert_contains "$T_DIR/dd-calls" 'iflag=nocache' 'nor does the reading check'
away "$T_DIR/stubs/dd"
only_finished 'the remains of an interrupted run'

# ---- a damaged copy at the target, while the archive is still on the host ----
last=$target/$(newest_copy); cp "$last" "$T_DIR/whole"; size=$(wc -c < "$last" | tr -d ' ')
repaired() { # $1 description, $2 what the message says
  local former=$last sum
  sum=$(sum_of "$last")
  host copy; last=$target/$(newest_copy)
  assert_rc 0 "$1: a new copy is written"
  assert_contains "$T_ERR" "Warning: $(basename "$former") does not count any more: $2. It stays as it is" "$1: with the reason"
  [ "$last" != "$former" ] && pass "$1: beside the former one" || fail "$1: under the same name"
  assert_eq "$sum" "$(sum_of "$former")" "$1: which nobody has touched"
  host check --read; assert_rc 0 "$1: every byte of the newest copy is right again"
  assert_contains "$T_ERR" "files on the share that do not count: 1, the last one $(basename "$former")" "$1: and the check names the former one"
  only_finished "$1"; only_newest
}
head -c "$((size - 1000))" "$T_DIR/whole" > "$last"
host check; assert_rc 1 'a copy that lost its end does not count as fresh'
repaired 'a copy that lost its end' 'it does not have the size that was written'
{ head -c 1500000 "$last"; printf 'XXXX'; tail -c "+1500005" "$last"; } > "$T_DIR/changed"; cat "$T_DIR/changed" > "$last"
host check; assert_rc 0 'control: a change in the middle is not seen by the quick check'
host check --read; assert_rc 1 'the reading check finds it'
assert_contains "$T_ERR" 'is damaged: its content is not what was written' 'and says so'
repaired 'a copy with a change in the middle' 'its content is not what was written'

# ---- two copies at the same time ----
away "$last" "$last.sha256"
for call in 1 2; do ( STUB_SEAL_WAITS='sleep 2' "$script" --env-file "$conf" copy > "$T_DIR/call$call" 2>&1; echo "result $?" >> "$T_DIR/call$call" ) & done
wait; last=$target/$(newest_copy)
assert_eq 'result 0 result 0' "$(cat "$T_DIR/call1" "$T_DIR/call2" | grep '^result' | paste -sd' ' -)" 'two copies of one archive at the same time both end well'
assert_eq 1 "$(cat "$T_DIR/call1" "$T_DIR/call2" | grep -c 'waits up to 60 minutes')" 'one waits for the other'
assert_eq 1 "$(cat "$T_DIR/call1" "$T_DIR/call2" | grep -c 'already at the target, unchanged')" 'and finds the copy complete'
host check --read; assert_rc 0 'the copy and its checksum are of the same run'
run "$script" open "$last" --key "$T_DIR/acme.key" --sha256 "$(sum_of "$last")" --output "$T_DIR/opened-again.tar.gz"
assert_rc 0 'and it opens'

# ---- the machine with the copies puts links in the way ----
# Whoever has taken it over must not reach a file of the host: root writes there.
mkdir "$T_DIR/outside"; echo untouched > "$T_DIR/outside/file"
outside() { assert_eq 'file untouched' "$(ls -A "$T_DIR/outside" | tr '\n' ' ')$(cat "$T_DIR/outside/file")" "$1: nothing outside the target is written"; }
away "$last" "$last.sha256"
ln -s "$T_DIR/outside/file" "$last"; ln -s "$T_DIR/outside" "$last.sha256"
host copy; assert_rc 0 'with links in the place of a copy and of its checksum a new one is written'
assert_contains "$T_ERR" 'does not count any more: it is no file' 'and the message says why'
outside 'links under the names of a copy'
[ -L "$last" ] && [ -L "$last.sha256" ] && pass 'both links stay as they are' || fail 'a link was changed'
rm "$last" "$last.sha256"; last=$target/$(newest_copy)
host check --read; assert_rc 0 'and the new copy is whole'
away "$last" "$last.sha256"
export STUB_SEAL_WAITS="for name in $target/.unfinished-copy-*; do ln -sf $T_DIR/outside/file \"\$name\"; done"
host copy
unset STUB_SEAL_WAITS
assert_rc 1 'a link that appears in the middle of the copy ends it'
outside 'a link in the middle of the copy'
# Even a name that somebody guesses is refused when something lies there.
printf '#!/bin/bash\necho " 00 11 22 33 44 55 66 77 88 99 aa bb cc dd ee ff"\n' > "$T_DIR/stubs/od"
cat > "$T_DIR/stubs/df" <<SH
#!/bin/bash
ln -s "$T_DIR/outside/file" "$target/.unfinished-copy-00112233445566778899aabbccddeeff"
exec /bin/df "\$@"
SH
chmod +x "$T_DIR/stubs/od" "$T_DIR/stubs/df"
host copy
assert_rc 1 'the copy opens no name that exists already'
assert_contains "$T_ERR" 'the target takes no new file' 'and says so'
outside 'a link under the guessed name'
away "$T_DIR/stubs/od" "$T_DIR/stubs/df"
host copy; assert_rc 0 'control: without the link it succeeds'; last=$target/$(newest_copy)
# A pipe in the place of a file would hold up a deployment for ever.
patient() { run perl -e 'alarm 20; exec @ARGV' "$script" --env-file "$conf" "$@"; [ "$T_RC" -ne 142 ] || fail 'it hangs'; }
mv "$last.sha256" "$T_DIR/its-sum"; mkfifo "$last.sha256"
patient check; assert_rc 0 'a pipe in the place of the checksum file says nothing: the host does not read it'
rm "$last.sha256"; mv "$T_DIR/its-sum" "$last.sha256"
away "$last"; mkfifo "$last"
patient check; assert_rc 1 'a pipe in the place of the copy is no copy'
patient copy; assert_rc 0 'the next copy is written beside it'
rm "$last"; last=$target/$(newest_copy); host check --read; assert_rc 0 'and is whole'
mv "$target/.backup-target" "$T_DIR/mark"; mkfifo "$target/.backup-target"
patient check; assert_rc 1 'a pipe in the place of the mark is no mark'
rm "$target/.backup-target"; mv "$T_DIR/mark" "$target/.backup-target"

# ---- a clock that was wrong when a backup was made ----
future=$backups/acme-prod-backup-20990101T000000Z-sqlite.tar.gz
cp "$second" "$future"; cp "$second.sha256" "$future.sha256"
host copy; assert_rc 0 'an archive from the future does not hide the ones of today'
assert_contains "$T_ERR" "$(basename "$future") lies in the future and does not count" 'it is named'
assert_not_contains "$T_OUT" 20990101 'and not copied'
away "$future" "$future.sha256"

# ---- a damaged list of erasures: the copy is made, and the failure reaches whoever watches the timer ----
line='{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-9000-000000000001","state":"pending"}'
(umask 077; printf '%s\n%s' "$line" "${line%??????}" > "$T_DIR/mail/deletions.jsonl")
sleep 1; backup 'with a damaged list'
before=$(copies)
host copy
assert_rc 1 'the copy of a backup with a damaged list reports a failure'
assert_contains "$T_OUT" 'backup-copy: wrote ' 'after it was made'
assert_eq "$((before + 1))" "$(copies)" 'and has its name'
assert_contains "$T_ERR" 'a list of erasures in it is damaged: mail/deletions.jsonl' 'the list is named'
for command in check 'check --read' copy; do
  # shellcheck disable=SC2086
  host $command; assert_rc 1 "$command: fails as well, as long as this copy is the newest"
  assert_contains "$T_ERR" 'Repair the list, then make a new backup and a new copy' "$command: and says what to do"
done
# The word beside the archive is for a person. It can be missing: a later backup writes this file anew when it is gone, and a full disk can cut it.
newest_archive=$(ls "$backups"/*.tar.gz | tail -n 1); cp -p "$newest_archive.sha256" "$T_DIR/noted-sum"; assert_contains "$T_DIR/noted-sum" '# damaged mail/deletions.jsonl' 'control: the backup has written the word'
for kind in anew cut wrong; do
  case "$kind" in anew) grep -v '^# damaged' "$T_DIR/noted-sum" ;; cut) head -n 1 "$T_DIR/noted-sum" ;; wrong) sed 's|^# damaged.*|# damaged mail/account-erasures.jsonl|' "$T_DIR/noted-sum" ;; esac > "$newest_archive.sha256"
  away "$target/$(basename "$newest_archive")"-*
  host copy; assert_rc 1 "a checksum file beside the archive that is $kind changes nothing"
  assert_contains "$T_ERR" 'a list of erasures in it is damaged: mail/deletions.jsonl.' "$kind: the list comes out of the archive"
  assert_eq "$(basename "$newest_archive")" "$(newest_copy | sed 's/-[0-9a-f]*[.]sealed$//')" "$kind: control: the copy is in the record"
done
run "$real_php" "$T_ROOT/backend/bin/mail-lock.php" "$T_DIR/mail" --repair-list deletions.jsonl "$T_DIR/former-list"
assert_rc 0 'the list is repaired'
sleep 1; backup 'after the repair'
newest_archive=$(ls "$backups"/*.tar.gz | tail -n 1); echo '# damaged mail/deletions.jsonl' >> "$newest_archive.sha256" # a wrong word stops nothing either
before=$(copies)
for answer in fails odd; do
  STUB_LIST_CHECK=$answer host copy; assert_rc 1 "a list about which the application says nothing that is known ($answer) is no whole one"
  assert_contains "$T_ERR" 'nobody could judge the list mail/deletions.jsonl in the archive' "$answer: the message says so"
  assert_eq "$before" "$(copies)" "$answer: and there is no copy of it"
done
host copy; assert_rc 0 'the next copy is a good one'
host check --read; assert_rc 0 'and the check is content'

# ---- the age of the newest copy ----
digits=$(printf 'content' | shasum -a 256 | cut -c1-16) # of the small copies here
stamp() { php -r 'echo gmdate("Ymd\THis\Z", time() - 3600 * (int) $argv[1]);' -- "$1"; } # $1 hours ago
aged() { # $1 hours: a target whose only copy is that old, $2 further seconds
  local name
  name="acme-prod-backup-$(php -r 'echo gmdate("Ymd\THis\Z", time() - 3600 * (int) $argv[1] - (int) $argv[2]);' -- "$1" "${2:-0}")-sqlite.tar.gz-$digits.sealed"
  rm -rf "${T_DIR:?}/aged" "$record"; mkdir "$T_DIR/aged"
  echo acme-prod > "$T_DIR/aged/.backup-target"
  placed "$T_DIR/aged/$name"
}
placed() { # $1 path: a small copy that this host has made
  local sum
  printf 'content' > "$1"; sum=$(printf 'content' | shasum -a 256 | cut -d' ' -f1)
  printf '%s  %s\n' "$sum" "$(basename "$1")" > "$1.sha256"
  { [ ! -e "$record" ] || grep '^copy ' "$record"; echo "copy $(basename "$1") 7 $sum $sum $sum 20260101T000000Z $public whole"; echo end; } > "$T_DIR/lines"
  (umask 077; cat "$T_DIR/lines" > "$record"; echo "schema $sum $sum" > "$T_DIR/.backup-ready")
}
write_conf "$T_DIR/aged" "$public"
# The limit is one of seconds: whole hours would let a copy of 26 hours and 59 minutes pass.
aged 26 -30; host check; assert_rc 0 'a copy of almost 26 hours is young enough without a setting'
assert_contains "$T_OUT" ', 25 hours and 59 minutes old' 'the age is printed'
for over in 30 90 3540; do
  aged 26 "$over"; host check; assert_rc 1 "a copy of 26 hours and $over seconds is too old"
done
assert_contains "$T_ERR" 'is 26 hours and 59 minutes old, more than 26 hours' 'the message holds the minutes'
aged 27; host check; assert_rc 1 'a copy of 27 hours is too old'
assert_contains "$T_ERR" 'is 27 hours old, more than 26' 'the message holds both numbers'
touch "$T_DIR/aged"/*; host check; assert_rc 1 'the time in the name counts, not the time of the file'
for hours in 1000 9000 30000; do aged "$hours"; host check; assert_contains "$T_ERR" "is $hours hours old" "the calendar holds over months and leap years ($hours hours)"; done
write_conf "$T_DIR/aged" "$public" BACKUP_MAX_AGE_HOURS=200
aged 190; host check; assert_rc 0 'BACKUP_MAX_AGE_HOURS widens the limit'
write_conf "$T_DIR/aged" "$public" BACKUP_MAX_AGE_HOURS=soon
host check; assert_rc 1 'a limit that is no number is refused'
write_conf "$T_DIR/aged" "$public"
# The clock was wrong once. Its copy would be the newest for ever, hide every later one and stop every deployment of production.
aged -5; host check; assert_rc 1 'a copy from the future is no good one'
assert_contains "$T_ERR" 'lies in the future: the clock was wrong when it was made' 'and the message says why'
# The clocks of two machines may differ by a few minutes, and by no more.
aged 0 -270; host check; assert_rc 0 'a copy from four and a half minutes in the future counts'
assert_contains "$T_OUT" ', 0 hours old' 'as one of now'
for ahead in 330 3500 5400; do
  aged 0 "-$ahead"; host check; assert_rc 1 "a copy from $ahead seconds in the future does not count"
done
aged -5; placed "$T_DIR/aged/acme-prod-backup-$(stamp 2)-sqlite.tar.gz-$digits.sealed"
host check; assert_rc 0 'the one of today, which was made after it, counts'
assert_contains "$T_OUT" ', 2 hours old' 'with its age'
aged 1; printf 'cont' > "$(ls "$T_DIR/aged"/*.sealed)"; host check; assert_rc 1 'a copy that was cut off is found without reading it'
assert_contains "$T_ERR" 'it does not have the size that was written' 'and the message says so'
aged 1; rm "$T_DIR/aged"/*.sealed; host check; assert_rc 1 'a copy that is gone'
assert_contains "$T_ERR" 'is not on the share any more' 'is said as such'
aged 1; printf 'conten\0' > "$(ls "$T_DIR/aged"/*.sealed)"; host check; assert_rc 1 'zeros at the end of a copy with the right size are found as well'
assert_contains "$T_ERR" 'its content is not what was written' 'and the message says so'
aged 1; : > "$T_DIR/aged/acme-dev-backup-$(stamp 0)-sqlite.tar.gz.sealed"
host check --read; assert_rc 0 'the copies of another stack do not count'

# ---- the host believes its own record, and nothing that lies on the share ----
fitting() { printf '%s  %s\n# bytes %s\n# end %s\n' "$(sum_of "$1")" "$(basename "$1")" "$(wc -c < "$1" | tr -d ' ')" "$(tail -c 1048576 "$1" | shasum -a 256 | cut -d' ' -f1)" > "$1.sha256"; } # a checksum file that agrees with everything
aged 1; only=$(basename "$(ls "$T_DIR"/aged/*.sealed)"); printf 'rubbish' > "$T_DIR/aged/$only"; fitting "$T_DIR/aged/$only"
for command in check 'check --read'; do
  # shellcheck disable=SC2086
  host $command; assert_rc 1 "$command: rubbish of the same size with a checksum file that fits is no copy"
  assert_contains "$T_ERR" 'its content is not what was written' "$command: and the message says so"
done
ahead() { php -r 'echo gmdate("Ymd\THis\Z", time() + 120);'; }
aged 1; only=$(basename "$(ls "$T_DIR"/aged/*.sealed)"); foreign="acme-prod-backup-$(ahead)-sqlite.tar.gz-$digits.sealed"; printf x > "$T_DIR/aged/$foreign"; fitting "$T_DIR/aged/$foreign"
ln -s "$T_DIR/app.sqlite" "$T_DIR/aged/acme-prod-backup-20200101T000000Z-sqlite.tar.gz.sealed"
host check; assert_rc 0 'a foreign file with a newer name does not take the place of the newest copy'
assert_contains "$T_OUT" "the newest copy $only is good" 'the one that this host has made is judged'
assert_contains "$T_ERR" "Notice: files on the share that do not count: 2, the last one $foreign." 'and the foreign ones are named in one sentence'
aged 1; echo '# damaged mail/deletions.jsonl' >> "$(ls "$T_DIR"/aged/*.sha256)"; host check; assert_rc 0 'nor does a word in the checksum file on the share stop the host'
aged 1; rm "$T_DIR"/aged/*.sha256; host check --read; assert_rc 0 'also without this file the host knows what it has written'
# A file that is endless, in the place of the copy: nothing is read that this host has not written.
aged 1; only=$(basename "$(ls "$T_DIR"/aged/*.sealed)"); perl -e 'truncate $ARGV[0], 2 ** 39 or die' "$T_DIR/aged/$only"
printf '%064d  %s\n# bytes 549755813888\n# end %s\n' 7 "$only" "$(head -c 1048576 /dev/zero | shasum -a 256 | cut -d' ' -f1)" > "$T_DIR/aged/$only.sha256" # it seems to fit until all of it was read
patient check --read; assert_rc 1 'a file of 512 GiB in its place is refused at once'
assert_contains "$T_ERR" 'it does not have the size that was written' 'because of its size'

# ---- the record is damaged, or there is none ----
write_conf "$target" "$public"; rm -f "$record"
sleep 1; backup 'for the record'; rm -f "$target"/*
echo acme-prod > "$target/.backup-target"
host copy; assert_rc 0 'a new record begins'
newest=$(newest_copy)
cp -p "$record" "$T_DIR/record"
for kind in empty cut short doubled twice; do
  case "$kind" in
    empty) : > "$record" ;; cut) head -c 60 "$T_DIR/record" > "$record" ;; short) sed '$d' "$T_DIR/record" > "$record" ;; doubled) cat "$T_DIR/record" "$T_DIR/record" > "$record" ;;
    twice) { sed '$d' "$T_DIR/record"; cat "$T_DIR/record"; } > "$record" ;;
  esac
  host check; assert_rc 1 "a record that is damaged ($kind): no copy counts"
  assert_contains "$T_ERR" 'is cut or damaged' "$kind: the message names it"
  assert_contains "$T_ERR" 'this host has made no copy of acme-prod yet. Make one: bin/backup-copy.sh copy' "$kind: and what to do"
  host copy; assert_rc 0 "$kind: the next copy counts again"
  assert_contains "$T_ERR" "files on the share that do not count: 1, the last one $newest" "$kind: the one that is there is named"
  assert_file "$target/$newest" "$kind: and stays"
  host check --read; assert_rc 0 "$kind: and the check is content with the new one"
  [ -e "$record.damaged" ] && pass "$kind: the damaged record is kept" || fail "$kind: the damaged record is gone"
  only_newest; away "$record.damaged"; newest=$(newest_copy)
done
# A record that cannot be read just now is not a damaged one: nothing is put aside, and it is still there when the disk answers again.
cp -p "$record" "$T_DIR/record"; before=$(ls -A "$target")
for tool in cat awk; do
  printf '#!/bin/bash\ncase "%s $*" in "cat %s"|awk*"function sum("*) echo "Input/output error" >&2; exit 2 ;; esac\nexec "%s" "$@"\n' "$tool" "$record" "$(command -v "$tool")" > "$T_DIR/stubs/$tool"; chmod +x "$T_DIR/stubs/$tool"; hash -r
  for command in copy check; do
    host "$command"; assert_rc 1 "$command: a record that cannot be looked through ($tool fails) ends it"
    assert_contains "$T_ERR" 'the record of the copies, cannot be' "$command, $tool: the message says so"
  done
  away "$T_DIR/stubs/$tool"
  run cmp "$T_DIR/record" "$record"; assert_rc 0 "$tool: the record stays as it is"
  [ ! -e "$record.damaged" ] && assert_eq "$before" "$(ls -A "$target")" "$tool: nothing is put aside, and no copy is written" || fail "$tool: the record was put aside"
done
host check; assert_rc 0 'and it counts again'
# Three years of copies. A record of this length takes no time, and a damaged line is found wherever it stands: also when a broken pipe is no signal, as in a
# deployment, and a program that has seen enough does not read the rest.
long() { awk -v key="$public" 'BEGIN { sum = sprintf("%064d", 7); for (i = 1; i <= 1000; i++) printf "copy acme-prod-backup-%08dT000000Z-sqlite.tar.gz-0000000000000000.sealed 7 %s %s %s 20200101T000000Z %s whole\n", 20000000 + i, sum, sum, sum, key }'; cat "$T_DIR/record"; }
(umask 077; long > "$record")
patient check; assert_rc 0 'the newest of 1001 copies is found and judged in a few seconds'
patient copy; assert_rc 0 'and copied again'; assert_contains "$T_OUT" 'already at the target, unchanged' 'as the one that is there'
mkdir "$T_DIR/early"; printf '#!/bin/bash\n[ "$1" = -Ev ] || exec "%s" "$@"\nwhile IFS= read -r line; do [[ "$line" =~ $2 ]] || exit 0; done; exit 1\n' "$(type -P grep)" > "$T_DIR/early/grep"; chmod +x "$T_DIR/early/grep"
for line in 1 500; do
  (umask 077; long | sed "${line}s/ whole\$/ whol/" > "$record")
  PATH="$T_DIR/early:$PATH" run bash -c 'trap "" PIPE; exec "$@"' bash "$script" --env-file "$conf" check; assert_rc 1 "line $line of 1001 is damaged: no copy counts"
  assert_contains "$T_ERR" 'is cut or damaged' "line $line: the message says so"
done
for change in 's/ 7 / x /' 's/gz-0000/gz-0001/' 's/gz-0000/gz-000/' 's/ 00000000/ [0000000/2' 's/^copy /copy  /' 's/T000000Z-/T00000Z-/' 's/ 20200101T/ 2020010T/' 's/=  *whole$/ whole/' 's/ whole$/ damaged/' 's/ whole$/ whole mail\/deletions.jsonl/' 's/ whole$/ damaged mail\/x/'; do
  (umask 077; long | sed "2$change" > "$record")
  host check; assert_contains "$T_ERR" 'is cut or damaged' "a line with another form is found: $change"
done
(umask 077; long | sed '2s/ whole$/ damaged mail\/deletions.jsonl mail\/account-erasures.jsonl/' > "$record")
host check; assert_rc 0 'control: a line about a damaged list is a good line'
cp -p "$T_DIR/record" "$record"
away "$record"; ln -s "$T_DIR/record" "$record"
for command in check copy; do host "$command"; assert_rc 1 "$command: a link in the place of the record is refused"; assert_contains "$T_ERR" 'it is a link or of another kind' "$command: with the reason"; done
rm "$record"
# A new server, or a share that was filled before: the older ones are named, and the next backup makes one that counts.
host check; assert_rc 1 'without a record nothing on the share counts'
assert_contains "$T_ERR" 'are not in the record of this host' 'and the output says why'
STUB_FULL_DISK="$record.next" host copy
assert_rc 1 'a copy that does not get into the record is not a good one'
assert_contains "$T_ERR" "$record does not take it, so it does not count" 'and the message says why'
assert_not_contains "$T_OUT" 'backup-copy: wrote' 'before the log says that there is a copy'
host copy; assert_rc 0 'the next one succeeds'
host check; assert_rc 0 'and counts'
only_newest; newest=$(newest_copy)
write_conf "$T_DIR/aged" "$public"; host check; assert_rc 1 'a copy on the former share does not count for a new one'
write_conf "$target" "$public"

# ---- the share exchanges a file between the look at it and the opening ----
# The stand-ins act after the last look at the name and before the file is opened: once a link to the same bytes, once a pipe, which would never end.
last=$target/$newest; cp "$last" "$T_DIR/outside/same"; mkdir "$T_DIR/swift"
cat > "$T_DIR/swift/exchange" <<'SH'
#!/bin/bash
# exchange <before|after> <real tool> <arguments of the call>
when=$1 real=$2; shift 2; hit=''
case " $* " in *'/share.pl '*' read '*) ;; *'/share.pl '*) exec "$real" "$@" ;; esac
for word in "$@"; do case "$word" in *$EXCHANGE_NAME) hit=$word ;; esac; done
act() { [ -n "$hit" ] && [ ! -e "$EXCHANGE_DONE" ] || return 0; : > "$EXCHANGE_DONE"
  for file in "$EXCHANGE_IN"/$EXCHANGE_NAME; do rm -f "$file"; if [ "$EXCHANGE_KIND" = link ]; then ln -s "$EXCHANGE_SAME" "$file"; else mkfifo "$file"; fi; done; }
[ "$when" = after ] || act
"$real" "$@"; rc=$?
[ "$when" = before ] || act
exit "$rc"
SH
for tool in perl:before stat:after dd:after; do printf '#!/bin/bash\nexec "%s/swift/exchange" %s "%s" "$@"\n' "$T_DIR" "${tool#*:}" "$(command -v "${tool%:*}")" > "$T_DIR/swift/${tool%:*}"; done
chmod +x "$T_DIR"/swift/*
export EXCHANGE_IN="$target" EXCHANGE_SAME="$T_DIR/outside/same" EXCHANGE_DONE="$T_DIR/exchanged"
for kind in link pipe; do
  for command in check 'check --read'; do
    rm -f "$EXCHANGE_DONE"
    # shellcheck disable=SC2086
    EXCHANGE_KIND=$kind EXCHANGE_NAME="*${newest#acme-prod}" PATH="$T_DIR/swift:$PATH" patient $command
    assert_file "$EXCHANGE_DONE" "control: $command, the copy is exchanged for a $kind"
    assert_rc 1 "$command: a $kind that appears after the look is not read"
    rm "$last"; cp "$T_DIR/outside/same" "$last"
  done
  away "$last"; rm -f "$EXCHANGE_DONE"
  EXCHANGE_KIND=$kind EXCHANGE_NAME='.unfinished-copy-*' PATH="$T_DIR/swift:$PATH" patient copy
  assert_file "$EXCHANGE_DONE" "control: the unfinished copy is exchanged for a $kind before it is read back"
  assert_rc 1 "a $kind in the place of the unfinished copy is not read back"
  only_finished "a $kind in the place of the unfinished copy"
  cp "$T_DIR/outside/same" "$last"
done
rm "$T_DIR/outside/same"; outside 'the exchanges'

# ---- the share changes a copy when it gets its name ----
# Damage outside the tail before the full read, or in the tail after the rename.
[ "$(wc -c < "$last")" -gt 2000000 ] && pass 'the copy is larger than the last MiB' || fail 'the copy is too small'
late_change "$T_DIR/late" "$T_DIR/changes"; only_newest; away "$last" "$last.sha256"
for LATE in before after; do
  export LATE; rm -f "$T_DIR/changes"; cp -p "$record" "$T_DIR/record"
  PATH="$T_DIR/late:$PATH" host copy
  assert_eq "$LATE" "$(cat "$T_DIR/changes")" "control: a byte is changed $LATE the copy gets its name"
  assert_rc 1 "$LATE: such a copy is no good one"
  assert_contains "$T_ERR" 'differs from what was sent' "$LATE: the message says so"
  assert_eq .backup-target "$(ls -A "$target")" "$LATE: no copy or checksum remains"
  assert_not_contains "$T_OUT" 'backup-copy: wrote' "$LATE: and nothing says that there is a copy"
  run cmp "$T_DIR/record" "$record"; assert_rc 0 "$LATE: the record has no line for it"
  host check; assert_rc 1 "$LATE: the quick check finds no copy either"
  host copy; assert_rc 0 "$LATE: the next copy counts"
  host check --read; assert_rc 0 "$LATE: with every byte"
  only_newest; away "$target"/*.sealed*
done
host copy; last=$target/$(newest_copy); printf X | dd of="$last" bs=1 count=1 conv=notrunc 2>/dev/null
host check; assert_rc 0 'control: the quick check does not see the first byte'
repaired 'a copy that is there already is read in full before it is taken again' 'its content is not what was written'
# A line that is too slow is no sign of a change. If each attempt left a file, the share would be full one day.
away "$last" "$last.sha256"; rm -f "$T_DIR/changes"
for turn in first second third; do
  LATE=unread PATH="$T_DIR/late:$PATH" host copy; assert_rc 1 "a copy that cannot be read back in time, the $turn attempt"
  assert_contains "$T_ERR" 'cannot be read back' "$turn: the message says so"
done
assert_eq 3 "$(grep -c unread "$T_DIR/changes")" 'control: each of them was written and got its name'
assert_eq .backup-target "$(ls -A "$target")" 'none of them has left a file'
rm -f "$T_DIR/changes"; LATE=stuck PATH="$T_DIR/late:$PATH" host copy; assert_rc 1 'a copy that does not get its name'; assert_file "$T_DIR/changes" 'control: the second rename has failed'
assert_eq .backup-target "$(ls -A "$target")" 'leaves no checksum file alone'
# Somebody stops the script while all of the copy is read back, which is half of the time that it takes.
rm -f "$T_DIR/changes"; cp -p "$record" "$T_DIR/record"
( export LATE=slow; PATH="$T_DIR/late:$PATH" exec "$script" --env-file "$conf" copy > "$T_DIR/call1" 2>&1 ) & pid=$!
for wait in $(seq 1 60); do [ ! -e "$T_DIR/changes" ] || break; sleep 0.2; done
kill -TERM "$pid"; wait "$pid"; assert_eq 130 $? 'a stop while the copy is read back ends it'
assert_file "$T_DIR/changes" 'control: it was being read'
assert_eq .backup-target "$(ls -A "$target")" 'and leaves nothing on the share'
run cmp "$T_DIR/record" "$record"; assert_rc 0 'nor in the record'
host copy; assert_rc 0 'and with more time it works'; assert_not_contains "$T_ERR" 'do not count' 'without a notice'
# One read error says nothing about the content: the copy that is there keeps its line, and nobody is told to look at a damaged one.
rm -f "$T_DIR/changes"; cp -p "$record" "$T_DIR/record"; before=$(ls -A "$target")
LATE=broken PATH="$T_DIR/late:$PATH" host copy; assert_rc 1 'a copy that is there and cannot be read now'; assert_file "$T_DIR/changes" 'control: there was a read error'
assert_contains "$T_ERR" "nobody knows whether $(newest_copy) is still a good one: it cannot be read now" 'the message says what nobody knows'
run cmp "$T_DIR/record" "$record"; assert_rc 0 'it keeps its line'; assert_eq "$before" "$(ls -A "$target")" 'and nothing else is written'
host copy; assert_rc 0 'when the share is well again'; assert_contains "$T_OUT" 'already at the target, unchanged' 'it counts as before'
# The server loses its power when the copy has its name and no line in the record yet, also twice.
away "$target"/*.sealed* "$record"; rm -f "$T_DIR/changes"
for turn in 1 2; do
  LATE=kill PATH="$T_DIR/late:$PATH" host copy; assert_rc 137 "power failure $turn between the name and the record"
  assert_eq "$turn" "$(copies)" "$turn: control: the copy has its name"
  host check; assert_rc 1 "$turn: it does not count"
  assert_contains "$T_ERR" "files on the share that do not count: $turn, the last one " "$turn: and the check names it"
done
host copy; assert_rc 0 'the next copy is written beside them, without a word from anybody'
host check --read; assert_rc 0 'and counts'
only_newest; last=$target/$(newest_copy); newest=$(newest_copy); unset LATE

# ---- another key ----
# The private key is lost, or it changes for another reason: a copy that only the former one opens is no copy any more. It is still a good one for whoever
# has the former key, so nobody touches it.
former=$last; kept=$(sum_of "$former")
run "$script" keygen "$T_DIR/second.key"; second_public=$(sed -n 's/^BACKUP_PUBLIC_KEY=//p' "$T_OUT")
write_conf "$target" "$second_public"
for command in check 'check --read'; do
  # shellcheck disable=SC2086
  host $command; assert_rc 1 "$command: a copy for another key does not count"
  assert_contains "$T_ERR" 'was made for another BACKUP_PUBLIC_KEY' "$command: and the message says so"
done
LATE=unread PATH="$T_DIR/late:$PATH" host copy; assert_rc 1 'the new copy cannot be read back'
assert_eq "$kept" "$(sum_of "$former")" 'the former one has its name and its content'
host copy; assert_rc 0 'copy makes a new one of the same backup'; last=$target/$(newest_copy)
run "$script" open "$last" --key "$T_DIR/second.key" --sha256 "$(sum_of "$last")" --output "$T_DIR/by-second.tar.gz"; assert_rc 0 'the new private key opens it'
run "$script" open "$former" --key "$T_DIR/acme.key" --sha256 "$kept" --output "$T_DIR/by-first.tar.gz"; assert_rc 0 'and the former key the former one, which lies beside it'
host check --read; assert_rc 0 'the new one counts'
write_conf "$target" ''; host check; assert_rc 1 'a key that is gone from the settings is an error of its own'
assert_contains "$T_ERR" 'BACKUP_PUBLIC_KEY must hold the public key' 'and the message says so'
write_conf "$target" "$public"; host copy; assert_rc 0 'back to the first key'
assert_contains "$T_OUT" "$(basename "$former") is already at the target, unchanged" 'its copy is still there and is taken again'
host check; assert_rc 0 'and it is the one that a check looks at now'; assert_contains "$T_OUT" "the newest copy $(basename "$former") is good" 'by its name'
away "$last" "$last.sha256"; last=$former

# ---- another backup with the same name ----
# The clock was wrong and is right again: a second backup gets the name of the first one. The copy of the first one is good, but it is not a copy of this one.
twin=${newest%-*}; first=$(sum_of "$backups/$twin"); mkdir "$T_DIR/first"; cp -p "$backups/$twin"* "$T_DIR/first/"
small_archive "$backups/$twin" the-second-backup
LATE=unread PATH="$T_DIR/late:$PATH" host copy; assert_rc 1 'the copy of the second backup cannot be read back'
assert_eq "$kept" "$(sum_of "$former")" 'the one of the first backup has its name and its content'
host copy; assert_rc 0 'another backup with the name of a former one gets a copy of its own'; last=$target/$(newest_copy)
assert_not_contains "$T_OUT" 'already at the target' 'the name alone is no proof'
run "$script" open "$last" --key "$T_DIR/acme.key" --sha256 "$(sum_of "$last")" --output "$T_DIR/second-backup.tar.gz"
run cmp "$T_DIR/second-backup.tar.gz" "$backups/$twin"; assert_rc 0 'the copy holds the second backup'
run "$script" open "$former" --key "$T_DIR/acme.key" --sha256 "$kept" --output "$T_DIR/first-backup.tar.gz"
assert_eq "$first" "$(sum_of "$T_DIR/first-backup.tar.gz")" 'and the one beside it the first'
host copy; assert_rc 0 'the same backup again'; assert_contains "$T_OUT" "$(basename "$last") is already at the target, unchanged" 'is the same one now'
STUB_OLD_RELEASE=1 host copy; assert_rc 1 'when nobody can say which archive lies there now, no copy counts for it'
assert_contains "$T_ERR" "the checksum of $twin cannot be read, so nobody knows whether" 'and the message says so'
cp -p "$T_DIR/first/"* "$backups/"; away "$last" "$last.sha256"; host copy; assert_rc 0 'and back'; last=$former
assert_contains "$T_OUT" "$(basename "$former") is already at the target, unchanged" 'the copy of the first backup counts for it again'

# ---- another copy beside it proves nothing about the one of this run ----
line='{"id":"01952120-4589-7000-8000-000000000002","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-9000-000000000002","state":"pending"}'
cp -p "$T_DIR/mail/deletions.jsonl" "$T_DIR/good-list"; printf '%s' "${line%??????}" >> "$T_DIR/mail/deletions.jsonl"
sleep 1; backup 'with a damaged list again'
healthy="acme-prod-backup-$(ahead)-sqlite.tar.gz-$digits.sealed"; cp "$last" "$target/$healthy"; fitting "$target/$healthy"
for time in 'new' 'there already'; do
  host copy; assert_rc 1 "a copy with a damaged list fails ($time), also beside a healthy one with a newer name"
  assert_contains "$T_ERR" 'a list of erasures in it is damaged: mail/deletions.jsonl' "$time: with the list"
done
cp -p "$T_DIR/good-list" "$T_DIR/mail/deletions.jsonl"; away "$target/$healthy" "$target/$healthy.sha256"
sleep 1; backup 'with the good list'

# ---- a machine that answers slowly, or never ----
cp "$tree/bin/lib/backup-copy.sh" "$T_DIR/real-lib"
sed 's/copy_minutes \* 60/copy_minutes * 1/' "$T_DIR/real-lib" > "$tree/bin/lib/backup-copy.sh"; cmp -s "$T_DIR/real-lib" "$tree/bin/lib/backup-copy.sh" && fail 'the minutes were not shortened' || pass 'control: here a minute is a second'
write_conf "$target" "$public" BACKUP_COPY_MINUTES=4
before=$(copies)
STUB_SEAL_WAITS='exec sleep 30' patient copy
assert_rc 1 'a copy that does not come to its end counts as failed'
assert_contains "$T_ERR" 'the copy took longer than the 4 minutes of BACKUP_COPY_MINUTES' 'the message names the setting'
assert_eq "$before" "$(copies)" 'nothing has a name'
only_finished 'a copy that took too long'
cp "$T_DIR/real-lib" "$tree/bin/lib/backup-copy.sh"
for wrong in soon 0 123456; do write_conf "$target" "$public" "BACKUP_COPY_MINUTES=$wrong"; host copy; assert_rc 1 "$wrong is no time limit"; assert_contains "$T_ERR" 'BACKUP_COPY_MINUTES must be a positive number' "$wrong: and the message says so"; done
write_conf "$target" "$public"
host copy; assert_rc 0 'control: without a setting there is time enough'
limit() { run perl -e 'alarm 25; exec @ARGV' perl "$T_ROOT/bin/lib/share.pl" "$@"; }
limit 1 9 run bash -c "trap '' TERM; while :; do sleep 1; done"; assert_rc 142 'a command that does not end when it is asked is ended'
limit 9 1 run sleep 20; assert_rc 142 'the time for everything counts as well'
limit 9 9 run bash -c 'exit 7'; assert_rc 7 'control: otherwise its own result is passed on'
printf 'abc' > "$T_DIR/three"
limit 9 9 read "$T_DIR" three all 3; assert_eq abc "$(cat "$T_OUT")" 'a file of the expected size is read'
for size in 2 4; do limit 9 9 read "$T_DIR" three all "$size"; assert_rc 10 "one of another size is not ($size)"; assert_eq '' "$(cat "$T_OUT")" 'and nothing of it is read'; done
limit 9 9 store "$T_DIR" where pwd; assert_eq "$(pwd -P)" "$(cd "$(cat "$T_DIR/where")" && pwd -P)" 'the command that writes runs where the caller is: Compose looks for its files there'
limit 9 9 store "$T_DIR" three echo no; assert_rc 11 'a file that is there is never written over'
assert_eq abc "$(cat "$T_DIR/three")" 'it stays as it is'

# No signal ends a program that waits for a machine that is gone, and it keeps the output open that it got. The shell must not wait for it. "Stuck" is a
# program that has left the group and ignores what it is asked; the child of share.pl itself is stuck where it enters the directory of the share.
in_time() { # the call as the script makes it, with its output in a value; 99: it hangs
  run perl -e 'my $child = fork; if (!$child) { setpgrp; exec @ARGV } $SIG{ALRM} = sub { kill KILL => -$child; exit 99 }; alarm 30; waitpid $child, 0; exit $? >> 8' \
    bash -c 'value=$("$@" | cat); echo "back: ${PIPESTATUS[0]} $value"; value=$("$@"); echo "code $?"' bash "$@"
}
stuck='setpgrp; $SIG{TERM} = "IGNORE"; $| = 1; print "begun"; sleep 45'
in_time perl "$T_ROOT/bin/lib/share.pl" 1 9 run bash -c 'perl -e "$1" & wait' bash "$stuck"; assert_rc 0 'a program that nobody can end does not hold up the shell'
assert_eq 'back: 0 begun code 142' "$(paste -sd' ' - < "$T_OUT")" 'the call has failed, and what was written before is there'
printf 'package Stuck;\nBEGIN { *CORE::GLOBAL::chdir = sub { kill STOP => $$; CORE::chdir($_[0]) } }\n1;\n' > "$T_DIR/Stuck.pm"
for task in place 'read three all 3' 'store new pwd'; do
  # shellcheck disable=SC2086
  set -- $task; first=$1; shift
  in_time perl -I"$T_DIR" -MStuck "$T_ROOT/bin/lib/share.pl" 1 9 "$first" "$T_DIR" "$@"; assert_rc 0 "$first: nor does share.pl itself when it is stuck there"
  assert_contains "$T_OUT" 'code 142' "$first: it says that it took too long"
done
[ ! -e "$T_DIR/new" ] && pass 'and nothing was written' || fail 'a file was written'
# The same in the whole script: it ends, and the lock of the stack is free for the next one.
mkdir "$T_DIR/stuck"; cp "$tree/bin/lib/backup-copy.sh" "$T_DIR/real-lib"; sed 's/^copy_patience=60 /copy_patience=1 /' "$T_DIR/real-lib" > "$tree/bin/lib/backup-copy.sh"
! cmp -s "$T_DIR/real-lib" "$tree/bin/lib/backup-copy.sh" && pass 'control: an answer may take a second' || fail 'the patience is as before'
printf '#!/bin/bash\ncase " $* " in *" %s"*) echo x >> "%s"; perl -e '"'%s'"' & wait ;; *) exec "%s" "$@" ;; esac\n' "$target" "$T_DIR/stuck/met" "$stuck" "$(PATH="$T_DIR/stubs:$PATH" command -v stat)" > "$T_DIR/stuck/stat"; chmod +x "$T_DIR/stuck/stat"
PATH="$T_DIR/stuck:$PATH" patient copy; assert_rc 1 'a copy ends when a program on the share does not'; assert_file "$T_DIR/stuck/met" 'control: it was called'
cp "$T_DIR/real-lib" "$tree/bin/lib/backup-copy.sh"
patient copy; assert_rc 0 'and the next one gets the lock at once'

# Two checksums of digits only are the same number for awk when they begin alike. They are compared as text.
run bash -c '. "$1/bin/lib/backup-copy.sh"; copy_key=k; copy_records="copy a-1.sealed 7 x x $2 t k whole"; copy_known a "$2"; copy_known a "$3"' bash "$tree" "$(printf '%064d' 1 | tr 0 1)" "$(printf '%064d' 2 | tr 0 1)"
assert_eq 'a-1.sealed none' "$(paste -sd' ' - < "$T_OUT")" 'a checksum is no number'

# ---- settings that nobody can read are not the ones of a stack without a copy ----
settings() { run bash -c '. "$1/bin/_project.sh"; . "$1/bin/lib/stack-work.sh"; . "$1/bin/lib/backup-copy.sh"; ENV_FILE=$2; if copy_settings; then echo wanted; else echo "not wanted"; fi' bash "$tree" "$1"; }
settings "$conf"; assert_eq wanted "$(cat "$T_OUT")" 'control: with a target a copy is wanted'
printf 'APP_NAME=acme-prod\n' > "$T_DIR/plain.env"; settings "$T_DIR/plain.env"; assert_eq 'not wanted' "$(cat "$T_OUT")" 'control: without one it is not'
settings "$T_DIR/gone.env"; assert_rc 1 'a file that cannot be read ends the script'
assert_eq '' "$(cat "$T_OUT")" 'and is no answer'
assert_contains "$T_ERR" "the settings in $T_DIR/gone.env cannot be read" 'the message says so'

# ---- what the host needs ----
STUB_DISK=above host copy; assert_rc 1 'a directory in a share that is mounted above it is refused: the other machine could exchange it'
assert_contains "$T_ERR" 'BACKUP_TARGET must be the mount point itself' 'and the message says so'
mkdir "$T_DIR/few"; for tool in bash sh cat dirname basename sed grep awk ls id uname date readlink tr cut head env stat test python3; do ln -s "$(PATH=${PATH#*:} command -v "$tool")" "$T_DIR/few/$tool" 2>/dev/null; done
cp "$T_DIR/stubs/docker" "$T_DIR/few/docker"; [ ! -e "$T_DIR/stubs/flock" ] || cp "$T_DIR/stubs/flock" "$T_DIR/few/flock"
PATH="$T_DIR/few" host copy; assert_rc 1 'without perl nothing is copied'
assert_contains "$T_ERR" 'perl is missing on this host' 'and the message names it'
finish
