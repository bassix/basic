#!/bin/bash
# The administrator's script (#2095): what a stack is doing, repeating a deployment, going back, and moving a stack of an older set-up. The move works on
# a copy of the layout that real hosts have (/home/<user>/services/<stack>, current with an absolute path, two volumes that point there) and
# ends with a deployment through the real wrapper. Stand-ins for sudo, Docker and the host script; no host is contacted.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
: "${T_DIR:?}" "${base:?}" "${state:?}" "${etc:?}" "${inst:?}"
nothing_ran() { assert_eq '' "$(cat "$calls")" "$1: no deployment started"; }

# ---- the call ----
for arguments in '' 'dev' 'dev acme-dev' 'dev acme-dev delete' 'test acme-dev status' 'dev acme-dev back --force' 'dev acme-dev adopt' 'dev acme-dev status extra'; do
  # shellcheck disable=SC2086
  admin '' $arguments
  assert_rc 2 "refused: deploy-admin.sh $arguments"
done
admin '' dev other-stack status
assert_rc 2 'a stack without a configuration is refused'
admin '' dev acme-dev status
assert_rc 2 'a stack that never ran is refused'
if [ "$(id -u)" -ne 0 ]; then
  run bash "$T_ROOT/bin/deploy-admin.sh" dev acme-dev status
  assert_rc 2 'the shipped script refuses everybody but root'
fi

# ---- status and again ----
mkdir -p "$stubstate/data"
call "deploy dev $sha"
stub_set workers $'acme-dev_worker running\nacme-dev_media-worker exited\n'
admin '' dev acme-dev status
assert_rc 0 'the state of the stack is shown'
assert_contains "$T_OUT" "$sha" 'with the running commit'
assert_not_contains "$T_OUT" 'did not reach its end' 'and no alarm'
assert_contains "$T_OUT" 'docker start acme-dev_worker acme-dev_media-worker' 'a stopped worker is named with the command that starts it'
assert_contains "$T_OUT" 'Backups  0, 0 MiB together; ' 'and the free space, also before the first backup'
mkdir -p "$stubstate/data/backups"
for name in acme-dev-backup-20270115T031500Z-mariadb acme-dev-backup-20270116T031500Z-mariadb other-backup-20270116T031500Z-mariadb; do
  dd if=/dev/zero of="$stubstate/data/backups/$name.tar.gz" bs=1048576 count=3 2>/dev/null
done
admin '' dev acme-dev status
grep -Eq '^Backups  2, 6 MiB together; [0-9]+ MiB free$' "$T_OUT" && pass 'with its own archives, their size and the free space' || fail 'the archives are counted wrongly' "$(grep Backups "$T_OUT")"
with_stub php_down 1 admin '' dev acme-dev status
assert_rc 0 'a container that does not run does not stop the status'
assert_contains "$T_OUT" 'Backups  unknown: the container acme-dev_php does not answer' 'it says what it does not know'
# Whoever has taken over the container writes the answer. Bash would run what stands in a "number" (R-95-92).
for says in "0 BASH_VERSINFO[\$(touch $canary)] 1" "BASH_VERSINFO[\$(touch $canary)] 0 1" "0 0 BASH_VERSINFO[\$(touch $canary)]" '0 0x10 1' '-1 0 0' '1 2'; do
  printf '%s\n' "$says" > "$stubstate/php_says"; admin '' dev acme-dev status; : > "$stubstate/php_says"
  assert_contains "$T_OUT" 'Backups  unknown' "an answer that is no number is unknown: $says"
done
[ ! -e "$canary" ] && pass 'and nothing of it ran as root' || fail 'A COMMAND OF THE CONTAINER RAN AS ROOT'
nothing_ran status
admin 'no\n' dev acme-dev again
assert_rc 2 'another word stops the repetition'
nothing_ran 'another word'
admin '' dev acme-dev again
assert_rc 2 'no word stops it as well'
admin 'develop\n' dev acme-dev again
assert_rc 0 'the typed version repeats the deployment of the running release'
assert_contains "$calls" "$sha https://127.0.0.1:10310 3 develop dev" 'with the values of the configuration'
assert_contains "$calls" ' verified' 'as a full deployment'
call "deploy dev $sha"
assert_eq '' "$(cat "$calls")" 'afterwards the pipeline finds it running'
with_stub deploy_rc 1 admin 'develop\n' dev acme-dev again
assert_rc 1 'a repetition that fails stays failed'
admin '' dev acme-dev status
assert_contains "$T_OUT" 'did not reach its end' 'and the status says so'
with_stub flock_busy 1 admin 'develop\n' dev acme-dev again
assert_rc 1 'nothing runs beside a deployment'
nothing_ran 'the lock'

# ---- back: a readable list, only what deploy-root.sh created ----
third=$(commit_on develop 'third release'); call "deploy dev $third"
fourth=$(commit_on develop 'fourth release'); call "deploy dev $fourth"
planted="$base/releases/$first"; mkdir -p "$planted/bin"
printf '#!/bin/bash\ntouch "%s"\n' "$canary" > "$planted/bin/deploy-host.sh"; echo develop > "$planted/.deploy-version"
admin '\n' dev acme-dev back
assert_rc 2 'no number, no way back'
assert_not_contains "$T_OUT" "$first" 'a directory that deploy-root.sh did not create is not offered (R-95-92)'
assert_contains "$T_OUT" "1)  develop          made $(date +%Y)" 'the list has numbers, versions and dates'
for answer in 0 9 x '1;id' 01; do admin "$answer\n" dev acme-dev back; assert_rc 2 "the answer '$answer' is refused"; nothing_ran "'$answer'"; done
admin '1\nno\n' dev acme-dev back
assert_rc 2 'the chosen version has to be typed'
nothing_ran 'without the version'
newest_back=$(sed -nE 's/^  1\).* ([0-9a-f]{40})$/\1/p' "$T_OUT")
admin '1\ndevelop\n' dev acme-dev back
assert_rc 0 'the way back runs'
assert_contains "$calls" "$newest_back" 'to the chosen release'
assert_contains "$calls" ' back' 'with the word for it'
assert_contains "$T_OUT" 'can be lost when you go forward again' 'and says what can be lost'
assert_contains "$calls.env" DEPLOY_BACK_WITHOUT_BACKUP=0 'with a backup'
call "deploy dev $fourth"
assert_rc 2 'the pipeline does not bring back what was just left'
assert_contains "$T_ERR" 'an administrator went back' 'and says why'
admin '' dev acme-dev status
assert_contains "$T_OUT" "went back from $fourth" 'the status remembers it'
number=$(sed -n '/^Ways back/,$p' "$T_OUT" | sed 1d | grep -n "$fourth" | cut -d: -f1)
admin "$number\ndevelop\n" dev acme-dev back --without-backup
assert_rc 0 'the administrator can go forward again'
assert_contains "$calls.env" DEPLOY_BACK_WITHOUT_BACKUP=1 'without a backup if asked'
[ ! -e "$state/acme-dev/left" ] && pass 'and the pipeline is free again' || fail 'the release stays locked'

# ---- a deployment ends while the administrator waits for the lock: what it made is what counts ----
third_runs() { ln -sfn "$base/releases/$third" "$base/current"; echo "$third develop" > "$state/acme-dev/deployed"; }
printf 'ln -sfn "%s" "%s"; echo "%s develop" > "%s"\n' "$base/releases/$fourth" "$base/current" "$fourth" "$state/acme-dev/deployed" > "$T_DIR/ends-now"
waits() { third_runs; cp "$T_DIR/ends-now" "$stubstate/at_lock"; admin "$@"; : > "$stubstate/at_lock"; }
waits 'develop\n' dev acme-dev again
assert_rc 0 'again after a deployment that ended meanwhile'
assert_contains "$calls" "host-script $base $fourth " 'repeats the release that runs now'
assert_not_contains "$calls" "$third" 'and not the one that ran when the command was typed'
waits '1\nno\n' dev acme-dev back
assert_eq "$fourth" "$(sed -nE 's/^Now runs: .* ([0-9a-f]{40})$/\1/p' "$T_OUT")" 'back offers the ways from the release that runs now'
grep -Eq "^  [0-9]\).*$fourth" "$T_OUT" && fail 'it offers the release that runs' || pass 'and not that release itself'

# ---- a step after the health check of a way back fails: the older release runs, so the key must not bring the newer one back ----
to_third() { admin '' dev acme-dev status; number=$(sed -n '/^Ways back/,$p' "$T_OUT" | sed 1d | grep -n "$third" | cut -d: -f1); admin "$number\ndevelop\n" dev acme-dev back; }
echo 'fails after' > "$stubstate/host_moment"; to_third; : > "$stubstate/host_moment"
assert_rc 1 'a way back that fails after its health check'
assert_eq "$base/releases/$third" "$(readlink "$base/current")" 'control: the older release runs'
# The running fixture understands the host arguments but predates confirmation cleanup.
printf 'legacy %s\n' "$fourth" > "$base/.deploy-confirmations"
admin '' dev acme-dev status
assert_rc 0 'status remains available during recovery'
number=$(sed -n '/^Ways back/,$p' "$T_OUT" | sed 1d | grep -n "$fourth" | cut -d: -f1)
admin "$number\ndevelop\n" dev acme-dev back
assert_rc 2 'unfinished legacy cleanup blocks the return to a fragment release'
assert_contains "$T_ERR" '.deploy-confirmations' 'the operator knows which recovery is pending'
nothing_ran 'legacy host script'
assert_eq "$third" "$(basename "$(readlink "$base/current")")" 'the legacy release stays current'
admin 'develop\n' dev acme-dev again
assert_rc 2 'a repeat cannot bypass cleanup either'
nothing_ran 'legacy repeat'
call "deploy dev $fourth"
assert_rc 2 'the pipeline also refuses pending cleanup'
assert_contains "$T_ERR" '.deploy-confirmations' 'the installed wrapper checks before release selection'
nothing_ran 'pending pipeline'
rm "$base/.deploy-confirmations" # operator recovery
call "deploy dev $fourth"
assert_rc 2 'the key does not bring back the release that was left'
assert_contains "$T_ERR" 'an administrator went back' 'and says why'
nothing_ran 'a late failure'
# One more step back: both releases are left, and the way forward to the newest ends that.
admin '' dev acme-dev status; number=$(sed -n '/^Ways back/,$p' "$T_OUT" | sed 1d | grep -n "$sha" | cut -d: -f1)
admin "$number\ndevelop\n" dev acme-dev back
assert_rc 0 'one more step back'
assert_eq "$(printf '%s\n' "$third" "$fourth" end | sort)" "$(sort "$state/acme-dev/left")" 'both releases are left now'
with_stub deploy_rc 1 admin '1\ndevelop\n' dev acme-dev back
assert_eq "$(printf '%s\n' "$third" "$fourth" end | sort)" "$(sort "$state/acme-dev/left")" 'a way that fails before the switch changes nothing about that'
call "deploy dev $fourth"; assert_rc 2 'the newest stays refused'
admin '' dev acme-dev status; number=$(sed -n '/^Ways back/,$p' "$T_OUT" | sed 1d | grep -n "$fourth" | cut -d: -f1)
admin "$number\ndevelop\n" dev acme-dev back
assert_rc 0 'forward to the newest by hand'
[ ! -e "$state/acme-dev/left" ] && pass 'nothing is left any more' || fail 'a release stays locked' "$(cat "$state/acme-dev/left")"
# A way back that the deployment takes back itself leaves nothing locked.
with_stub deploy_rc 1 to_third
assert_rc 1 'a way back that fails before the switch'
[ ! -e "$state/acme-dev/left" ] && pass 'the release that goes on running is not locked' || fail 'the running release is locked'
# The files of the running release stepped aside in a command that was interrupted.
mv "$base/releases/$fourth" "$base/releases/.$fourth.old"
admin '' dev acme-dev status
assert_contains "$T_OUT" 'again finishes it' 'the status names an interrupted exchange'
before=$(cd "$base" && find . | LC_ALL=C sort)
admin 'no\n' dev acme-dev again
assert_rc 2 'another word stops the repetition also then'
assert_eq "$before" "$(cd "$base" && find . | LC_ALL=C sort)" 'and nothing was changed'
admin 'develop\n' dev acme-dev again
assert_rc 0 'again finishes it'
[ -d "$base/releases/$fourth" ] && [ ! -e "$base/releases/.$fourth.old" ] && pass 'the files are in their place' || fail 'the files are not back'
assert_eq missing "$([ -e "$canary" ] && echo present || echo missing)" 'the planted script never ran'

# ---- after a breaking migration failed ----
printf 'release %s\nbackup /var/www/html/backend/var/data/backups/acme-dev-backup-20270115T031500Z-mariadb.tar.gz\nmigration Version20270115120000\nend\n' "$fourth" > "$base/.deploy-maintenance"
admin '' dev acme-dev status
assert_contains "$T_OUT" 'CLOSED   visitors see the maintenance page: Version20270115120000' 'the status shows the closed site'
assert_contains "$T_OUT" 'acme-dev-backup-20270115T031500Z-mariadb.tar.gz' 'and the backup'
assert_not_contains "$T_OUT" 'THIS FILE IS GONE' 'which is there'
mv "$stubstate/data/backups/acme-dev-backup-20270115T031500Z-mariadb.tar.gz" "$stubstate/data/aside"
admin '' dev acme-dev status
assert_contains "$T_OUT" 'THIS FILE IS GONE' 'a missing file is not named as if it were there'
with_stub php_down 1 admin '' dev acme-dev status
assert_not_contains "$T_OUT" 'THIS FILE IS GONE' 'a container that does not answer proves nothing'
admin '1\ndevelop\n' dev acme-dev back
assert_rc 2 'going back is no way out of it'
nothing_ran 'back on a closed site'
admin 'develop\n' dev acme-dev again
assert_rc 2 'the version is not enough to start the former release'
assert_file "$base/.deploy-maintenance" 'the note stays'
with_stub deploy_rc 1 admin 'acme-dev-backup-20270115T031500Z-mariadb.tar.gz\n' dev acme-dev again
assert_rc 1 'a start after the restore can fail'
admin '' dev acme-dev status
assert_contains "$T_OUT" 'CLOSED   visitors see the maintenance page: Version20270115120000' 'then the status still shows the closed site'
assert_contains "$T_OUT" 'acme-dev-backup-20270115T031500Z-mariadb.tar.gz' 'with the name of the backup'
admin 'acme-dev-backup-20270115T031500Z-mariadb.tar.gz\n' dev acme-dev again
assert_rc 0 'who names the restored backup may start it'
assert_contains "$calls.env" 'DEPLOY_BACKUP_RESTORED=1' 'and the deployment knows that it was put back'
[ ! -e "$base/.deploy-maintenance" ] && pass 'the note is gone' || fail 'the note stays'
# A release that brings the migration goes on without that question. Its file counts, for the database of the stack, and not a list.
printf 'release %s\nbackup /x/acme-dev-backup-20270115T031500Z-mariadb.tar.gz\nmigration Version20270115120000\nend\n' "$fourth" > "$base/.deploy-maintenance"
here=$(readlink "$base/current")
kept_tree=$(cd "$here" && find . -type f | LC_ALL=C sort)
mkdir -p "$here/backend/migrations/sqlite/core" "$here/backend/migrations/mariadb/project"
echo '<?php' > "$here/backend/migrations/sqlite/core/Version20270115120000.php"
admin 'develop\n' dev acme-dev again
assert_rc 2 'the file for another database does not count'
brought() { mkdir -p "$here/backend/migrations/mariadb/project"; echo '<?php' > "$here/backend/migrations/mariadb/project/Version20270115120000.php"; } # as if the release had it
brought
with_stub deploy_rc 1 admin 'develop\n' dev acme-dev again
assert_file "$base/.deploy-maintenance" 'the note stays until a deployment has succeeded'
brought
admin 'develop\n' dev acme-dev again
assert_rc 0 'a release that brings the migration is repeated by its version'
assert_not_contains "$calls.env" DEPLOY_BACKUP_RESTORED 'and nobody claims that a backup was put back'
[ ! -e "$base/.deploy-maintenance" ] && pass 'then the note is gone' || fail 'the note stays after the success'
assert_eq "$kept_tree" "$(cd "$here" && find . -type f | LC_ALL=C sort)" 'and what was not in the commit is gone from the release'

# An empty note, as a power failure can leave it, and one that is out of date.
: > "$base/.deploy-maintenance"
admin '' dev acme-dev status
assert_rc 0 'an empty note: the status answers'
assert_contains "$T_OUT" 'CLOSED   visitors see the maintenance page, and nobody knows since which migration' 'and says what it does not know'
assert_contains "$T_OUT" 'one line "backup <path>"' 'and how the note is written again'
admin 'develop\n' dev acme-dev again
assert_rc 1 'an empty note: again stops'
assert_contains "$T_ERR" 'one line "migration <name>"' 'with the same help'
nothing_ran 'an empty note'
printf 'release %s\nbackup /x/acme-dev-backup-20270116T031500Z-mariadb.tar.gz\nmigration Version20270115120000\nend\n' "$fourth" > "$base/.deploy-maintenance"; brought
admin '' dev acme-dev status
assert_not_contains "$T_OUT" CLOSED 'a note whose migration the running release knows does not call the site closed'
assert_contains "$T_OUT" 'is out of date' 'but is named'
admin '1\nno\n' dev acme-dev back
assert_contains "$T_OUT" 'You can return to:' 'and is in nobody'"'"'s way'
rm "$base/.deploy-maintenance"; mv "$here/backend" "$T_DIR/brought-aside"

# ---- the release that runs is from before v3.9.0: the script of a newer one does the work ----
ln -sfn "$base/releases/$third" "$base/current"; echo "$third develop" > "$state/acme-dev/deployed"
older_script() { printf '#!/bin/bash\n# Deployment freshness guard v1.\ntouch "%s"\necho "skipped: newer deploy exists"\n' "$canary"; }
older_script > "$base/releases/$third/bin/deploy-host.sh"
admin 'develop\n' dev acme-dev again
assert_rc 0 'again for a release whose own script does not know the words'
assert_contains "$calls" "host-script $base $third " 'starts that release'
[ ! -e "$canary" ] && pass 'not with its own script' || fail 'its own script ran'
ln -sfn "$base/releases/$fourth" "$base/current"
for file in "$base"/releases/*/bin/deploy-host.sh; do older_script > "$file"; done
before=$(cd "$base" && find . -type f -exec cksum {} + | sort)
admin 'develop\n' dev acme-dev again
assert_rc 2 'without any newer release on the host it is refused'
assert_contains "$T_ERR" 'no newer one is on this host' 'with the reason'
assert_eq "$before" "$(cd "$base" && find . -type f -exec cksum {} + | sort)" 'and nothing was changed'
[ ! -e "$canary" ] && pass 'and no old script ran' || fail 'an old script ran'
for id in "$sha" "$third" "$fourth"; do [ ! -d "$base/releases/$id" ] || "$STUB_REAL_GIT" -C "$server" show "$id:bin/deploy-host.sh" > "$base/releases/$id/bin/deploy-host.sh"; done
call "deploy dev $fourth"; assert_rc 0 'control: the newest runs again'

# ---- a repair: somebody has changed the files of the running release, and its mark says that it was created here ----
assert_file "$state/acme-dev/releases/$fourth" 'control: the mark of the release is there'
printf '#!/bin/bash\n# Deployment freshness guard v1.\ntouch "%s"\n' "$canary" > "$here/bin/deploy-host.sh"; echo 'services: { php: { privileged: true } }' > "$here/docker/compose.yml"; : > "$here/.deploy-built"
call "deploy dev $fourth"
assert_contains "$T_OUT" 'already running' 'control: the job leaves the running release alone'
admin 'develop\n' dev acme-dev again
assert_rc 0 'the administrator repeats the deployment'
[ ! -e "$canary" ] && pass 'the changed script did not run' || fail 'the changed script ran'
mkdir "$T_DIR/commit"; "$STUB_REAL_GIT" -C "$server" archive "$fourth" | tar -xf - -C "$T_DIR/commit"
run diff -r --exclude='.deploy-*' "$T_DIR/commit" "$here"
assert_rc 0 'the files of the release are the ones of the commit'
assert_eq develop "$(cat "$here/.deploy-version")" 'its version is known as before'
assert_file "$here/.deploy-built" 'and its images are not built again'
assert_eq '' "$(find "$base/releases" "$base/tmp" -mindepth 1 -maxdepth 1 -name '*.old' -o -name '*.new')" 'nothing of the exchange is left'
printf '#!/bin/bash\ntouch "%s"\n' "$canary" > "$here/bin/deploy-host.sh"
mv "$state/acme-dev/mirror.git" "$T_DIR/mirror-aside"; "$STUB_REAL_GIT" init -q --bare "$state/acme-dev/mirror.git"
before=$(cd "$base" && find . | LC_ALL=C sort; cat "$here/bin/deploy-host.sh")
admin 'develop\n' dev acme-dev again
assert_rc 2 'a commit that is not in the mirror any more cannot be repeated'
assert_contains "$T_ERR" 'is not in the mirror any more' 'the reason is named'
assert_eq "$before" "$(cd "$base" && find . | LC_ALL=C sort; cat "$here/bin/deploy-host.sh")" 'and nothing was changed'
[ ! -e "$canary" ] && pass 'nor was anything of it run' || fail 'the changed script ran'
mv "$state/acme-dev/mirror.git" "$T_DIR/empty-mirror"; mv "$T_DIR/mirror-aside" "$state/acme-dev/mirror.git"
admin 'develop\n' dev acme-dev again
assert_rc 0 'control: with the commit it works'

# ---- moving a stack of the older set-up ----
older_stack "$fourth"
path_line=$(grep '^PATH=' "$etc/$account/dev.conf")
set_path() { sed "s#^PATH=.*#$1#" "$etc/$account/dev.conf" > "$T_DIR/c"; cat "$T_DIR/c" > "$etc/$account/dev.conf"; }
refused_move() { # $1 text, $2 description: nothing was stopped or moved
  move 'acmeshop-dev\n'
  assert_rc 2 "$2"
  assert_contains "$T_ERR" "$1" "$2: the reason is named"
  assert_not_contains "$stubstate/docker-calls" 'compose' "$2: the site was not stopped"
  assert_file "$old/docker-data/media/private/a1/original" "$2: nothing was moved"
}
mkdir "$T_DIR/tools"; for tool in awk cat chmod cp cut date df du env find grep id ls mkdir mktemp mv rm rmdir sed sort sync tail tr; do ln -s "$(command -v $tool)" "$T_DIR/tools/$tool"; done
set_path "PATH=$T_DIR/tools"
layout; refused_move 'is not in the PATH of the configuration' 'a tool that is missing'
set_path "$path_line:/usr/sbin:/sbin"
layout; call "deploy dev $fourth"
assert_rc 2 'control: the wrapper refuses the stack before the move'
layout; with_stub flock_busy 1 move 'acmeshop-dev\n'
assert_rc 1 'adopt waits for a deployment as well'
layout; printf 'acmeshop-dev_media %s /m/media\n' "$old/elsewhere" > "$stubstate/volumes"; refused_move 'missing or empty' 'a volume whose folder is not there'
layout; rm -r "$old/docker-data/mail/2026"; refused_move 'missing or empty' 'a volume with an empty folder'
layout; echo "MAIL_VOLUME_PATH=$old/docker-data/mail" >> "$old/.env"; refused_move 'names the former directory' 'an absolute path in the .env'
layout; sed 's/^APP_NAME=.*/APP_NAME=other/' "$old/.env" > "$T_DIR/c"; cat "$T_DIR/c" > "$old/.env"; refused_move 'belongs to another stack' 'the directory of another stack'
layout; rm "$old/current"; ln -s /etc "$old/current"; refused_move 'is not a link to a release' 'a current link that leads elsewhere'
layout; mkdir "$new"; echo x > "$new/file"; refused_move 'exists and is not empty' 'a place that is taken'
layout; chmod 777 "$T_DIR/srv"; refused_move 'can be written by others' 'a place below a directory that others can write'; chmod 755 "$T_DIR/srv"
layout; make_stub awk <<'SH'
#!/bin/bash
# What is mounted: a volume of the stack with its folder as the source, which is no mount in the stack, and what the test names.
if [ "${!#}" = /proc/self/mountinfo ]; then
  printf '%s\n' '40 36 98:1 @@OLD@@/docker-data/media /var/lib/docker/volumes/x/_data rw - ext4 /dev/a rw' "$(cat @@STATE@@/mounted)" > @@STATE@@/mountinfo
  set -- "${@:1:$#-1}" @@STATE@@/mountinfo
fi
PATH=/usr/bin:/bin exec awk "$@"
SH
sed "s#@@OLD@@#$old#" "$T_DIR/stubs/awk" > "$T_DIR/c"; cat "$T_DIR/c" > "$T_DIR/stubs/awk"
if [ -e /proc/self/mountinfo ]; then
  echo "41 36 98:2 / $old/docker-data/media rw - ext4 /dev/b rw" > "$stubstate/mounted"
  refused_move "$old/docker-data/media is a disk or folder of its own" 'a disk that is mounted in the stack'
  : > "$stubstate/mounted"; move 'acmeshop-dev\n'
  assert_rc 0 'control: without one the stack moves'
fi
rm "$T_DIR/stubs/awk"; hash -r
# "docker compose down" finds nothing: the site is stopped already, or it runs elsewhere and goes on writing.
layout; : > "$stubstate/workers"; admin 'acmeshop-dev\n' dev acmeshop-dev adopt "$old"
assert_rc 2 'nothing of the stack runs here: the name alone does not start the move'
assert_contains "$T_OUT" 'NOTHING OF acmeshop-dev RUNS in the Docker of root' 'and the reason is named'
assert_file "$old/docker-data/media/private/a1/original" 'nothing was moved'
move 'acmeshop-dev\n'
assert_rc 0 'control: whoever knows that it is stopped goes on'
layout; : > "$old/tmp/deploy.lock"
with_stub flock_busy 6 move 'acmeshop-dev\n'
assert_rc 1 'a deployment of the older set-up that still runs stops the move'
assert_contains "$T_ERR" 'a deployment of the older set-up is still running' 'with the reason'
assert_not_contains "$stubstate/docker-calls" compose 'and nothing was stopped'
move 'acmeshop-dev\n'
assert_rc 0 'control: when it has ended the stack moves'
# It ends while the move waits for its lock: the release that it switched to is the one that counts.
layout; : > "$old/tmp/deploy.lock"
later=$(commit_on develop 'a later release of the older set-up'); work_git push -q -f "$server" "$fourth:refs/heads/develop"
cat > "$stubstate/at_lock" <<SH
[ "\$(tail -n 1 "$stubstate/flock-calls" | sed 's/.* //')" = 6 ] || exit 0
cp -Rp "$old/releases/$older_commit" "$old/releases/$later"; ln -sfn "$old/releases/$later" "$old/current"
SH
move 'acmeshop-dev\n'; : > "$stubstate/at_lock"
assert_rc 0 'a deployment of the older set-up that ends in this moment does not stop the move'
assert_eq "$new/releases/$later" "$(readlink "$new/current")" 'and the release that it switched to is still the current one'
layout; move 'yes\n'
assert_rc 2 'the name of the stack has to be typed'
assert_not_contains "$stubstate/docker-calls" 'docker compose' 'and nothing was stopped without it'
layout; before=$(cd "$old/docker-data" && find . -type f -exec shasum {} + | sort)
move 'acmeshop-dev\n'
assert_rc 0 'the stack moves'
[ ! -e "$old" ] && pass 'the former directory is gone' || fail 'the former directory is still there'
assert_eq "$before" "$(cd "$new/docker-data" && find . -type f -exec shasum {} + | sort)" 'every file of media and mail came along'
assert_eq "$new/releases/$fourth" "$(readlink "$new/current")" 'current names the new place'
assert_eq acmeshop-dev_mariadb_data "$(cut -d' ' -f1 "$stubstate/volumes")" 'the names of the two folders went, the volume of the database stays'
assert_eq -rw------- "$(ls -l "$new/.env" | cut -c1-10)" 'the .env is closed'
assert_contains "$T_OUT" "start the deployment job for $fourth" 'the next step is named'
call "deploy dev $fourth"
assert_rc 0 'the deployment through the wrapper succeeds at the new place'
assert_contains "$calls" "host-script $new $fourth" 'with the new directory'
# Interrupted after the move, for example by a lost connection: the same command goes on.
layout; mv "$old" "$new"
move 'acmeshop-dev\n'
assert_rc 0 'an interrupted move goes on when the command is repeated'
assert_eq "$new/releases/$fourth" "$(readlink "$new/current")" 'and reaches its end'
assert_eq acmeshop-dev_mariadb_data "$(cut -d' ' -f1 "$stubstate/volumes")" 'the volumes as well'

# ---- what lies in the former directory comes from somebody else: root changes nothing that leads out of it (R-95-92) ----
# On one file system and between two: the stand-in refuses the hard link with which the script tries it.
real_ln=$(PATH=/usr/bin:/bin command -v ln)
printf '#!/bin/bash\ncase "$*" in *.probe) [ "$(cat "%s")" = 1 ] || exit 1 ;; esac\nexec %s "$@"\n' "$stubstate/file_systems" "$real_ln" > "$T_DIR/stubs/ln"; chmod +x "$T_DIR/stubs/ln"
foreign="$T_DIR/foreign"; mkdir -m 700 "$foreign"; mkdir -m 700 "$foreign/folder"; echo untouched > "$foreign/file"; chmod 640 "$foreign/file"
aside() { mv "$@" "$(mktemp -d "$T_DIR/aside.XXXXXX")/"; }
plant() { # $1 what a former owner left in the directory
  case "$1" in
    'a link at the marker') "$real_ln" -s "$foreign/file" "$old/.adopted-from" ;;
    'a link to nothing at the marker') "$real_ln" -s "$foreign/new" "$old/.adopted-from" ;;
    'a file at the marker') printf '%s\n' "$old" > "$old/.adopted-from" ;;
    'a link at docker-data') aside "$old/docker-data"; "$real_ln" -s "$foreign/folder" "$old/docker-data" ;;
    'a link at a folder in docker-data') aside "$old/docker-data/media"; "$real_ln" -s "$foreign/folder" "$old/docker-data/media" ;;
    'a link deep in the media') "$real_ln" -s "$foreign/folder" "$old/docker-data/media/private/a1/link" ;;
    'a link at the logs') "$real_ln" -s "$foreign/folder" "$old/logs" ;;
    'a link in a release') "$real_ln" -s "$foreign/file" "$old/releases/$fourth/link" ;;
    'a second name of a foreign file') "$real_ln" "$foreign/file" "$old/notes" ;;
    'a second name of a foreign file in the media') "$real_ln" "$foreign/file" "$old/docker-data/media/private/a1/second" ;;
    'a pipe') mkfifo "$old/docker-data/pipe" ;;
  esac
}
no_second_name() { [ ! -e "$old/notes" ] || aside "$old/notes"; [ ! -e "$old/docker-data/media/private/a1/second" ] || aside "$old/docker-data/media/private/a1/second"; }
state_of() { (cd "$foreign" && find . | LC_ALL=C sort; ls -ldn . file folder | awk '{ print $1, $3, $4 }'; cat file; find . -cnewer "$T_DIR/moment"); } # and what has changed since
for file_systems in 1 2; do
  echo "$file_systems" > "$stubstate/file_systems"
  while IFS='|' read -r what name; do
    layout; plant "$what"; sleep 0.1; touch "$T_DIR/moment"; before=$(state_of)
    [ "$what" = 'a link at docker-data' ] || [ "$what" = 'a link at a folder in docker-data' ] || refused_move 'lies what root must not change' "$what, $file_systems file system(s)"
    move 'acmeshop-dev\n'
    assert_rc 2 "$what, $file_systems file system(s): refused"
    assert_contains "$T_ERR" "$name" "$what, $file_systems file system(s): it is in the list"
    assert_not_contains "$stubstate/docker-calls" compose "$what, $file_systems file system(s): the site was not stopped"
    assert_eq "$before" "$(state_of)" "$what, $file_systems file system(s): nothing outside has changed"
    assert_eq '' "$(ls -A "$T_DIR/srv")" "$what, $file_systems file system(s): nothing lies at the new place"
  done <<'CASES'
a link at the marker|./.adopted-from
a link to nothing at the marker|./.adopted-from
a file at the marker|./.adopted-from (not made by this script)
a link at docker-data|./docker-data
a link at a folder in docker-data|./docker-data/media
a link deep in the media|./docker-data/media/private/a1/link
a link at the logs|./logs
a link in a release|/link
a second name of a foreign file|./notes (has a second name elsewhere)
a second name of a foreign file in the media|./docker-data/media/private/a1/second (has a second name elsewhere)
a pipe|./docker-data/pipe
CASES
  no_second_name
  layout; mv "$old" "$old-real"; "$real_ln" -s "$old-real" "$old"
  refused_move 'is not a directory' "a link at the directory of the stack itself, $file_systems file system(s)"
  # Two names inside the stack are no way out of it: the application has them for a moment while it publishes a picture.
  layout; "$real_ln" "$old/docker-data/media/private/a1/original" "$old/docker-data/media/private/a1/again"
  move 'acmeshop-dev\n'
  assert_rc 0 "two names of one file inside the stack move along, $file_systems file system(s)"
  # Planted after the first look, while the site goes down.
  layout; touch "$T_DIR/moment"; before=$(state_of)
  printf 'ln -s "%s" "%s"\nln -s "%s" "%s"\n' "$foreign/folder" "$old/logs" "$foreign/file" "$old/.adopted-from" > "$stubstate/at_down"
  move 'acmeshop-dev\n'
  : > "$stubstate/at_down"
  assert_rc 1 "links that appear while the site goes down stop the move, $file_systems file system(s)"
  assert_contains "$T_ERR" './logs' "late links, $file_systems file system(s): they are in the list"
  assert_contains "$T_ERR" 'nothing is lost' "late links, $file_systems file system(s): the person learns what it means for the site"
  assert_eq "$before" "$(state_of)" "late links, $file_systems file system(s): nothing outside has changed"
  place=$new; [ -d "$new" ] || place=$old
  aside "$place/logs" "$place/.adopted-from"
  move 'acmeshop-dev\n'
  assert_rc 0 "late links, $file_systems file system(s): without them the same command goes on to the end"
  assert_file "$new/docker-data/media/private/a1/original" "late links, $file_systems file system(s): with every file"
  assert_eq acmeshop-dev "$(ls -A "$T_DIR/srv")" "late links, $file_systems file system(s): nothing else is left"

  # Something of somebody else can have the name of the copy or of the probe. Only what a move from this directory has marked goes.
  for mark in none another; do
    layout; mkdir -m 700 "$new.part"; echo canary > "$new.part/file"; [ "$mark" = none ] || printf '%s\n' "$T_DIR/home/somebody" > "$new.part/.part-of"
    refused_move 'is not the copy of a move from' "a folder at the name of the copy, mark: $mark, $file_systems file system(s)"
    assert_eq canary "$(cat "$new.part/file")" "mark $mark, $file_systems file system(s): the folder is as it was"
  done
  layout; echo canary > "$new.probe"
  refused_move 'is in the way' "a file at the name of the probe, $file_systems file system(s)"
  assert_eq canary "$(cat "$new.probe")" "$file_systems file system(s): the file is as it was"
  layout; mkdir -m 700 "$new.part" "$new.part/stack"; echo half > "$new.part/stack/file"; printf '%s\n' "$old" > "$new.part/.part-of"
  move 'acmeshop-dev\n'
  assert_rc 0 "the rest of an interrupted copy stops nothing, $file_systems file system(s)"
  assert_eq acmeshop-dev "$(ls -A "$T_DIR/srv")" "$file_systems file system(s): and it goes"
  layout; cp -Rp "$old" "$new"; (umask 077; printf '%s\n' "$old" > "$new/.adopted-from"); mkdir -m 700 "$new.part"; echo canary > "$new.part/file"
  move 'acmeshop-dev\n'
  assert_rc 0 "a move that has its copy goes to its end beside a foreign folder, $file_systems file system(s)"
  assert_eq canary "$(cat "$new.part/file")" "$file_systems file system(s): and leaves that folder alone"
  assert_contains "$T_ERR" "Notice: $new.part stays" "$file_systems file system(s): and says so"
done
mv "$T_DIR/stubs/ln" "$T_DIR/ln-stub"; hash -r

# ---- a stack that lies in its place already and belongs to somebody else ----
in_place() { layout; mv "$old" "$new"; "$real_ln" -sfn "$new/releases/$fourth" "$new/current"; chmod 775 "$new"; echo x > "$new/.deploy-environment"; chmod 664 "$new/.deploy-environment"; }
in_place; "$real_ln" -s "$foreign/folder" "$new/logs"
move 'acmeshop-dev\n' "$new"
assert_rc 2 'a link in a stack that stays where it is stops as well'
assert_contains "$T_ERR" './logs' 'and is named'
in_place; move 'acmeshop-dev\n' "$new"
assert_rc 0 'a stack in its place is given to root'
assert_not_contains "$stubstate/docker-calls" compose 'and the site keeps running'
assert_eq 'drwxr-x--- -rw-------' "$(ls -ld "$new" | cut -c1-10) $(ls -l "$new/.env" | cut -c1-10)" 'the directory and the .env are closed'
call "deploy dev $fourth"
assert_rc 0 'and the next deployment takes it'
# The stack goes back to its former owner and comes again: what was written down before says nothing about its files now.
printf '#!/bin/bash\ntouch "%s"\n' "$canary" > "$new/releases/$fourth/bin/docker-list.sh"
move 'acmeshop-dev\n' "$new"
assert_rc 0 'a second time'
assert_eq '' "$(ls -A "$state/acmeshop-dev/releases")$(cat "$state/acmeshop-dev/deployed")" 'forgets what was known about the releases'
call "deploy dev $fourth"
assert_not_contains "$T_OUT" 'already running' 'so the job deploys and does not believe that everything is done'
assert_contains "$calls" "host-script $new $fourth" 'control: it has deployed'
[ ! -e "$new/releases/$fourth/bin/docker-list.sh" ] && pass 'from files that were made anew, the running release included' || fail 'a file of the former owner is still in the release'

if grep -qF synthetic-host-secret "$T_OUT" "$T_ERR" "$stubstate/docker-calls"; then fail 'a secret of the .env leaked'; else pass 'no secret of the .env was shown'; fi
finish
