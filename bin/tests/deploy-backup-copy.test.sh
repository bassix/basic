#!/bin/bash
# The copy of the backup outside the host inside a deployment (#2626): opt-in, after the backup and before the migration, a stop in production and
# a warning elsewhere. The command and the failures of the copy itself are in backup-copy.test.sh. Stand-ins for Docker and curl.
set -u
. "$(dirname "$0")/lib.sh"
needs_php sodium zlib
T_DIR=$(cd "$T_DIR" && pwd -P); T_OUT="$T_DIR/stdout"; T_ERR="$T_DIR/stderr" # a target is named without a link, and a Mac has one in this path
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
: "${DEPLOY_CALLS:?}" "${base:?}"
. "$T_ROOT/bin/tests/fixtures/sealing.sh"; sealing_backend "$T_DIR/backend"
STUB_PHP=$(command -v php); export STUB_PHP STUB_BACKEND="$T_DIR/backend" STUB_FIXTURES="$T_ROOT/bin/tests/fixtures" STUB_BACKUP_NAME=now
target="$T_DIR/target"; mkdir "$target"
. "$T_ROOT/bin/tests/fixtures/share-stat.sh"
share_stat "$T_DIR/stubs" "$T_DIR/target*"
"$STUB_PHP" "$T_ROOT/backend/bin/backup-seal.php" keygen > "$T_DIR/key"
public=$("$STUB_PHP" "$T_ROOT/backend/bin/backup-seal.php" public-key < "$T_DIR/key")
MIGRATE='doctrine:migrations:migrate'
SWITCH='up -d --no-build --wait'
prepare() { # $1 environment, $2 stack, $3 mode, $4 nginx port, $5 caddy port: a stack directory with both releases
  stack_env=$1; stack=$2; nginx=$4; caddy=$5; dir="$T_DIR/stacks/$2"; export STUB_APP=$2
  mkdir -p "$dir/tmp"
  for id in "$previous" "$sha"; do
    mkdir -p "$dir/releases/$id"
    git -C "$repo" archive "$id" | tar -xf - -C "$dir/releases/$id"
  done
  sed -e "s/^APP_NAME=.*/APP_NAME=$2/" -e "s/^IMAGE_REPOSITORY=.*/IMAGE_REPOSITORY=$2/" -e "s/^DOCKER_MODE=.*/DOCKER_MODE=$3/" -e "s/^NGINX_PORT=.*/NGINX_PORT=$4/" \
    -e "s/^CADDY_PORT=.*/CADDY_PORT=$5/" -e 's#^APP_PUBLIC_BASE_URL=.*#APP_PUBLIC_BASE_URL=https://www.example.test#' -e '/^BACKUP_/d' "$base/.env" > "$dir/.env.plain"
  settings
}
settings() { cp "$dir/.env.plain" "$dir/.env"; for line in "$@"; do printf '%s\n' "$line" >> "$dir/.env"; done; } # further lines of the .env
host() { # $1 commit, $2 commit of the script if it is another one
  local version=develop; [ "$stack_env" != prod ] || version=site-v1.0.0
  export STUB_NEW_TAG="sha-${1:0:12}"
  : > "$DEPLOY_CALLS"
  # Keep the exact child PID for the signal cases even on a host without access to ps or /proc.
  run bash -c 'export STUB_SEAL_HOST=$$; exec bash "$@"' host "$dir/releases/${2:-$1}/bin/deploy-host.sh" "$dir" "$1" "https://127.0.0.1:$caddy" 5 "$version" "$stack_env" "$DEPLOY_REPOSITORY_URL" "$stack" "$nginx" "$caddy" example-org/acme verified
}
line_of() { grep -nF -- "$1" "$DEPLOY_CALLS" | head -n 1 | cut -d: -f1; }
copies() { ls "$target" | grep -c '\.sealed$'; }

# ---- production ----
prepare prod acme-prod prod 30200 30210
host "$previous"
assert_rc 0 'control: the first release runs'
STUB_UNVERIFIED=1 host "$sha"
assert_rc 1 'a populated stack requires recovery even without an off-host target'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'unverified data stops before migration'
host "$sha"
assert_rc 0 'without BACKUP_TARGET a deployment works as before'
assert_not_contains "$DEPLOY_CALLS" 'backup-seal.php' 'and copies nothing'
assert_contains "$T_OUT" 'Notice: the backup stays on this host only' 'production says that the backup stays on the host'
# A misspelt name or a lost value would let production migrate without the copy that somebody has set up.
for wanted in "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=1; do
  settings "BACKUP_TARGT=$target" "$wanted"
  host "$sha"
  assert_rc 1 "${wanted%%=*} without a target stops production"
  assert_contains "$T_OUT" 'BACKUP_TARGET is empty or misspelt' "${wanted%%=*}: the reason is named"
  assert_not_contains "$DEPLOY_CALLS" 'backup args=' "${wanted%%=*}: before the backup"
  assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" "${wanted%%=*}: and the migration"
done
settings BACKUP_COPY_REQUIRED=0
host "$sha"
assert_rc 0 'control: 0 without a target and without a key is an answer'
echo acme-prod > "$target/.backup-target"
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public"
host "$sha"
assert_rc 0 'a deployment with a copy succeeds'
assert_eq 1 "$(copies)" 'the copy is at the target'
seal=$(line_of 'backup-seal.php seal')
[ "$(line_of 'backup args=')" -lt "${seal:-0}" ] && [ "${seal:-0}" -lt "$(line_of "$MIGRATE")" ] && pass 'it is made after the backup and before the migration' || fail 'the copy is at the wrong place'
[ "$(line_of 'stop -t 60')" -lt "$(line_of 'backup args=')" ] && [ "$(grep -nE ' start [a-z-]+_worker' "$DEPLOY_CALLS" | head -n 1 | cut -d: -f1)" -lt "${seal:-0}" ] &&
  pass 'the workers run again before the copy starts, which can take long over a network' || fail 'the workers stand still during the copy'
assert_contains "$DEPLOY_CALLS" 'run --rm --no-deps -T --entrypoint php php bin/backup-seal.php seal backup-public:' 'the container encrypts without the start-up script, which could write into the stream'
assert_contains "$T_OUT" 'backup-copy: wrote acme-prod-backup-' 'the log names the copy'
assert_contains "$T_OUT" '0 hours old' 'and its age'
grep -aq 'canary-of-the-archive' "$target"/*.sealed && fail 'the archive is readable at the target' || pass 'the archive is not readable at the target'
{ cat "$T_DIR/key"; cat "$target"/*.sealed; } | "$STUB_PHP" "$T_ROOT/backend/bin/backup-seal.php" open > "$T_DIR/opened" 2>/dev/null
assert_eq canary-of-the-archive "$(tar -xzOf "$T_DIR/opened" content)" 'and opens with the private key'
assert_eq '' "$(ls "$dir/tmp")" 'no temporary file remains in the stack directory'
stopped() { # $1 text, $2 description
  assert_rc 1 "$2: production stops"
  assert_contains "$T_OUT" "$1" "$2: the reason is named"
  assert_contains "$T_OUT" 'No migration without a good copy of the backup outside this host' "$2: and the consequence"
  assert_contains "$T_OUT" "the release $sha was not touched" "$2: the running release is untouched"
  assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" "$2: no migration ran"
  assert_not_contains "$DEPLOY_CALLS" "$SWITCH" "$2: no container was replaced"
  assert_eq media-worker,worker "$(sort "$DEPLOY_CALLS.workers" | paste -sd, -)" "$2: the workers run"
  assert_eq 1 "$(copies)" "$2: the last good copy stays alone"
  assert_eq '' "$(ls -A "$target" | grep unfinished)" "$2: nothing unfinished remains"
}
# A name of its own: a backup of the same second would have the name of the copy that is there already, and nothing would be encrypted.
STUB_BACKUP_NAME=20200101T000000Z STUB_SEAL_FAIL=1 host "$sha"
stopped 'synthetic failure' 'the encryption fails'
# The other machine changes the first byte of a copy of 2 MB when it gets its name: neither the size nor the last MiB shows it.
late_change "$T_DIR/late" "$T_DIR/changes"
for LATE in before after; do
  export LATE; rm -f "$T_DIR/changes"
  STUB_BACKUP_NAME=20200101T000000Z STUB_ARCHIVE_NOISE=2000000 PATH="$T_DIR/late:$PATH" host "$sha"
  assert_eq "$LATE" "$(cat "$T_DIR/changes")" "control: the copy is changed $LATE it gets its name"
  assert_not_contains "$dir/.backup-copies" 20200101T000000Z "$LATE: the record does not know it"
  assert_eq '' "$(find "$target" -name '*20200101T000000Z*')" "$LATE: no file has the final name"
  stopped 'differs from what was sent: its content is not what was written' "a copy that is changed $LATE it gets its name"
done
unset LATE
mv "$target/.backup-target" "$T_DIR/mark"
host "$sha"
stopped 'is not set up for acme-prod' 'another share'
assert_not_contains "$DEPLOY_CALLS" 'backup args=' 'the target is checked before the long backup starts'
mv "$T_DIR/mark" "$target/.backup-target"
mkdir -p "$T_DIR/docker-root"
for disk in stack system docker media mail; do
  STUB_DOCKER_ROOT="$T_DIR/docker-root" STUB_DISK=$disk host "$sha"; stopped 'no share is mounted at' "a target on the file system of the $disk, with the right mark in it"
done
# The backup before the copy can take hours. Without its share the target is a directory on the disk of this host.
STUB_MEANWHILE="mv $target/.backup-target $T_DIR/mark" host "$sha"
stopped 'is not set up for acme-prod' 'a share that goes away during the backup'
assert_contains "$DEPLOY_CALLS" 'backup args=' 'control: the backup was made'
assert_not_contains "$DEPLOY_CALLS" 'backup-seal.php' 'nothing was written into the empty mount point'
mv "$T_DIR/mark" "$target/.backup-target"
# After a corrected clock a backup can have the name of a former one. The migration waits for a copy of this one.
sleep 1; ls "$target" > "$T_DIR/before"; twin=$(date -u +%Y%m%dT%H%M%SZ)
for turn in first second; do STUB_BACKUP_NAME=$twin STUB_ARCHIVE_NOISE=1000 host "$sha"; assert_rc 0 "the $turn of two backups with the same name"; done
assert_not_contains "$T_OUT" 'already at the target' 'the copy of the first one is not taken for the second'
assert_contains "$T_OUT" "backup-copy: wrote acme-prod-backup-$twin" 'which gets one of its own'
assert_eq 2 "$(ls "$target" | grep -c "$twin.*\.sealed$")" 'and both lie beside each other'
ls "$target" | grep -vxFf "$T_DIR/before" | while read -r file; do rm "$target/$file"; done
# With a damaged list of erasures the copy cannot be restored when this server is lost. The repair is one command, and the site is open meanwhile.
sleep 1; ls "$target" > "$T_DIR/before"
STUB_LIST_DAMAGED=1 host "$sha"
assert_rc 1 'a damaged list of erasures stops production'
assert_contains "$T_OUT" 'a list of erasures in it is damaged: mail/deletions.jsonl' 'the log names the list'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'before the migration'
assert_eq 2 "$(copies)" 'after the copy was made'
ls "$target" | grep -vxFf "$T_DIR/before" | while read -r file; do rm "$target/$file"; done
# Somebody, or a wrong clock, has put a healthy copy there whose name is two minutes ahead. It proves nothing about the one of this deployment.
sleep 1; good=$(ls "$target"/*.sealed); healthy="$target/acme-prod-backup-$("$STUB_PHP" -r 'echo gmdate("Ymd\THis\Z", time() + 120);')-mariadb.tar.gz.sealed"
cp "$good" "$healthy"; sum=$(shasum -a 256 < "$healthy" | cut -d' ' -f1); printf '%s  %s\n# bytes %s\n# end %s\n' "$sum" "${healthy##*/}" "$(wc -c < "$healthy" | tr -d ' ')" "$sum" > "$healthy.sha256"
STUB_LIST_DAMAGED=1 host "$sha"
assert_rc 1 'a damaged list stops production also beside a healthy copy with a newer name'
assert_contains "$T_OUT" 'a list of erasures in it is damaged: mail/deletions.jsonl' 'the log names the list'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'and nothing was migrated'
sleep 1; printf x > "$healthy"; host "$sha"
assert_rc 0 'a file of one byte with a newer name does not stop a deployment whose copy is good'
assert_contains "$T_OUT" 'files on the share that do not count: 1, the last one '"${healthy##*/}" 'but the log names it'
ls "$target" | grep -vxFf "$T_DIR/before" | while read -r file; do rm "$target/$file"; done
# A share that was in use before, and a server that has no record of it.
sleep 1; mv "$dir/.backup-copies" "$T_DIR/its-record"; host "$sha"
assert_rc 0 'without a record the deployment makes a copy that counts'
assert_contains "$T_OUT" 'not in the record of this host' 'and says why the older ones do not'
assert_eq 1 "$(grep -c '^copy ' "$dir/.backup-copies")" 'the record begins with it'
# The end of the .env is lost, and with it every line about the copy. The record says that this host has made some.
settings; host "$sha"
assert_rc 1 'a record without a target stops production'
assert_contains "$T_OUT" 'BACKUP_TARGET is empty or misspelt' 'the reason is named'
assert_not_contains "$DEPLOY_CALLS" 'backup args=' 'before the backup'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'and the migration'
for answer in "BACKUP_COPY_REQUIRED=0" "BACKUP_COPY_REQUIRED=0 BACKUP_PUBLIC_KEY=$public"; do
  # shellcheck disable=SC2086
  settings $answer; host "$sha"
  assert_rc 0 "an explicit 0 says that no copy is wanted any more (${answer%=*})"
  assert_contains "$T_OUT" 'Notice: the backup stays on this host only' 'and the log says what that means'
done
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public"
ls "$target" | grep -vxFf "$T_DIR/before" | while read -r file; do rm "$target/$file"; done
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_MAX_AGE_HOURS=daily
host "$sha"
stopped 'BACKUP_MAX_AGE_HOURS must be a positive number' 'a limit that is no number'
assert_not_contains "$DEPLOY_CALLS" 'backup args=' 'a wrong setting is found before the backup as well'
mv "$target/.backup-target" "$T_DIR/mark"
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=0
host "$sha"
assert_rc 0 'BACKUP_COPY_REQUIRED=0 lets production go on without a copy'
assert_contains "$T_OUT" 'Warning: no good new copy of the backup outside this host' 'with a warning'
mv "$T_DIR/mark" "$target/.backup-target"
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=yes
host "$sha"
assert_rc 1 'another value than 0 or 1 is refused'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'before the migration'
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public"
sleep 1
STUB_BACKUP_FAIL=1 host "$sha"
assert_rc 1 'a failed backup still stops the deployment although its output is read'
assert_not_contains "$T_OUT" 'backup-copy:' 'it stops at the backup, before a copy is tried'
assert_not_contains "$T_OUT" 'No migration without a good copy' 'and does not blame the copy'
assert_eq 1 "$(copies)" 'and nothing is copied'

# ---- stopped or killed in the middle of the upload ----
sleep 1
STUB_SEAL_SIGNAL=TERM host "$sha"
stopped_there() {
  assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" "$1: no migration ran"
  assert_not_contains "$DEPLOY_CALLS" "$SWITCH" "$1: no container was replaced"
  [ ! -e "$dir/.deploy-maintenance" ] && [ ! -e "$DEPLOY_CALLS.mark" ] && pass "$1: the site is open" || fail "$1: the site is closed"
  assert_eq 1 "$(copies)" "$1: only the good copy has a name"
}
assert_rc 130 'an operator stops the deployment during the upload'
assert_eq 'Deployment interrupted. Site not closed for maintenance. Check the address. The database was not changed by this run. Use Actions > Production > Run workflow with the same tag, a new run and not "Re-run"' "$(tail -n 1 "$T_OUT")" 'the final line says what is safe after the stop'
stopped_there stopped
assert_eq media-worker,worker "$(sort "$DEPLOY_CALLS.workers" | paste -sd, -)" 'the workers run'
assert_eq '' "$(ls -A "$target" | grep unfinished)" 'and nothing unfinished remains'
STUB_SEAL_SIGNAL=KILL host "$sha"
assert_rc 137 'the server dies during the upload'
stopped_there killed
assert_eq 1 "$(ls -A "$target" | grep -c unfinished)" 'control: half a copy is left'
host "$sha"
assert_rc 0 'the same deployment works again'
assert_eq 2 "$(copies)" 'with a copy of its own'
assert_eq '' "$(ls -A "$target" | grep unfinished)" 'and it removes the half one'

# ---- an older release, started with the script of a newer one (deploy-admin.sh again) ----
git -C "$repo" rm -q backend/bin/backup-seal.php bin/lib/backup-copy.sh
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -qm 'test: a release from before the copy'
old=$(git -C "$repo" rev-parse HEAD); mkdir -p "$dir/releases/$old"
git -C "$repo" archive "$old" | tar -xf - -C "$dir/releases/$old"
git -C "$repo" reset -q --hard HEAD~1
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=1
host "$old" "$sha"
assert_rc 1 'with BACKUP_COPY_REQUIRED=1 a release that cannot encrypt is stopped'
assert_contains "$T_OUT" 'cannot encrypt, but BACKUP_COPY_REQUIRED=1 asks for a copy' 'the log says why'
assert_not_contains "$DEPLOY_CALLS" 'backup args=' 'before the backup'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'and the migration'
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public"
host "$old" "$sha"
assert_rc 0 'a release that knows nothing of the copy still runs'
assert_not_contains "$DEPLOY_CALLS" 'backup-seal.php' 'its image is not asked to encrypt'
assert_contains "$T_OUT" 'this release is older than the copy outside the host' 'and the log says that the backup stays here'
host "$sha"

# ---- production, a migration that only a backup leads back from ----
# The upload is before the migration and the site is open meanwhile. So a second backup follows it: what was entered during the upload is in that one.
mkdir -p "$repo/backend/migrations/mariadb/core"
echo '<?php' > "$repo/backend/migrations/mariadb/core/Version20270115120000.php"
echo Version20270115120000 > "$repo/backend/migrations/needs-maintenance.txt"
git -C "$repo" add backend
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -qm 'test: a listed migration'
listed=$(git -C "$repo" rev-parse HEAD)
mkdir -p "$dir/releases/$listed"
git -C "$repo" archive "$listed" | tar -xf - -C "$dir/releases/$listed"
rm -rf "$target"/*.sealed "$target"/*.sha256
export STUB_BREAKING=1 STUB_SEAL_SLOW=1
: > "$DEPLOY_CALLS.visitors"
STUB_BACKUP_FAIL=second host "$listed"
assert_rc 1 'a second backup that fails stops the deployment'
first=$(sed -n 's/^backup: wrote .*\/\([^ ]*\) .*/\1/p' "$T_OUT" | head -n 1)
assert_eq " protect= protect=$first" "$(sed -n 's/^backup args=.*\( protect=.*\)$/\1/p' "$DEPLOY_CALLS" | tr -d '\n')" 'the second one removes nothing: the first has named the surplus a moment ago, and nobody has read it'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'before the migration'
[ ! -e "$DEPLOY_CALLS.mark" ] && [ ! -e "$dir/.deploy-maintenance" ] && pass 'the site stays open' || fail 'the site is closed although nothing has changed'
assert_eq media-worker,worker "$(sort "$DEPLOY_CALLS.workers" | paste -sd, -)" 'and the workers run'
rm -rf "$target"/*.sealed "$target"/*.sha256; : > "$DEPLOY_CALLS.visitors"
STUB_MIGRATE_FAIL=1 host "$listed"
assert_rc 1 'a listed migration fails'
lines_of() { grep -nF -- "$1" "$DEPLOY_CALLS" | cut -d: -f1 | paste -sd' ' -; }
read -r first_backup second_backup more <<< "$(lines_of 'backup args=')"
seal=$(line_of 'backup-seal.php seal'); page=$(line_of 'touch /data/maintenance/on')
assert_eq '' "$more" 'there are two backups'
[ "$first_backup" -lt "$seal" ] && [ "$seal" -lt "$second_backup" ] && [ "$second_backup" -lt "$page" ] && [ "$page" -lt "$(line_of "$MIGRATE")" ] &&
  pass 'the order is backup, copy, backup, page, migration' || fail 'the order is wrong' "$first_backup $seal $second_backup $page"
assert_eq '' "$(sed -n "$second_backup,${page}p" "$DEPLOY_CALLS" | grep -E ' start |backup-seal')" 'nothing long and no worker stands between the last backup and the page'
assert_eq 2 "$(sed -n "1,${second_backup}p" "$DEPLOY_CALLS" | grep -c 'stop -t 60')" 'the workers run during the copy and stand still in both backups'
wrote=$(sed -n 's/^backup: wrote \([^ ]*\) .*/\1/p' "$T_OUT")
assert_eq 2 "$(printf '%s\n' "$wrote" | sort -u | grep -c .)" 'control: the two backups have names of their own'
assert_eq "backup $(printf '%s\n' "$wrote" | tail -n 1)" "$(grep '^backup ' "$dir/.deploy-maintenance")" 'the way back leads to the second one: with a copy a failure loses no more than without'
assert_eq "$(basename "$(printf '%s\n' "$wrote" | head -n 1)")" "$(ls "$target" | sed -n 's/-[0-9a-f]\{16\}\.sealed$//p')" 'the first one is outside the host before the migration starts'
assert_eq '200 503' "$(uniq "$DEPLOY_CALLS.visitors" | paste -sd' ' -)" 'visitors have the site until the page stands'
settings "BACKUP_TARGT=$target" "BACKUP_PUBLIC_KEY=$public"
STUB_MIGRATE_FAIL=1 host "$listed"
assert_contains "$DEPLOY_CALLS" "$MIGRATE" 'a wrong setting does not hold up the repair of a closed site'
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public"
host "$listed"
assert_rc 0 'the repeated deployment opens the site again'
assert_not_contains "$DEPLOY_CALLS" 'backup-seal.php' 'a closed site does not wait for an upload'
assert_contains "$T_OUT" 'nothing is copied to the other machine now' 'and the log says so'
assert_eq 1 "$(lines_of 'backup args=' | wc -w | tr -d ' ')" 'it makes one backup as always'
unset STUB_BREAKING STUB_SEAL_SLOW

# ---- first deployment: no copy of an installation snapshot, even after a failed attempt ----
mv "$dir" "$T_DIR/upgraded"
target="$T_DIR/target-first"; mkdir "$target"; echo acme-prod > "$target/.backup-target"
for engine in mariadb postgres; do
  prepare prod acme-prod prod 30200 30210
  settings "DB=$engine" "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public"
  STUB_EMPTY_DB=1 STUB_SEED_FAIL=1 host "$sha"
  assert_rc 1 "$engine: a failed seed stops installation"
  assert_not_contains "$DEPLOY_CALLS" 'backup-seal.php' "$engine: no installation snapshot leaves the host"
  [ -f "$dir/.deploy-installing" ] && pass "$engine: interrupted installation is marked" || fail 'missing installation marker'
  for fault in backup encryption; do
    if [ "$fault" = backup ]; then STUB_BACKUP_FAIL=second host "$sha"; else STUB_EMPTY_DB=1 STUB_SEAL_FAIL=1 host "$sha"; fi
    assert_rc 1 "$engine: $fault stops production"
    assert_contains "$T_OUT" 'Migration and seeding finished, but the required recovery copy failed' "$engine: the operator knows which step failed"
    assert_not_contains "$DEPLOY_CALLS" "$SWITCH" "$engine: no activation"
    assert_eq 0 "$(copies)" "$engine: no copy counts"
  done
  STUB_SEAL_FAIL=1 host "$sha"
  assert_rc 1 "$engine: after seeding a retry protects the existing data"
  assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" "$engine: an established database stays untouched"
  STUB_EMPTY_DB=1 host "$sha"
  assert_rc 0 "$engine: a retry installs the release"
  assert_eq 1 "$(copies)" "$engine: only the seeded copy is published"
  read -r before after extra <<< "$(lines_of 'backup args=')"
  seal=$(line_of 'backup-seal.php seal')
  [ -z "$extra" ] && [ "$before" -lt "$(line_of "$MIGRATE")" ] && [ "$(line_of 'app:seed')" -lt "$after" ] &&
    [ "$after" -lt "$seal" ] && [ "$seal" -lt "$(line_of "$SWITCH")" ] &&
    pass "$engine: snapshot, migration, seed, backup, seal, switch" || fail "$engine: wrong installation order"
  assert_eq "$(sed -n 's/^backup: wrote .*\/\([^ ]*\) .*/\1/p' "$T_OUT" | tail -n 1)" "$(ls "$target" | sed -n 's/-[0-9a-f]\{16\}\.sealed$//p')" "$engine: the archive after seeding was sent"
  assert_contains "$T_OUT" "the copy $(basename "$(ls "$target"/*.sealed)") is good" "$engine: exactly the new copy passed"
  rm -rf "$dir" "$target"/*.sealed*
done
# A failed optional transfer is visible too.
prepare prod acme-prod prod 30200 30210
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=0
STUB_EMPTY_DB=1 STUB_SEAL_FAIL=1 host "$sha"
assert_rc 0 'optional failure after seeding allows activation'
assert_contains "$T_OUT" 'Warning: no good new copy' 'the operator sees the optional failure'
rm -rf "$dir"

# Existing containers affect cleanup only. A nonempty database needs its copy before migration.
for engine in mariadb postgres; do
  target="$T_DIR/target-$engine"; mkdir "$target"; echo acme-dev > "$target/.backup-target"
  prepare dev acme-dev staging 10300 10310
  settings "DB=$engine" "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=1
  export STUB_CONTAINERS_OF=acme-dev STUB_CONTAINERS=manual-db
  STUB_SEAL_FAIL=1 host "$sha"
  assert_rc 1 "$engine: a nonempty database requires protection"
  assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" "$engine: failure precedes migration"
  STUB_WORKER_ONLY=1 STUB_SEED_FAIL=1 host "$sha"
  assert_rc 1 "$engine: a failed first seed in an existing container stops deployment"
  assert_not_contains "$DEPLOY_CALLS" 'backup-seal.php' "$engine: empty snapshot stays local"
  printf 'wrong-engine\n' > "$dir/.deploy-installing"
  host "$sha"
  assert_rc 1 "$engine: an unrelated marker cannot authorise an installation"
  assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" "$engine: an engine mismatch stops before migration"
  printf '%s\n' "$engine" > "$dir/.deploy-installing"
  host "$sha"
  assert_rc 0 "$engine: marked retry with tables completes"
  [ "$(line_of 'app:seed')" -lt "$(line_of 'backup-seal.php seal')" ] && [ ! -e "$dir/.deploy-installing" ] &&
    pass "$engine: only the seeded copy leaves and the marker clears" || fail "$engine: installation order or marker"
  assert_eq 1 "$(copies)" "$engine: one recovery copy"
  unset STUB_CONTAINERS_OF STUB_CONTAINERS
  rm -rf "$dir"
done

# ---- no SQLite file before the migration ----
target="$T_DIR/target-dev"; mkdir "$target"; echo acme-dev > "$target/.backup-target"
prepare dev acme-dev staging 10300 10310
settings DB=sqlite "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=1
STUB_BACKUP_SAYS='backup: done' host "$sha"
assert_rc 1 'a backup that does not name its archive stops a first deployment that wants a copy'
assert_contains "$T_OUT" 'did not say which archive it wrote, so no migration starts' 'the log says why'
assert_not_contains "$DEPLOY_CALLS" "$MIGRATE" 'nothing was migrated'
STUB_SQLITE_ABSENT=1 host "$sha"
assert_rc 0 'a missing SQLite database permits the migration'
assert_contains "$T_OUT" 'backup: no SQLite database yet' 'the first snapshot was skipped'
assert_contains "$DEPLOY_CALLS" "$MIGRATE" 'the migration ran'
[ "$(line_of 'app:seed')" -lt "$(line_of 'backup-seal.php seal')" ] && pass 'only the seeded SQLite database was encrypted' || fail 'wrong SQLite copy order'
assert_eq 1 "$(copies)" 'the first SQLite backup is outside the host'
rm -rf "$dir" "$target/.backup-target" "$target"/*.sealed*

# ---- dev: a warning, never a stop ----
prepare dev acme-dev staging 10300 10310
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public"
host "$previous"
host "$sha"
assert_rc 0 'a share that is not set up does not stop dev'
assert_contains "$T_OUT" 'Warning: no good new copy' 'but the log says so'
assert_not_contains "$DEPLOY_CALLS" 'backup-seal.php' 'and nothing is sent'
echo acme-dev > "$target/.backup-target"
settings "BACKUP_TARGET=$target" "BACKUP_PUBLIC_KEY=$public" BACKUP_COPY_REQUIRED=1
STUB_BACKUP_NAME=20200101T000000Z STUB_SEAL_FAIL=1 host "$sha"
assert_rc 1 'with BACKUP_COPY_REQUIRED=1 it stops dev as well'
finish
