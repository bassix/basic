#!/bin/bash
# The maintenance page around a migration that the previous release cannot serve on (#2095): which releases ask for it, from when to
# when visitors get 503 instead of an error, and what a failure leaves behind. The page itself is in caddy-edge.test.sh. Stubs only.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
: "${DEPLOY_CALLS:?}" "${base:?}"
list=backend/migrations/needs-maintenance.txt
# A release brings the file of every migration it lists, as bin/check/breaking-migrations.php demands, and one that takes a line back takes the file
# back. Without a list nothing changes: that is a release from before the lists.
release() { # $1 message; commits the work tree of the repository, unpacks the release on the host and prints the commit
  local id name kind
  mkdir -p "$repo/backend/migrations/mariadb/core"
  if [ -e "$repo/$list" ]; then
    rm -f "$repo"/backend/migrations/mariadb/*/Version2027*.php
    for kind in core project; do
      [ "$kind" = core ] && name=$repo/$list || name=$repo/backend/migrations/mariadb/project/needs-maintenance.txt
      for name in $(sed -e 's/#.*//' "$name" 2>/dev/null); do echo '<?php' > "$repo/backend/migrations/mariadb/$kind/$name.php"; done
    done
  fi
  git -C "$repo" add -A bin docker backend
  git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -q --allow-empty -m "$1"
  id=$(git -C "$repo" rev-parse HEAD)
  mkdir -p "$base/releases/$id"
  git -C "$repo" archive "$id" | tar -xf - -C "$base/releases/$id"
  printf '%s\n' "$id"
}
mkdir -p "$base/tmp" "$repo/backend/migrations/mariadb/project"
note="$base/.deploy-maintenance"
host() { # $1 commit: the host script as bin/deploy-root.sh calls it
  export STUB_NEW_TAG="sha-${1:0:12}"
  : > "$DEPLOY_CALLS"; : > "$DEPLOY_CALLS.visitors"
  rm -f "$T_OUT" # the copy of a deployment that was killed can still write its last lines into the old one
  run bash "$base/releases/$1/bin/deploy-host.sh" "$base" "$1" https://deploy.invalid:10210 5 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic verified
}
visitors() { sort -u "$DEPLOY_CALLS.visitors" | paste -sd, -; }
workers() { sort "$DEPLOY_CALLS.workers" | paste -sd, -; }
mark() { [ -e "$DEPLOY_CALLS.mark" ] && echo on || echo off; }
line_of() { grep -nF -- "$1" "$DEPLOY_CALLS" | head -n 1 | cut -d: -f1; }
before() { # $1 first text, $2 second text, $3 description
  local first second
  first=$(line_of "$1"); second=$(line_of "$2")
  if [ -n "$first" ] && [ -n "$second" ] && [ "$first" -lt "$second" ]; then pass "$3"; else fail "$3 (lines '$first' and '$second')"; fi
}

# ---- no declaration: the page covers only the switch ----
printf '# only a comment\n\n' > "$repo/$list"
one=$(release one)
host "$one"
assert_rc 0 'the first deployment succeeds'
before '--entrypoint sh caddy -c mkdir' ' up -d --no-build --wait' 'the first Caddy starts with the mark on its volume'
printf '# Version20270101000000 is only mentioned here\n' > "$repo/$list"
two=$(release two)
host "$two"
assert_rc 0 'a deployment without a declared migration succeeds'
before 'app:seed' 'touch /data/maintenance/on' 'a comment is no declaration: migration and seed stay open'
before 'touch /data/maintenance/on' 'stop -t 5 nginx' 'the page stands before the switch'
[ ! -s "$DEPLOY_CALLS.exposed" ] && pass 'both releases passed inside before serving' || fail 'a visitor saw an unchecked release'
assert_eq '' "$(cat "$DEPLOY_CALLS.workers-during-backup")" 'the workers stand still while the backup copies media and mail'
before 'stop -t 60 basic-dev_worker basic-dev_media-worker' 'backup args=' 'they stop before it'
before 'start basic-dev_worker basic-dev_media-worker' 'doctrine:migrations:migrate' 'and run again before the migration'
assert_eq 200,503 "$(visitors)" 'visitors get a release or, for the seconds of the switch, the page, and never an error'

# ---- a declared migration ----
export STUB_BREAKING=1
printf 'Version20270115120000   # renames a column\n' > "$repo/$list"
three=$(release three)
STUB_POLICY_FAIL=1 host "$three"
assert_rc 1 'a refused restart policy stops a breaking deployment'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'no migration with workers that may restart'
assert_eq off "$(mark)" 'the former site remains open'
assert_eq media-worker,worker "$(workers)" 'the former workers resume'
before 'start basic-dev_worker basic-dev_media-worker' 'rm -f /data/maintenance/on' 'recovery starts both workers before reopening'
[ ! -e "$note" ] && pass 'a refused policy leaves no maintenance note' || fail 'the failed transition left the site closed'
host "$three"
assert_rc 0 'a deployment with a declared migration succeeds'
assert_contains "$T_OUT" 'Migrations that the previous release cannot serve on: Version20270115120000' 'the log names the migration'
before 'backup args=' 'update --restart=unless-stopped basic-dev_worker basic-dev_media-worker' 'the backup can recover until it ends'
before 'touch /data/maintenance/on' 'update --restart=unless-stopped basic-dev_worker basic-dev_media-worker' 'backup recovery lasts until the maintenance page is on disk'
before 'update --restart=unless-stopped basic-dev_worker basic-dev_media-worker' 'doctrine:migrations:migrate' 'both workers lose automatic recovery before the schema changes'
before 'backup args=' 'touch /data/maintenance/on' 'the backup still runs while the site is open'
before 'touch /data/maintenance/on' 'doctrine:migrations:migrate' 'the page stands before the migration'
before 'stop -t 60 basic-dev_worker basic-dev_media-worker' 'doctrine:migrations:migrate' 'both workers stop before the migration'
assert_not_contains "$DEPLOY_CALLS" 'start basic-dev_worker' 'and the old ones do not start again'
assert_eq media-worker,worker "$(workers)" 'the workers of the new release run at the end'
[ ! -e "$note" ] && pass 'the note is gone after the success' || fail 'the note of the maintenance stays after a success'
before 'https://127.0.0.1:8443/api/health' 'touch /data/maintenance/on' 'the address that opens the site again is asked before the page goes on'
asked=$(grep -nF 'https://127.0.0.1:8443/api/health' "$DEPLOY_CALLS" | tail -n 1 | cut -d: -f1)
[ "$asked" -gt "$(line_of ' up -d --no-build --wait')" ] && pass 'the new release is asked from inside the container' || fail 'the new release is not asked from inside'
[ "$asked" -lt "$(line_of 'rm -f /data/maintenance/on')" ] && pass 'the page goes only after the answer' || fail 'the page goes without an answer'
before 'curl tag=' '--entrypoint curl' 'the published listener answers with the page before the private route checks'
before '--entrypoint curl' 'rm -f /data/maintenance/on' 'the public routes pass before the page goes'
assert_not_contains "$DEPLOY_CALLS.visitors" 500 'no visitor sees an error of the previous release on the new schema'
assert_contains "$DEPLOY_CALLS.visitors" 503 'visitors get the page meanwhile'
assert_eq 200 "$(tail -n 1 "$DEPLOY_CALLS.visitors")" 'the site is open at the end'
assert_eq off "$(mark)" 'no mark remains'
four=$(release four)
host "$four"
assert_rc 0 'the next release with the same list deploys'
before 'app:seed' 'touch /data/maintenance/on' 'a migration that the running release already names leaves the site open through seed'
# Control: without the declaration the same migration is an error for visitors.
printf 'Version20270115120000\n' > "$repo/$list"
undeclared=$(release undeclared)
host "$undeclared"
assert_contains "$DEPLOY_CALLS.visitors" 500 'control: an undeclared breaking migration is seen as a 500'

# ---- a project declares its own migrations beside them ----
printf 'Version20270201000000\n' > "$repo/backend/migrations/mariadb/project/needs-maintenance.txt"
five=$(release five)
host "$five"
assert_rc 0 'a release with a declared project migration deploys'
assert_contains "$T_OUT" 'cannot serve on: Version20270201000000' 'only the new name is listed'
assert_not_contains "$DEPLOY_CALLS.visitors" 500 'the page covers the project migration as well'

# ---- after a listed migration has started, a failure opens nothing and starts nothing old ----
printf 'Version20270115120000\nVersion20270301000000\n' > "$repo/$list"
six=$(release six)
closed() { # $1 what failed
  assert_rc 1 "$1: the deployment fails"
  assert_eq on "$(mark)" "$1: the page stays"
  assert_eq 503 "$(tail -n 1 "$DEPLOY_CALLS.visitors")" "$1: the last visitor sees the page and no error"
  assert_not_contains "$DEPLOY_CALLS.visitors" 500 "$1: nobody saw an error"
  assert_eq '' "$(workers)" "$1: no worker runs"
  assert_eq "$base/releases/$five" "$(readlink "$base/current")" "$1: current names the last release that passed its check"
  assert_not_contains "$T_OUT" 'Rollback restored' "$1: nothing older was started"
  if grep -F ' up -d' "$DEPLOY_CALLS" | grep -qF "tag=sha-${five:0:12}"; then fail "$1: the former release was started"; else pass "$1: no container of the former release was started"; fi
  assert_contains "$T_OUT" 'Way 1, first choice: repeat' "$1: the log names the first way"
  assert_contains "$T_OUT" 'On MariaDB a migration that stopped halfway usually cannot be repeated because its first tables already exist.' "$1: MariaDB can already have created tables"
  assert_contains "$T_OUT" 'Use Way 2 in that case.' "$1: then restore"
  assert_contains "$T_OUT" 'Way 2: restore the backup from before the migration. Also choose this if you need the former release now.' "$1: and the second"
  assert_contains "$T_OUT" '/backups/basic-backup-20270101T000000Z-mariadb.tar.gz' "$1: with the backup from before the migration"
  assert_contains "$T_OUT" 'no older release can work with (Version20270301000000)' "$1: and the migration"
  assert_not_contains "$T_OUT" 'THIS FILE IS GONE' "$1: which is still there"
}
export STUB_BACKUP_NAME=20270101T000000Z
STUB_MIGRATE_FAIL=1 host "$six"
closed 'the migration fails'
assert_contains "$DEPLOY_CALLS" ' protect=' 'control: the call of the backup is recorded'
assert_not_contains "$DEPLOY_CALLS" ' protect=basic-backup' 'the first attempt has no archive to protect yet'
# The next attempts back up a schema that is half new. The backup to restore stays the first one.
export STUB_BACKUP_NAME=20270103T000000Z
STUB_SEED_FAIL=1 host "$six"
closed 'the base data fails'
assert_contains "$T_OUT" 'this deployment continues from there' 'a repetition says that it continues'
assert_contains "$DEPLOY_CALLS" ' protect=basic-backup-20270101T000000Z-mariadb.tar.gz' 'the backup of a repetition never removes the one from before the migration'
STUB_UP_FAIL=1 host "$six"; closed 'the new containers do not start'
STUB_HEALTH_FAIL=1 host "$six"; closed 'the new release does not answer'
STUB_INSIDE_COMMIT=0123456789ab host "$six"; closed 'another release answers than the deployed one'
STUB_CURL_FAIL=1 host "$six"; closed 'the published listener fails while the page stands'
STUB_BACKUP_FAIL=1 host "$six"; closed 'the backup of the repetition fails'
STUB_POLICY_FAIL=1 host "$six"; closed 'a refused policy on a retry cannot reopen a closed site'
assert_not_contains "$DEPLOY_CALLS" 'start basic-dev_worker' 'no old worker starts on a failed retry'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'the retry stops before another migration'
# The backup was put back, and the restore died before its last replay: the former release does not start, although its own backup knows no such mark.
for word in '' 1; do
  STUB_MAILS=.restore-deletions-run.Ab12Cd.jsonl DEPLOY_BACKUP_RESTORED=$word DEPLOY_BACK_WITHOUT_BACKUP=$word host "$([ -n "$word" ] && echo "$five" || echo "$six")"
  closed "a restore was not finished${word:+, and an administrator says that the backup is back}"
  assert_contains "$T_OUT" 'A restore of this stack was not finished' 'the log says why'
  assert_not_contains "$DEPLOY_CALLS" 'bin/backup.sh --runtime' 'before the backup'
done
STUB_BACKUP_DAMAGED=mail/deletions.jsonl STUB_SEED_FAIL=1 host "$six"; closed 'a list of erasures is damaged meanwhile, and the base data fails'
assert_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'the damaged list does not stop a repetition: the backup from before the migration leads back'
STUB_BACKUP_GONE=1 STUB_SEED_FAIL=1 host "$six"
assert_contains "$T_OUT" 'THIS FILE IS GONE' 'the log says it when the backup from before the migration is missing'
STUB_PHP_DOWN=1 STUB_SEED_FAIL=1 host "$six"
assert_not_contains "$T_OUT" 'THIS FILE IS GONE' 'a container that does not answer proves nothing'
# No detour around the two ways: neither the former release, nor one that takes the change back in its code only, nor "back".
host "$five"
closed 'the former release is deployed'
assert_contains "$T_OUT" "Refusing $five: an earlier deployment started Version20270301000000, and this release does not bring it" 'the refusal says why'
printf 'Version20270115120000\n' > "$repo/$list"
reverted=$(release reverted)
host "$reverted"
closed 'a release that takes the migration back'
printf 'Version20270115120000\nVersion20270301000000\n' > "$repo/$list"
# Way 1: the repetition opens the site.
host "$six"
assert_rc 0 'the repetition succeeds'
assert_eq off "$(mark)" 'and the site is open'
assert_eq 200 "$(tail -n 1 "$DEPLOY_CALLS.visitors")" 'for visitors as well'
assert_eq media-worker,worker "$(workers)" 'the workers run'
[ ! -e "$note" ] && pass 'the note is gone' || fail 'the note stays'
# The same after a deployment that was killed in the middle of the migration; the next release continues it.
printf 'Version20270115120000\nVersion20270301000000\nVersion20270302000000\n' > "$repo/$list"
seven=$(release seven)
STUB_KILL=1 host "$seven"
[ "$T_RC" -ne 0 ] && pass 'control: the deployment was killed' || fail 'the deployment was not killed'
assert_eq on "$(mark)" 'the page stays after a kill'
assert_eq '' "$(workers)" 'and the watcher starts no old worker on the new schema'
repaired=$(release repaired)
host "$repaired"
assert_rc 0 'the next release repairs it'
assert_eq off "$(mark)" 'and opens the site'
# A failure of an ordinary deployment is what it was: the former release serves, its workers run.
export STUB_BREAKING=0
ordinary=$(release ordinary)
STUB_MIGRATE_FAIL=1 host "$ordinary"
assert_rc 1 'an ordinary migration fails'
assert_contains "$T_OUT" "The release $repaired still serves" 'the former release still serves'
assert_eq media-worker,worker "$(workers)" 'with its workers'
STUB_BACKUP_FAIL=1 host "$ordinary"
assert_rc 1 'a failed backup stops the deployment'
assert_eq media-worker,worker "$(workers)" 'and the workers run again'
assert_not_contains "$T_OUT" 'the site is closed' 'without an alarm'
: > "$DEPLOY_CALLS.served"
STUB_HEALTH_FAIL=1 host "$ordinary"
assert_contains "$T_OUT" "Rollback restored $repaired" 'a release that does not answer is rolled back as before'
assert_eq '200 503 200' "$(uniq "$DEPLOY_CALLS.visitors" | paste -sd' ' -)" 'the page stands continuously through retries and rollback'
assert_eq "sha-${repaired:0:12}" "$(sort -u "$DEPLOY_CALLS.served")" 'only the former release reached visitors'
before '--force-recreate --wait' 'rm -f /data/maintenance/on' 'rollback replaces the ill release before opening'
: > "$DEPLOY_CALLS.served"
STUB_PARTIAL=1 host "$ordinary"
assert_rc 1 'a failed download cannot pass even with version and commit in the partial body'
assert_eq "sha-${repaired:0:12}" "$(sort -u "$DEPLOY_CALLS.served")" 'a partial answer leaves the candidate hidden'
: > "$DEPLOY_CALLS.served"
STUB_ROUTE_FAIL=1 host "$ordinary"
assert_rc 1 'a page failure after successful loopback health fails the release'
assert_eq "sha-${repaired:0:12}" "$(sort -u "$DEPLOY_CALLS.served")" 'only the former release served during a page failure'
# A page that somebody switched on by hand goes with the next deployment that passes its check.
: > "$DEPLOY_CALLS.mark"
host "$ordinary"
assert_rc 0 'a deployment under a page that was set by hand succeeds'
assert_eq off "$(mark)" 'and opens the site'

# ---- the first release with the lists, on a host that ran these migrations long ago ----
# The release before it has the files and names nothing. Every host meets this once.
listed=$(cat "$repo/$list")
rm "$repo/$list" "$repo/backend/migrations/mariadb/project/needs-maintenance.txt"
former=$(release former)
host "$former"
assert_rc 0 'control: a release from before the lists runs'
printf '%s\n' "$listed" > "$repo/$list"; printf 'Version20270201000000\n' > "$repo/backend/migrations/mariadb/project/needs-maintenance.txt"
lists=$(release lists)
STUB_HEALTH_FAIL=1 host "$lists"
assert_rc 1 'the first release with the lists does not answer'
assert_contains "$T_OUT" "Rollback restored $former" 'and is rolled back'
assert_eq media-worker,worker "$(workers)" 'the workers of the former release run'
assert_eq 200 "$(tail -n 1 "$DEPLOY_CALLS.visitors")" 'visitors see the site'
before 'app:seed' 'touch /data/maintenance/on' 'no migration was new: only the switch needs the page'
[ ! -e "$note" ] && pass 'nothing is noted' || fail 'a migration that ran long ago is noted as started'
host "$lists"
assert_rc 0 'the repetition succeeds'
assert_not_contains "$T_OUT" 'cannot serve on' 'and names no migration'
back() { # $1 commit: the way back as bin/deploy-admin.sh calls it
  export STUB_NEW_TAG="sha-${1:0:12}"
  : > "$DEPLOY_CALLS"; : > "$DEPLOY_CALLS.visitors"
  run bash "$base/releases/$1/bin/deploy-host.sh" "$base" "$1" https://deploy.invalid:10210 5 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic back
}
back "$former"
assert_rc 0 'the way back to the release from before the lists is open'
assert_eq "$base/releases/$former" "$(readlink "$base/current")" 'and it runs'
# Which release runs cannot be read: then nobody knows that it is another one than the wanted.
printf '#!/bin/bash\necho synthetic failure >&2; exit 1\n' > "$T_DIR/stubs/readlink"; chmod +x "$T_DIR/stubs/readlink"
back "$former"
rm -f "$T_DIR/stubs/readlink"
assert_rc 1 'no way back while nobody can read what runs'
assert_contains "$T_ERR" 'Cannot go back to' 'and the run says so'
assert_eq '' "$(grep -E ' up -d|migrations:migrate' "$DEPLOY_CALLS")" 'and no container changes'
# The files count for the database of the stack: one that another engine had before is new here.
printf 'Version20270310000000\n' >> "$repo/$list"
mkdir -p "$repo/backend/migrations/sqlite/core"; echo '<?php' > "$repo/backend/migrations/sqlite/core/Version20270310000000.php"
mv "$repo/$list" "$T_DIR/list"; elsewhere=$(release elsewhere); mv "$T_DIR/list" "$repo/$list"
host "$elsewhere"; assert_rc 0 'control: a release with the file for SQLite only runs'
engine=$(release engine)
host "$engine"
assert_contains "$T_OUT" 'cannot serve on: Version20270310000000' 'the same migration for MariaDB is new'
back "$elsewhere"
assert_rc 1 'and past it there is no way back'
assert_contains "$T_OUT" 'cannot serve on the present schema because of Version20270310000000. Restore the backup instead' 'with the reason'
assert_eq "$base/releases/$engine" "$(readlink "$base/current")" 'the newer release still runs'
# A name without a file: the list or the release is damaged, and what else is missing nobody knows.
printf 'Version20270311000000\n' >> "$repo/$list"
typo=$(release typo); rm "$base/releases/$typo/backend/migrations/mariadb/core/Version20270311000000.php"
host "$typo"
assert_rc 1 'a listed name without a file is refused'
assert_contains "$T_OUT" 'lists Version20270311000000 in a needs-maintenance.txt and has no such migration' 'with the name'
assert_not_contains "$DEPLOY_CALLS" 'migrations:migrate' 'and nothing was migrated'
sed -i.bak '/Version20270311000000/d' "$repo/$list"; rm "$repo/$list.bak"
typo=$(release 'without the typo'); host "$typo"
assert_rc 0 'the refused release does not stand in the way of the next one'

# ---- the repair brings a further migration of this kind, and it fails as well ----
printf 'Version20270320000000\n' >> "$repo/$list"
broken=$(release broken)
STUB_MIGRATE_FAIL=1 host "$broken"
assert_rc 1 'control: the first migration fails'
only_first=$(git -C "$repo" rev-parse HEAD)
printf 'Version20270321000000\n' >> "$repo/$list"
repair=$(release repair)
STUB_MIGRATE_FAIL=1 host "$repair"
assert_rc 1 'control: the further migration fails too'
assert_eq 'Version20270320000000 Version20270321000000' "$(sed -n 's/^migration //p' "$note" | paste -sd' ' -)" 'both are noted, each once'
assert_eq "$broken" "$(sed -n 's/^release //p' "$note")" 'the note keeps the first release'
host "$only_first"
assert_rc 1 'a release that knows only the first one is refused'
assert_contains "$T_OUT" 'an earlier deployment started Version20270321000000, and this release does not bring it' 'with the missing one'
host "$repair"
assert_rc 0 'the release with both opens the site'

# ---- a backup by hand or by a timer runs beside the deployment ----
STUB_STACK_BUSY=short host "$repair"
assert_rc 0 'the deployment waits for a backup that is running'
assert_contains "$T_OUT" 'The deployment waits up to 15 minutes' 'and says so'
before 'flock -w 900 5' 'stop -t 60' 'no worker is stopped before the backup has ended'
STUB_STACK_BUSY=1 host "$repair"
assert_rc 1 'a backup that does not end stops the deployment'
assert_contains "$T_OUT" 'Nothing was changed; start the deployment again when the backup has ended' 'with what to do'
assert_not_contains "$DEPLOY_CALLS" 'stop -t 60' 'no worker was touched'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'and no migration started'

# ---- an address that Caddy does not serve: the page could never go off again, so it does not go on ----
printf 'Version20270322000000\n' >> "$repo/$list"
address=$(release address)
stays_open() { # $1 description: nothing was closed, stopped or migrated
  assert_rc 1 "$1: the deployment stops"
  assert_contains "$T_OUT" 'CADDY_SITE_ADDRESS must be empty or also name 127.0.0.1:8443' "$1: the setting is named"
  assert_not_contains "$DEPLOY_CALLS" 'touch /data/maintenance/on' "$1: the page never went on"
  assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' "$1: no migration has started"
  assert_eq media-worker,worker "$(workers)" "$1: the workers run"
  [ ! -e "$note" ] && pass "$1: nothing is noted" || fail "$1: the site counts as closed"
}
STUB_INSIDE_UNKNOWN=1 host "$address"; stays_open 'the running Caddy answers with nothing'
cp "$base/.env" "$T_DIR/env.kept"
sed '/^CADDY_SITE_ADDRESS=/d' "$T_DIR/env.kept" > "$base/.env"; echo 'CADDY_SITE_ADDRESS="www.example.test:8443, deploy.invalid:8443"' >> "$base/.env"
host "$address"; stays_open 'the value of the operator does not name it'
cat "$T_DIR/env.kept" > "$base/.env"
STUB_INSIDE_ILL=1 host "$address"
assert_rc 0 'a running release that is ill does not stop its own repair'

# ---- the backup was put back by hand (bin/deploy-admin.sh again) ----
printf 'release %s\nbackup /backups/basic-backup-20270101T000000Z-mariadb.tar.gz\nmigration Version20279999999999\nend\n' "$address" > "$note"; : > "$DEPLOY_CALLS.mark"; : > "$DEPLOY_CALLS.workers"
host "$address"
assert_rc 1 'control: without the word of the administrator the release is refused'
export DEPLOY_BACKUP_RESTORED=1
STUB_HEALTH_FAIL=1 host "$address"
assert_rc 1 'a repetition after the restore can fail'
assert_eq on "$(mark)" 'then the page stays'
assert_eq '' "$(workers)" 'no worker runs'
assert_contains "$note" 'migration Version20279999999999' 'and the note stays'
assert_contains "$DEPLOY_CALLS" ' protect=basic-backup-20270101T000000Z-mariadb.tar.gz' 'so the backup is still protected'
host "$address"
assert_rc 0 'the next one succeeds'
assert_eq off "$(mark)" 'and opens the site'
[ ! -e "$note" ] && pass 'now the note is gone' || fail 'the note stays after the success'
unset DEPLOY_BACKUP_RESTORED

# ---- the first deployment that brings the page: the running Caddy does not know it yet ----
printf 'Version20270401000000\n' >> "$repo/$list"
eight=$(release eight)
STUB_OLD_CADDY=1 host "$eight"
assert_rc 0 'an older Caddy does not stop the deployment'
assert_contains "$T_OUT" 'no Caddy runs, or it is older than the maintenance page' 'the log says that visitors can see errors this once'
before 'stop -t 5 caddy' 'stop -t 5 nginx' 'the old edge cannot expose unchecked upstreams'
assert_eq off "$(mark)" 'the replacement reads the mark and opens after its check'
printf 'Version20270501000000\n' >> "$repo/$list"
nine=$(release nine)
STUB_OLD_CADDY=1 STUB_MIGRATE_FAIL=1 host "$nine"
assert_rc 1 'control: the first deployment with the page can fail as well'
assert_contains "$T_OUT" 'What visitors see: errors: the running Caddy does not answer or is older' 'then the log does not promise a page that nobody shows'

# ---- a Caddy that could show the page and does not: the migration does not start, and the former release goes on serving ----
STUB_OLD_CADDY=1 host "$nine"
assert_rc 0 'control: the repetition opens the site'
printf 'Version20270601000000\n' >> "$repo/$list"
ten=$(release ten); serving=$(readlink "$base/current")
closes_nothing() { # $1 what is wrong with Caddy, $2 what the log says
  STUB_CADDY=$1 host "$ten"
  assert_rc 1 "Caddy $1: the deployment stops"
  assert_contains "$T_OUT" "$2" "Caddy $1: the reason is named"
  assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' "Caddy $1: no migration has started"
  assert_eq "$serving" "$(readlink "$base/current")" "Caddy $1: the former release serves"
  [ ! -e "$note" ] && pass "Caddy $1: the site does not count as closed" || fail "Caddy $1: the note of a closed site stays"
  assert_eq media-worker,worker "$(sort "$DEPLOY_CALLS.workers" | paste -sd, -)" "Caddy $1: its workers run again"
  assert_eq off "$(mark)" "Caddy $1: no page stands"
}
closes_nothing full 'The maintenance page cannot be switched on (/data/maintenance/on in the Caddy container cannot be written), so the migration did not start'
closes_nothing silent 'does not say whether it can show it, so the migration did not start'
closes_nothing restarting 'does not say whether it can show it, so the migration did not start'
STUB_WORKER_BACK=1 host "$ten"
assert_rc 1 'a worker that works again after the stop: the deployment stops'
assert_contains "$T_OUT" 'The workers of the running release do not stand still (basic-dev_worker), so the migration did not start' 'and names it'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'so it does not work on the new schema'
aside="$T_DIR/media-aside"; mv "$base/docker-data/media" "$aside"; host "$ten"
assert_rc 1 'the folder of the media is gone, like a disk that is not mounted: the deployment stops'
assert_contains "$T_OUT" "docker-data/media does not exist, and this stack has run with it" 'and says which one'
[ ! -e "$base/docker-data/media" ] && ! grep -qE 'backup args|doctrine:migrations:migrate| up -d' "$DEPLOY_CALLS" && pass 'no empty one takes its place, and no backup is made without the files' || fail 'the site goes on without its media'
mv "$aside" "$base/docker-data/media"
STUB_CADDY=down STUB_MIGRATE_FAIL=1 host "$ten"
assert_contains "$T_OUT" 'Notice: no Caddy runs, or it is older than the maintenance page' 'without a running Caddy no visitor gets an answer anyway: the deployment goes on with a notice'
assert_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'and the migration runs'
assert_file "$note" 'a migration that has started closes the site as before'
STUB_CADDY=full host "$ten"
assert_rc 1 'when the site is closed already, a mark that cannot be written stops the next attempt as well'
assert_file "$note" 'and the site stays closed'
host "$ten"
assert_rc 0 'the next attempt opens it'
[ ! -e "$note" ] && pass 'and the note is gone' || fail 'the note stays after the success'

# ---- the note itself ----
printf 'Version20270701000000\n' >> "$repo/$list"; eleven=$(release eleven)
printf '#!/bin/bash\nls -A "%s" | sed "s/^/on the disk: /" >> "$DEPLOY_CALLS"\n' "$base" > "$T_DIR/stubs/sync"; chmod +x "$T_DIR/stubs/sync"
STUB_WORKER=restarting STUB_MIGRATE_FAIL=1 host "$eleven"
before 'stop -t 60 basic-dev_worker basic-dev_media-worker' 'doctrine:migrations:migrate' 'workers that Docker starts again at this moment stop too: both end by themselves every hour'
assert_eq '' "$(workers)" 'and stay stopped beside a closed site'
before 'on the disk: .deploy-maintenance.next' 'doctrine:migrations:migrate' 'the note is written to the disk before it gets its name'
grep -qx 'on the disk: .deploy-maintenance' "$DEPLOY_CALLS" && pass 'and once more after that' || fail 'the name of the note is not written to the disk'
mv "$T_DIR/stubs/sync" "$T_DIR/sync-aside"; hash -r
cp "$note" "$T_DIR/note-aside"; : > "$note"
host "$eleven"
assert_rc 1 'an empty note, as a power failure can leave it, stops the deployment'
for word in 'one line "release <commit>"' 'one line "backup <path>"' 'one line "migration <name>"' "$base/logs" 'backup: wrote'; do assert_contains "$T_OUT" "$word" "the log says how to write it again: $word"; done
cat "$T_DIR/note-aside" > "$note"; host "$eleven"
assert_rc 0 'with the three lines the deployment goes on'
# Killed in the last lines of a good deployment: the note is still there, and the running release knows its migration.
cat "$T_DIR/note-aside" > "$note"; twelve=$(release twelve)
STUB_BUILD_FAIL=1 host "$twelve"
assert_rc 1 'control: the next release fails while it is built'
assert_eq off "$(mark)" 'a site that is well is not closed because of a note that is out of date'
assert_eq media-worker,worker "$(workers)" 'and its workers run'
[ ! -e "$note" ] && pass 'the note is gone' || fail 'the note stays'
assert_contains "$T_OUT" 'The note of the closed site is out of date' 'and the log says why'

# ---- a release that takes a listed migration back: its code would serve on the new schema ----
without=$(cat "$repo/$list"); printf 'Version20270801000000\n' >> "$repo/$list"
brings=$(release brings); host "$brings"
assert_rc 0 'control: a release with a listed migration runs'
printf '%s\n' "$without" > "$repo/$list"; reverted=$(release reverted); rm -f "$base/releases/$reverted/.deploy-built"
host "$reverted"
assert_rc 1 'a revert that also removes the migration is refused'
assert_contains "$T_OUT" 'Version20270801000000 has run here and is not in this release' 'with its name'
assert_contains "$T_OUT" 'A revert keeps the file of such a migration and its line' 'and with what to do'
for word in ' build ' 'bin/backup.sh' ' up -d'; do assert_not_contains "$DEPLOY_CALLS" "$word" "nothing has begun:$word"; done
assert_eq "$base/releases/$brings" "$(readlink "$base/current")" 'the newer release still runs'
host "$brings"
assert_rc 0 'the running release itself can be repeated'
export DEPLOY_BACKUP_RESTORED=1; host "$reverted"; unset DEPLOY_BACKUP_RESTORED
assert_rc 0 'after a restored backup it is not refused'
# The line comes one release later than the migration. What a release on this host says about it counts for every way back.
one=$(release one); host "$one"
echo '<?php' > "$repo/backend/migrations/mariadb/core/Version20280101000000.php"; two=$(release two); host "$two"
printf 'Version20280101000000\n' >> "$repo/$list"; three=$(release three); host "$three"
assert_rc 0 'control: three releases, the third one lists a migration of the second'
back "$one"; assert_rc 1 'from the third there is no way back to the first'
back "$two"; assert_rc 0 'but one to the second'
back "$one"; assert_rc 1 'and from there none to the first either'
assert_contains "$T_OUT" 'because of Version20280101000000' 'with the name that only the third release lists'

# ---- the list of this repository names migrations that exist, for every engine ----
while read -r name; do
  for engine in mariadb postgresql sqlite; do
    assert_file "$T_ROOT/backend/migrations/$engine/core/$name.php" "the listed migration $name exists for $engine"
  done
done < <(sed -e 's/#.*//' -e 's/[[:space:]]//g' "$T_ROOT/$list" | grep .)
assert_file "$T_ROOT/$list" 'the list exists'
finish
