#!/bin/bash
# "After a failed migration: put the backup back" (docs/operations.md, #2626): the lines that an administrator pastes are taken from the guide and run here.
# While they are at work no deployment may start, and the failed state goes only when a complete copy of it is there. The real deploy-root.sh and
# stack-work.sh run; Docker, the Git server and the host script are stand-ins.
set -u
. "$(dirname "$0")/lib.sh"
needs_php
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
: "${inst:?}" "${state:?}" "${etc:?}" "${account:?}" "${calls:?}" "${stubstate:?}" "${sha:?}" "${base:?}"
stack=acme-dev archive=acme-dev-backup-20261224T010101Z-mariadb.tar.gz
guide() { # $1 text in the block, $2 file, $3 heading if it is another one: the block of the guide, with the places of this test
  awk -v wanted="$1" -v heading="### ${3:-After a failed migration: put the backup back}" 'index($0, heading) == 1 { on = 1; next } on && /^###? / { exit }
    on && /^ *```sh$/ { block = ""; inside = 1; next } inside && /^ *```$/ { inside = 0; if (index(block, wanted)) { printf "%s", block; exit } next }
    inside { sub(/^   /, ""); block = block $0 "\n" }' "$T_ROOT/docs/operations.md" |
    sed -e "s|/var/lib/example-deploy/|$state/|" -e "s|base=/srv/example-deploy/\$stack|base=$base|" -e "s|stack=acme-prod|stack=$stack|" -e "s|work=/root/|work=$T_DIR/|" -e "s|/usr/local/lib/example-deploy/|$T_DIR/never-called-|" > "$2"
  [ -s "$2" ] && bash -n "$2" && pass "the guide has the block with: $1" || fail "the guide has no such block: $1"
}
# Locks of the kernel, as on a host; whoever waits gives up after a second.
cat > "$T_DIR/flock.py" <<'PY'
import fcntl, sys, time
wait = 1 if '-w' in sys.argv else 0
end = time.time() + wait
while True:
    try:
        fcntl.flock(int(sys.argv[-1]), fcntl.LOCK_EX | fcntl.LOCK_NB)
        break
    except BlockingIOError:
        if time.time() >= end:
            sys.exit(1)
        time.sleep(0.05)
PY
printf '#!/bin/bash\nexec python3 "%s" "$@"\n' "$T_DIR/flock.py" > "$T_DIR/stubs/flock"
command -v sha256sum > /dev/null || { printf '#!/bin/bash\nexec shasum -a 256 "$@"\n' > "$T_DIR/stubs/sha256sum"; chmod +x "$T_DIR/stubs/sha256sum"; }

# ---- step 1 and the line before step 5: the locks ----
call "deploy dev $sha"
assert_rc 0 'control: the key can deploy'
printf 'release %s\nbackup /var/www/html/backend/var/data/backups/%s\nmigration Version1\nend\n' "$sha" "$archive" > "$base/.deploy-maintenance"
guide 'flock -w 60 20' "$T_DIR/step1"; guide 'exec 20>&- 21>&-' "$T_DIR/step5"
mkdir "$T_DIR/admin-stubs"; printf '#!/bin/bash\necho "%s/media"\n' "$T_DIR" > "$T_DIR/admin-stubs/docker"; chmod +x "$T_DIR/admin-stubs/docker"
# sudo closes every descriptor above 2 and starts a new shell inside the present one.
printf '#!/bin/bash\nexec 20>&- 21>&-\nexec bash\n' > "$T_DIR/admin-stubs/sudo"; chmod +x "$T_DIR/admin-stubs/sudo"
mkdir -p "$base/current" 2>/dev/null
mkfifo "$T_DIR/typed"
PATH="$T_DIR/admin-stubs:$PATH" bash < "$T_DIR/typed" > "$T_DIR/admin.out" 2>&1 &
exec 4> "$T_DIR/typed" # the shell of the administrator stays open as long as this one
typed() { cat "$1" >&4; echo "echo done-$2" >&4; for _ in $(seq 1 100); do ! grep -qx "done-$2" "$T_DIR/admin.out" || return 0; sleep 0.1; done; fail "the shell of the administrator does not answer ($2)"; }
# A backup of the timer runs: only the first lock is free. The same block again, in the same window, must not wait for its own shell.
exec 7>> "$base/.work-lock"; "$T_DIR/stubs/flock" -n 7
typed "$T_DIR/step1" busy
assert_eq "STOP, this is missing the locks (a deployment or a backup is running)" "$(grep '^STOP' "$T_DIR/admin.out")" 'while a backup runs step 1 says STOP'
assert_not_contains "$T_DIR/admin.out" 'locked:' 'and nothing else that somebody could act on'
exec 7>&-
typed "$T_DIR/step1" 1
assert_contains "$T_DIR/admin.out" 'locked: no deployment and no backup starts now' 'step 1 takes both locks, also when it is repeated in the same window'
assert_contains "$T_DIR/admin.out" "$archive" 'and names the backup'
call "deploy dev $sha"
[ "$T_RC" -ne 0 ] && pass 'while the administrator works, the key starts no deployment' || fail 'the key starts a deployment'
assert_contains "$T_ERR" 'another deployment holds the lock' 'and the pipeline reads why'
assert_eq '' "$(cat "$calls")" 'the script of the release was not called'
work_lock() { run bash -c '. "$1/bin/lib/stack-work.sh"; stack_work_lock "$2" 1 "The backup"' bash "$T_ROOT" "$base"; }
work_lock; assert_rc 1 'nor does a backup of a timer work on the stack'
PATH="$T_DIR/admin-stubs:$PATH" run bash "$T_DIR/step1"
assert_contains "$T_OUT" 'STOP, this is missing the locks (a deployment or a backup is running)' 'a second administrator reads STOP'
head -n 1 "$T_DIR/step5" > "$T_DIR/release"; typed "$T_DIR/release" 5
work_lock; assert_rc 0 'the line before step 5 gives the locks back'
call "deploy dev $sha"; assert_rc 0 'and a deployment can start again'
exec 4>&-; wait
mkdir "$T_DIR/few"; for tool in bash sed mkdir; do ln -s "$(command -v "$tool")" "$T_DIR/few/$tool"; done; cp "$T_DIR/admin-stubs/docker" "$T_DIR/few/"; printf '#!/bin/bash\n' > "$T_DIR/few/flock"; chmod +x "$T_DIR/few/flock"
PATH="$T_DIR/few" run bash "$T_DIR/step1"
assert_eq 'STOP, this is missing the program jq (install it, step 4 needs it)' "$(tail -n 1 "$T_OUT")" 'a program that step 4 needs is missed before anything is removed'
printf '#!/bin/bash\ncase "$*" in *_mail) exit 1 ;; esac\necho /somewhere\n' > "$T_DIR/few/docker"; cp "$T_DIR/few/flock" "$T_DIR/few/jq"
PATH="$T_DIR/few" run bash "$T_DIR/step1"
assert_eq 'STOP, this is missing the folder of the mails' "$(tail -n 1 "$T_OUT")" 'so is a folder that nobody knows'

# ---- step 2: go on only with everything ----
guide '--export-deletions' "$T_DIR/step2"
# The container is a folder with the application of an older release, which has never deleted an enquiry. Its own script refuses the export then, as the one
# of v3.7.0 and v3.8.1 does. STUB_FAIL: a pattern of calls that fail.
inside="$T_DIR/container"; mkdir -p "$inside/bin" "$inside/var/data/backups" "$inside/var/mail" "$base/releases/$sha/backend/bin"; chmod 700 "$inside/var/mail"
echo '<?php exit("--export-deletions" === $argv[2] ? 1 + (int) !fwrite(STDERR, "mail-lock: A private live deletion journal is required.\\n") : 2);' > "$inside/bin/mail-lock.php"
cp "$T_ROOT/backend/bin/mail-lock.php" "$base/releases/$sha/backend/bin/"
cat > "$T_DIR/admin-stubs/docker" <<SH
#!/bin/bash
echo "docker \$*" >> "$T_DIR/docker-calls"
case "\$*" in \${STUB_FAIL:-nothing}) echo 'synthetic failure' >&2; exit 1 ;; esac
case "\$*" in
  'cp '*) from=\${2#*:}; exec cp "$inside\${from#/var/www/html/backend}" "\$3" ;;
  'exec ${stack}_mariadb '*) echo "\${STUB_DELETED-0}" ;;
  'exec '*) [ "\$2" != -i ] || shift; shift 2; cd "$inside" && exec "\$@" ;;
  'volume ls '*) printf '%s\n' ${stack}_data ${stack}_mariadb_data \${STUB_VOLUMES:-} ;;
  'ps -a '*) printf '%s\n' ${stack}_caddy ${stack}_mariadb \${STUB_LEFT:-} ;;
  'inspect '*) echo mariadb:test ;;
  'rm -f '*) echo 'Error: No such container: ${stack}_helper' >&2; exit 1 ;;
esac
SH
# The console of the application, with its real rules for the list.
cat > "$inside/bin/console" <<PHP
<?php
spl_autoload_register(static function (string \$class): void {
    \$file = '$T_ROOT/backend/src/' . str_replace('\\\\', '/', substr(\$class, 4)) . '.php';
    if (is_file(\$file)) { require_once \$file; }
});
if (['app:contact:validate-deletions', '-'] !== array_slice(\$argv, 1)) { exit(2); }
umask(0077); \$file = tempnam(sys_get_temp_dir(), 'list'); file_put_contents(\$file, stream_get_contents(STDIN));
try { \$ids = (new App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger('/nowhere'))->entriesFrom(\$file); echo '  Validated ' . count(\$ids) . " committed contact deletion identifiers.\n"; } catch (RuntimeException) { echo "invalid\n"; exit(1); } finally { unlink(\$file); }
PHP
step() { # $1 file, $2 folder of the exercise: runs the block as in the shell of the administrator
  : > "$T_DIR/docker-calls"
  mkdir -p "$2/work"
  PATH="$T_DIR/admin-stubs:$PATH" run env stack="$stack" base="$base" work="$2/work" media="$2/media" mail="$2/mail" backup="/var/www/html/backend/var/data/backups/$archive" archive="$2/work/$archive" bash "$1"
}
last_line() { assert_eq "$1" "$(tail -n 1 "$T_OUT")" "$2"; }
packed() { (cd "$T_DIR" && mkdir -p pack/mail && for name in "$@"; do echo entry > "pack/mail/$name"; done && tar -czf "$inside/var/data/backups/$archive" -C pack . && rm -r pack); } # the lists in the backup
packed
# A fresh server (F21 of the rehearsal of 2026-12-24): nobody has deleted an enquiry, so there is no journal. The backup before the migration has taken the lock
# of the storage, here with the real script, and that is all that lies in it.
echo release | (cd "$inside" && php "$T_ROOT/backend/bin/mail-lock.php" var/mail) > "$T_DIR/lease"; assert_eq locked "$(cat "$T_DIR/lease")" 'control: a backup takes the lock of the storage'
assert_eq .snapshot.lock "$(ls -A "$inside/var/mail")" 'control: the storage holds its lock file and no journal'
step "$T_DIR/step2" "$T_DIR/none"
last_line 'complete: the backup, the lists, the export and its checksum are here' 'a site that never deleted anything: step 2 is complete, also when an older release still runs'
assert_eq 3 "$(grep -c ': there is no list$' "$T_OUT")" 'and says that there are no lists'
for name in newsletter-erasures newsletter-withdrawals account-erasures; do
  assert_contains "$T_OUT" "$name: there is no list" "the guide checks $name"
done
assert_contains "$T_ERR" 'no contact enquiry has been deleted' 'and that there is no journal'
assert_contains "$T_ERR" "0 deletions, from $(cd "$inside/var/mail" && pwd -P)" 'with the number and the folder'
assert_eq "$(printf '' | shasum -a 256 | cut -d' ' -f1) 0" "$(cat "$T_DIR/none/work/deletions.sha256") $(wc -c < "$T_DIR/none/work/deletions.jsonl" | tr -d ' ')" 'the export is empty and has the checksum of an empty list'
assert_eq '' "$(ls -A "$inside/var/data" | grep -v backups)" 'nothing of the export stays in the container'
assert_contains "$T_OUT" 'deleted enquiries: 0 in the export, 0 in the database' 'and the database knows of no deletion either'
# The database knows better than an empty export: the journal is lost, or it was cut to nothing.
fewer='STOP, this is missing deletions that the database knows (the export has fewer)'
for journal in none empty; do
  [ "$journal" = none ] || (umask 077; : > "$inside/var/mail/deletions.jsonl")
  STUB_DELETED=3 step "$T_DIR/step2" "$T_DIR/known"
  last_line "$fewer" "$journal: an empty export although the database knows of 3 deletions: STOP"
  step "$T_DIR/step2" "$T_DIR/known"; last_line 'complete: the backup, the lists, the export and its checksum are here' "$journal: control: with none in the database it is complete"
done
rm "$inside/var/mail/deletions.jsonl"
STUB_DELETED='' step "$T_DIR/step2" "$T_DIR/known"; last_line 'STOP, this is missing the number of deletions in the database' 'no answer of the database is not 0'
# What a restore would refuse has to be repaired while this installation is there: step 3 removes it.
open='{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-9000-000000000001","state":"pending"}'
for journal in "$open" "${open%?????}"; do
  (umask 077; printf '%s\n' "$journal" > "$inside/var/mail/deletions.jsonl")
  step "$T_DIR/step2" "$T_DIR/known"; last_line 'STOP, this is missing a list of deletions that a restore takes (repair it now, see below)' "a list that a restore refuses (${#journal} characters): STOP"
done
(umask 077; printf '%s\n%s\n' "$open" '{"op":"01952120-4589-7000-9000-000000000001","state":"committed"}' > "$inside/var/mail/deletions.jsonl")
STUB_DELETED=1 step "$T_DIR/step2" "$T_DIR/known"; last_line 'complete: the backup, the lists, the export and its checksum are here' 'with its outcome the list is complete'
assert_contains "$T_ERR" 'exported 1 deletions (2 lines)' 'and the export says how many there are'
STUB_DELETED=2 step "$T_DIR/step2" "$T_DIR/known"; last_line "$fewer" 'a journal that was lost and began again has fewer entries than the database: STOP'
printf '%s\n%s\n' "${open//9000-000000000001/9000-000000000002}" '{"op":"01952120-4589-7000-9000-000000000002","state":"committed"}' >> "$inside/var/mail/deletions.jsonl"
STUB_DELETED=2 step "$T_DIR/step2" "$T_DIR/known"; last_line "$fewer" 'the same enquiry twice counts once'
STUB_DELETED=0 step "$T_DIR/step2" "$T_DIR/known"; last_line 'complete: the backup, the lists, the export and its checksum are here' 'more entries than the database knows are harmless'
rm "$inside/var/mail/deletions.jsonl"
# The same block on the wrong storage: its disk is not mounted, a link leads to another one, or it is not there.
mv "$inside/var/mail" "$T_DIR/right-mail"
for wrong in unused linked missing; do
  case "$wrong" in
    unused) mkdir "$inside/var/mail"; says='was never used as a mail storage' ;;
    linked) rmdir "$inside/var/mail"; ln -s "$T_DIR/right-mail" "$inside/var/mail"; says='is a link, and an export from the wrong folder' ;;
    missing) rm "$inside/var/mail"; says='there is no mail storage at' ;;
  esac
  step "$T_DIR/step2" "$T_DIR/$wrong"
  case "$(tail -n 1 "$T_OUT")" in 'STOP, this is missing'*'the export of the deletions'*) pass "$wrong: step 2 says STOP" ;; *) fail "$wrong: step 2 does not stop" "$(tail -n 1 "$T_OUT")" ;; esac
  assert_contains "$T_ERR" "$says" "$wrong: and the reason"
  [ ! -s "$T_DIR/$wrong/work/deletions.sha256" ] && [ ! -e "$T_DIR/$wrong/work/deletions.jsonl" ] && pass "$wrong: there is no checksum and no export" || fail "$wrong: there is an export"
done
mv "$T_DIR/right-mail" "$inside/var/mail"
packed newsletter-erasures.jsonl account-erasures.jsonl
step "$T_DIR/step2" "$T_DIR/lost"
last_line 'STOP, this is missing the list newsletter-erasures (it is in the backup and not in the folder), the list account-erasures (it is in the backup and not in the folder)' 'lists that the backup has and the folder has not are lost'
for name in newsletter-erasures account-erasures; do echo entry > "$inside/var/mail/$name.jsonl"; done
step "$T_DIR/step2" "$T_DIR/all"
last_line 'complete: the backup, the lists, the export and its checksum are here' 'with everything step 2 says that it is complete'
assert_eq "account-erasures.jsonl $archive deletions.jsonl deletions.sha256 newsletter-erasures.jsonl" "$(ls "$T_DIR/all/work" | LC_ALL=C sort | paste -sd' ' -)" 'control: it is all here'
while IFS='|' read -r calls_that_fail named; do
  STUB_FAIL=$calls_that_fail step "$T_DIR/step2" "$T_DIR/fails"
  last_line "STOP, this is missing $named" "$named: when it fails step 2 says STOP"
  step "$T_DIR/step2" "$T_DIR/fails"
  last_line 'complete: the backup, the lists, the export and its checksum are here' 'and the same block again is complete'
done <<'CASES'
cp *.tar.gz *|the backup
exec * ls -A var/mail|the names in the mail folder
cp *newsletter-erasures*|the list newsletter-erasures
cp *account-erasures*|the list account-erasures
exec * --export-deletions *|the export of the deletions
cp *deletions-export*|the export of the deletions
exec *validate-deletions*|a list of deletions that a restore takes (repair it now, see below)
exec *_mariadb *|the number of deletions in the database
CASES

# ---- a damaged list of erasures, while a release runs that does not know the repair ----
guide '--repair-list' "$T_DIR/repair" 'A damaged list of erasures'
entry='{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-9000-000000000001","state":"pending"}'
(umask 077; printf '%s\n%s' "$entry" "${entry%??????}" > "$inside/var/mail/deletions.jsonl")
step "$T_DIR/repair" "$T_DIR/all"
assert_rc 0 'the repair runs with the script of the new release in the container of the old one'
assert_eq "$entry" "$(cat "$inside/var/mail/deletions.jsonl")" 'and the list is whole again'

# ---- step 3: the volume of the database goes only when its copy is there ----
guide 'volume create "${stack}_failed_db"' "$T_DIR/step3"; guide 'for folder in' "$T_DIR/folders"
removed() { grep -E "^docker (volume )?rm ${stack}_mariadb(_data)?\$" "$T_DIR/docker-calls" | paste -sd, -; }
step "$T_DIR/step3" "$T_DIR/good"
assert_eq 'the failed database is kept' "$(tail -n 1 "$T_OUT")" 'step 3 reaches its end, also without a helper'
assert_eq "docker rm ${stack}_mariadb,docker volume rm ${stack}_mariadb_data" "$(removed)" 'and removes the container and the volume'
[ "$(grep -n '^docker stop' "$T_DIR/docker-calls" | cut -d: -f1)" -lt "$(grep -n '^docker run' "$T_DIR/docker-calls" | cut -d: -f1)" ] &&
  [ "$(grep -n '^docker run .*cp -a /from/. /to/ && sync' "$T_DIR/docker-calls" | cut -d: -f1)" -lt "$(grep -n "^docker rm ${stack}_mariadb" "$T_DIR/docker-calls" | cut -d: -f1)" ] &&
  pass 'after the database has stopped and its copy is on the disk' || fail 'the order is wrong' "$(cat "$T_DIR/docker-calls")"
kept() { # $1 description
  assert_eq 'STOP: this step did not reach its end' "$(tail -n 1 "$T_OUT")" "$1: STOP"
  assert_eq '' "$(removed)" "$1: the database is still there"
}
STUB_FAIL='run *' step "$T_DIR/step3" "$T_DIR/good"; kept 'a copy that fails'
STUB_LEFT="${stack}_worker" step "$T_DIR/step3" "$T_DIR/good"; kept 'a container that cannot be removed and goes on writing'
STUB_FAIL='ps -a *' step "$T_DIR/step3" "$T_DIR/good"; kept 'a list of containers that cannot be read'
untouched() { kept "$1"; assert_eq '' "$(grep -E '^docker (run|stop|rm|volume create)' "$T_DIR/docker-calls")" "$1: nothing was touched"; }
STUB_VOLUMES="${stack}_failed_db" step "$T_DIR/step3" "$T_DIR/good"; untouched 'a kept state that is there already'
STUB_FAIL='volume ls *' step "$T_DIR/step3" "$T_DIR/good"; untouched 'a list of volumes that cannot be read'
mkdir -p "$T_DIR/earlier/media.failed"; step "$T_DIR/step3" "$T_DIR/earlier"; untouched 'a folder of an earlier exercise'
mkdir -p "$T_DIR/good/media" "$T_DIR/good/mail"; echo picture > "$T_DIR/good/media/file"; echo letter > "$T_DIR/good/mail/file"
for time in first second; do
  step "$T_DIR/folders" "$T_DIR/good"
  assert_eq 'picture letter' "$(cat "$T_DIR/good/media.failed/file" "$T_DIR/good/mail.failed/file" | paste -sd' ' -)" "the $time time: the folders are kept"
  assert_eq '' "$(ls -A "$T_DIR/good/media" "$T_DIR/good/mail" | grep file)" "the $time time: empty ones are in their place"
  last_line 'both folders are put aside, and empty ones are in their place' "the $time time: and the block says so"
done
echo new > "$T_DIR/good/mail/file"; step "$T_DIR/folders" "$T_DIR/good"
last_line "STOP, not put aside or not empty $T_DIR/good/mail" 'a folder in which somebody writes again is no empty one'
finish
