#!/bin/bash
# Deploy orchestration with local SSH/Docker/curl stubs; no network or daemon access.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
if [ "$(id -u)" != 0 ]; then
  run "$repo/bin/backup.sh"
  assert_rc 1 'host-mode backup fails on host-unreadable private media'
  assert_contains "$T_ERR" 'listing the files failed' 'host media listing failure is reproduced'
else
  echo '  skip host-unreadable media: running as root, permissions are not enforced'
fi
: > "$DEPLOY_CALLS"
run "$script" dev "$sha" --dry-run
assert_rc 0 'dry run succeeds'
assert_contains "$T_OUT" "The host fetches $sha itself" 'dry run names the committed source'
assert_contains "$T_OUT" 'up -d --no-build --wait' 'dry run explains activation'
assert_contains "$T_OUT" 'curl --cacert' 'dry run explains verified TLS'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'dry run never invokes SSH, Docker or curl'
run env -u DEPLOY_REPOSITORY_URL STUB_ORIGIN_FAIL=1 "$script" dev "$sha"
assert_rc 2 'a failed origin lookup cannot supply a repository URL'
assert_contains "$T_ERR" 'cannot read the repository origin' 'the operator knows which lookup failed'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'partial origin output never reaches SSH'
run env -u DEPLOY_BASSLAB_HOST "$script" dev "$sha"
assert_rc 2 'required configuration is enforced'
assert_contains "$T_ERR" 'Missing key DEPLOY_BASSLAB_HOST' 'missing variable is named'
run "$script" stage "$sha"
assert_rc 2 'stage is refused'
assert_contains "$T_ERR" 'release.yml only' 'stage directs operator to release workflow'
run "$script" prod "$sha"
assert_rc 2 'unknown targets are refused'
run env DEPLOY_BASSLAB_PATH_DEV="$T_DIR/basic-stage" "$script" dev "$sha"
assert_rc 2 'stage paths cannot be deployed as dev'
run env DEPLOY_BASSLAB_HOST='bad;command' "$script" dev "$sha"
assert_rc 2 'shell metacharacters are refused'
run env DEPLOY_SSH_KNOWN_HOSTS_FILE= "$script" dev "$sha"
assert_rc 2 'trusted host keys are mandatory'
run env DEPLOY_SSH_USE_AGENT=0 DEPLOY_SSH_KEY_FILE= "$script" dev "$sha"
assert_rc 2 'private key or explicit agent override is mandatory'
STUB_STAT=$(command -v stat)
export STUB_STAT
cat > "$T_DIR/stubs/stat" <<'SH'
#!/bin/bash
if [ "$3" = %d ] && [ "$4" = "$STUB_STORE" ] && [ "${STUB_SPLIT:-0}" = 1 ]; then echo 987654321; exit; fi
exec "$STUB_STAT" "$@"
SH
chmod +x "$T_DIR/stubs/stat"
DEPLOY_BUILD_MIB=bad-canary run "$script" dev "$previous"
assert_rc 1 'invalid build allowance stops the build'
assert_contains "$T_OUT" 'positive whole number' 'the operator can correct the allowance'
assert_not_contains "$T_OUT" bad-canary 'the setting stays private'
DEPLOY_BUILD_MIB=7000 STUB_SPLIT=1 STUB_DOCKER_MIB=6000 run "$script" dev "$previous"
assert_rc 1 'the operator can raise the allowance'
assert_contains "$T_OUT" 'needs 7000 MiB' 'the higher allowance applies'
STUB_DOCKER_MIB=5632 run "$script" dev "$previous"
assert_rc 1 'the first build needs room for Docker and the stack together'
assert_contains "$T_OUT" 'together have 5632 MiB free and need' 'both amounts are given'
assert_contains "$T_OUT" 'docker image prune and docker builder prune' 'the operator gets both commands'
assert_contains "$T_OUT" 'warm cache you can lower DEPLOY_BUILD_MIB' 'the operator can adjust the allowance'
assert_not_contains "$T_OUT" 'docker volume' 'no volume advice'
assert_not_contains "$DEPLOY_CALLS" 'build php nginx node' 'no builder on a full disk'
[ ! -d "$base/releases/$previous" ] && pass 'the refused extraction goes' || fail 'the refused extraction remains'
DEPLOY_BUILD_MIB=512 STUB_DOCKER_MIB=1000 run bash -c 'umask 077; exec "$@"' deploy-umask "$script" dev "$previous"
assert_rc 0 'first deployment succeeds with a private host umask'
assert_eq drwxr-xr-x "$(ls -ld "$base/releases/$previous" | cut -c1-10)" 'release root remains traversable by the container user under umask 077'
assert_eq drwxr-xr-x "$(ls -ld "$base/releases/$previous/bin" | cut -c1-10)" 'nested source directories remain traversable under umask 077'
assert_eq -rwxr-xr-x "$(ls -l "$base/releases/$previous/bin/deploy-host.sh" | cut -c1-10)" 'executable archive files retain readable executable modes'
assert_eq -rw-r--r-- "$(ls -l "$base/releases/$previous/docker-compose.php.yml" | cut -c1-10)" 'ordinary archive files remain readable under umask 077'
assert_eq -rw------- "$(ls -l "$base/.env" | cut -c1-10)" 'private host environment stays owner-only'
assert_eq "$env_before" "$(shasum "$base/.env")" 'restrictive-umask deploy never changes host credentials'
assert_contains "$T_OUT" 'SKIP migrations' 'missing migrations are explicitly skipped'
assert_eq "$base/releases/$previous" "$(readlink "$base/current")" 'current points at successful release'
assert_contains "$DEPLOY_CALLS" 'StrictHostKeyChecking=yes' 'SSH verifies pinned host keys'
assert_contains "$DEPLOY_CALLS" 'build php nginx node' 'all images build on host'
grep 'build php nginx node' "$DEPLOY_CALLS" > "$T_DIR/build-calls"
assert_contains "$T_DIR/build-calls" "tag=sha-${previous:0:12}" 'Compose builds the release tags directly'
assert_not_contains "$DEPLOY_CALLS" 'buildx create' 'the host builder stays'
assert_not_contains "$DEPLOY_CALLS" 'buildx prune' 'the successful build keeps its cache'
assert_contains "$T_DIR/build-calls" "APP_COMMIT=${previous:0:12} APP_VERSION=develop" 'Docker build receives the short commit and default dev version'
assert_contains "$T_OUT" "version=develop, commit=${previous:0:12}" 'deployment reports its version and short commit'
assert_contains "$T_OUT" 'synthetic-image-id' 'image IDs are logged'
assert_contains "$DEPLOY_CALLS" "basic-dev/php:sha-${previous:0:12}" 'images use the commit tag'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'edge=172.30.250.0/29/172.30.250.2/172.30.250.3 ' 'dev gets the default edge block and addresses when the host .env has none'
[ ! -e "$base/releases/$previous/untracked-secret" ] && pass 'untracked files never reach release' || fail 'untracked source uploaded'
# The incoming release has its ledger. Only the serving copy is missing.
mv "$base/releases/$previous/$writer" "$T_DIR/serving-writer.php" || exit 1
: > "$DEPLOY_CALLS"
run "$script" dev "$sha"
assert_rc 1 'deployment stops when the serving writer cannot be checked'
assert_contains "$T_OUT" "Cannot check newsletter withdrawals in $base/releases/$previous/$writer" 'the probe names the serving release'
assert_not_contains "$DEPLOY_CALLS" 'docker tag=' 'the probe precedes even the first Docker call'
assert_eq "$base/releases/$previous" "$(readlink "$base/current")" 'the serving release stays current'
mv "$T_DIR/serving-writer.php" "$base/releases/$previous/$writer" || exit 1
export STUB_HEALTH_FAIL=1
run "$script" dev "$sha"
assert_rc 1 'failed health check keeps deployment red'
assert_contains "$T_OUT" 'rolling back' 'health failure starts rollback'
assert_contains "$T_OUT" '== node: running unhealthy' 'the diagnostics name the unhealthy service and its state'
assert_contains "$T_OUT" '1 wget: download timed out' 'the diagnostics show the failing health-check output'
assert_contains "$T_OUT" 'last log line of node' 'the diagnostics show the last log lines of the unhealthy service'
assert_contains "$T_OUT" '== nginx: created' 'a service that never started is listed too'
assert_not_contains "$T_OUT" '== php:' 'a running healthy service is left out'
diagnosed=$(grep -n 'Diagnostics of the failed deployment' "$T_OUT" | cut -d: -f1); rolled=$(grep -n 'rolling back' "$T_OUT" | cut -d: -f1)
[ -n "$diagnosed" ] && [ -n "$rolled" ] && [ "$diagnosed" -lt "$rolled" ] && pass 'the diagnostics come before the rollback replaces the containers' || fail 'diagnostics missing or after the rollback'
assert_contains "$T_OUT" "Rollback restored $previous" 'previous images restart and pass health'
assert_eq "$base/releases/$previous" "$(readlink "$base/current")" 'rollback restores current symlink'
assert_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate --no-interaction --allow-no-migration' 'migrations run non-interactively'
if grep -qF "$canary" "$T_OUT" "$T_ERR" "$DEPLOY_CALLS"; then fail 'synthetic secret leaked'; else pass 'secret canary is absent from output and command arguments'; fi
export STUB_HEALTH_FAIL=0 STUB_UP_FAIL=1
run "$script" dev "$sha"
assert_rc 1 'failed Compose startup also rolls back'
assert_eq "$base/releases/$previous" "$(readlink "$base/current")" 'startup failure preserves previous release'
export STUB_UP_FAIL=0 STUB_BACKUP_FAIL=1 STUB_MIGRATE_FAIL=0
: > "$DEPLOY_CALLS"
run "$script" dev "$sha"
assert_rc 1 'a failed backup stops the deployment'
assert_contains "$T_OUT" 'synthetic failure' 'the backup failure is visible'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'no migration runs after a failed backup'
assert_eq "$base/releases/$previous" "$(readlink "$base/current")" 'a failed backup leaves the previous release current'
# Backup, migration and base data come before the switch (#2602): when one of them fails, the live containers were never replaced, so
# there is nothing to roll back, and the script proves that the previous release still answers with its own version and commit.
live_untouched() { # $1 what failed
  assert_not_contains "$DEPLOY_CALLS" 'up -d --no-build --wait' "$1: the live containers were not replaced"
  assert_not_contains "$DEPLOY_CALLS" '--force-recreate' "$1: the live containers were not restarted"
  assert_not_contains "$DEPLOY_CALLS" ' down' "$1: the live stack was not stopped"
  assert_eq "$base/releases/$previous" "$(readlink "$base/current")" "$1: the previous release stays current"
}
live_untouched 'failed backup'
# Even partial output from find must not count as a successful migration search.
mkdir "$T_DIR/search"
cat > "$T_DIR/search/find" <<'SH'
#!/bin/bash
if [ "$1" = backend/migrations ]; then
  echo backend/migrations/VersionTest.php
  exit 1
fi
exec /usr/bin/find "$@"
SH
chmod +x "$T_DIR/search/find"
: > "$DEPLOY_CALLS"
run env PATH="$T_DIR/search:$PATH" STUB_BACKUP_FAIL=0 "$script" dev "$sha"
assert_rc 1 'a failed migration search stops deployment before the switch'
assert_contains "$T_OUT" 'Cannot list the migrations' 'the operator knows which search failed'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'no migration starts after a failed search'
live_untouched 'failed migration search'

export STUB_BACKUP_FAIL=0 STUB_MIGRATE_FAIL=1
for step in migration seed; do
  : > "$DEPLOY_CALLS"
  run "$script" dev "$sha"
  assert_rc 1 "a failed $step fails the deployment"
  live_untouched "failed $step"
  assert_contains "$T_OUT" "The release $previous still serves" "failed $step: the previous release was checked and named"
  grep '^curl ' "$DEPLOY_CALLS" > "$T_DIR/curl-calls"
  assert_contains "$T_DIR/curl-calls" "tag=sha-${previous:0:12} " "failed $step: the health check expects the previous release"
  export STUB_MIGRATE_FAIL=0 STUB_SEED_FAIL=1
done
STUB_CURL_FAIL=1 run "$script" dev "$sha"
assert_rc 1 'a failed seed with a live release that does not answer fails'
assert_contains "$T_OUT" 'operator intervention required' 'a live release that does not answer is reported as such'
assert_not_contains "$T_OUT" 'still serves' 'nothing claims that it still serves'
export STUB_SEED_FAIL=0 STUB_DATABASE_FAIL=1
: > "$DEPLOY_CALLS"
run "$script" dev "$sha"
assert_rc 1 'a database server that does not start fails the deployment'
live_untouched 'database server not running'
export STUB_DATABASE_FAIL=0
: > "$DEPLOY_CALLS"
rm -f "$DEPLOY_CALLS.visitors"
run "$script" dev "$sha"
assert_rc 0 'healthy deployment succeeds'
assert_contains "$DEPLOY_CALLS" 'run --rm --no-deps -T php php bin/console app:seed' 'dev deployment seeds missing starter data'
backup_line=$(grep -n '^backup ' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
migrate_line=$(grep -n 'doctrine:migrations:migrate' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
seed_line=$(grep -n 'app:seed' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
health_line=$(grep -n 'curl ' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
switch_line=$(grep -n 'up -d --no-build --wait' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
[ -n "$migrate_line" ] && [ "$migrate_line" -lt "${seed_line:-0}" ] && [ "${seed_line:-0}" -lt "${health_line:-0}" ] && pass 'seed runs after migrations and before the health check' || fail 'seed order is wrong'
[ -n "$backup_line" ] && [ "$backup_line" -lt "$migrate_line" ] && pass 'the backup runs before the migration' || fail 'backup missing or after the migration'
transports_line=$(grep -n 'messenger:setup-transports' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
[ "$migrate_line" -lt "${transports_line:-0}" ] && [ "${transports_line:-0}" -lt "${seed_line:-0}" ] && pass 'the message table exists before anything can use it: no worker has started yet' || fail 'the message table is missing or too late'
[ "${seed_line:-0}" -lt "${switch_line:-0}" ] && pass 'the new containers start only after backup, migration and base data (#2602)' || fail 'the new containers start before the schema is ready'
assert_contains "$DEPLOY_CALLS" 'up -d --no-build --no-recreate --wait --wait-timeout 180 mariadb' 'a stopped database server is started, a running one is not replaced before the backup'
sink_line=$(grep -n 'app:mail:sink-account' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
[ "${switch_line:-0}" -lt "${sink_line:-0}" ] && pass 'the sender account is verified after the mail catcher of the new release runs' || fail 'the sender account is not verified after the switch'
# A release that reads a new table (#2602): no visitor gets a 500 at any moment of the deployment.
assert_contains "$DEPLOY_CALLS.visitors" 200 'the visitor was observed during the deployment'
assert_not_contains "$DEPLOY_CALLS.visitors" 500 'no visitor meets the new release before its migration'
# The check itself: the former order (switch, then backup and migration) must be seen as a 500.
git -C "$repo" show "$sha:bin/deploy-host.sh" |
  awk '/^# Backup and migration come before the switch/ { print "active=1; dc up -d --no-build --wait --wait-timeout 180; switch_current \"$release\"" } { print }' > "$T_DIR/former-order.sh"
assert_eq 1 "$(grep -c '^active=1; dc up' "$T_DIR/former-order.sh")" 'control: the former order is planted'
planted="$T_DIR/planted/basic-dev"
mkdir -p "$planted/releases/$sha" "$planted/tmp"
cp "$base/.env" "$planted/.env"
git -C "$repo" archive "$sha" | tar -xf - -C "$planted/releases/$sha"
cp "$T_DIR/former-order.sh" "$planted/releases/$sha/bin/deploy-host.sh"
: > "$DEPLOY_CALLS.migrated"
rm -f "$DEPLOY_CALLS.visitors" "$DEPLOY_CALLS.live"
run bash "$planted/releases/$sha/bin/deploy-host.sh" "$planted" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
assert_rc 0 'control: the former order deploys'
assert_contains "$DEPLOY_CALLS.visitors" "500 from sha-${sha:0:12}" 'control: the former order is seen as a 500 for visitors'
: > "$DEPLOY_CALLS"
run "$script" dev "$sha"
assert_rc 0 'the same release deploys again in the present order'
assert_contains "$DEPLOY_CALLS" 'run --rm --no-deps -T --workdir /var/www/html -e BACKUP_RECORDS_WITHDRAWALS=true php bash bin/backup.sh --runtime' 'dev backs up as the PHP container user from the project root'
assert_contains "$DEPLOY_CALLS" 'backup args=[--runtime] dir= env= keep=' 'later deployments use runtime defaults without host paths'
assert_contains "$T_OUT" 'backup: wrote /var/www/html/backend/var/data/backups/' 'deploy output names the archive on the persistent data volume'
assert_eq "$base/releases/$sha" "$(readlink "$base/current")" 'successful release becomes current'
[ ! -e "$base/shared/backups" ] && pass 'deploy does not create an unused host backup directory' || fail 'unused host backup directory created'
assert_eq d--------- "$(ls -ld "$STUB_HOST_PRIVATE" | cut -c1-10)" 'deploy leaves host-unreadable private media permissions unchanged'
assert_contains "$DEPLOY_CALLS" 'https://deploy.invalid:10210/en' 'English page is checked'
assert_contains "$DEPLOY_CALLS" 'https://deploy.invalid:10210/api/health' 'API readiness is checked'
assert_contains "$DEPLOY_CALLS" '--cacert' 'health checks use exported CA'
assert_not_contains "$DEPLOY_CALLS" ' --insecure' 'external checks never bypass TLS'
assert_contains "$DEPLOY_CALLS" 'image rm basic-dev/php:sha-000000000000' 'unused stack image tags are removed'
assert_eq "$env_before" "$(shasum "$base/.env")" 'host environment remains byte-identical'
: > "$DEPLOY_CALLS"
STUB_SINK_FAIL=1 run "$script" dev "$sha"
assert_rc 0 'an unverified sender account does not fail the deployment'
assert_contains "$T_OUT" 'Warning: the sender account for the test mail catcher is not verified' 'but the log says so'
assert_not_contains "$T_OUT" 'rolling back' 'and nothing is rolled back'
: > "$DEPLOY_CALLS"
run env BACKUP_KEEP=3 STUB_DOCKER_MIB=0 STUB_STACK_MIB=0 "$script" dev "$sha"
assert_rc 0 'same SHA can be deployed again'
assert_contains "$DEPLOY_CALLS" '-e BACKUP_KEEP=3 -e BACKUP_RECORDS_WITHDRAWALS=true php bash bin/backup.sh --runtime' 'an exported retention override reaches the runtime backup'
assert_contains "$DEPLOY_CALLS" 'backup args=[--runtime] dir= env= keep=3' 'the backup receives the retention override'
assert_not_contains "$DEPLOY_CALLS" 'build php nginx node' 'rerun preserves existing built images'
assert_contains "$DEPLOY_CALLS" 'app:seed' 'a repeated deploy runs the insert-if-missing seed again (SeedTest covers no overwrite)'
assert_not_contains "$DEPLOY_CALLS" 'prune' 'cleanup never prunes unrelated projects'
# Exercise the real archive/manifest path through deploy-host, with the current user standing in for www-data (#775).
# Only the database client, schema comparison and lock handshake are stubbed; no Docker daemon or privilege escalation is needed.
export STUB_REAL_BACKUP_SCRIPT="$T_ROOT/bin/backup.sh" STUB_REAL_BACKUP_DIR="$T_DIR/runtime-backups"
export STUB_REAL_PHP="$(command -v php)"
cat > "$T_DIR/stubs/php" <<'SH'
#!/bin/bash
case "$1" in
  *media-lock.php|*mail-lock.php) echo locked; read -r release; exit 0 ;;
  *backup-schema.php) grep -qx catalogue || exit 1; echo complete; exit 0 ;;
esac
exec "$STUB_REAL_PHP" "$@"
SH
cat > "$T_DIR/stubs/mariadb-dump" <<'SH'
#!/bin/bash
printf -- '-- MariaDB dump\nCREATE TABLE t(a int);\n-- Dump completed on test-only-date\n'
SH
cat > "$T_DIR/stubs/mariadb" <<'SH'
#!/bin/bash
case "$*" in
  *'table_name IS NOT NULL'*) echo 5 ;;
  *'JSON_ARRAY('*) echo catalogue ;;
  *Version20261105000100*|*contact_deletion*) echo 0 ;;
  *'FROM operators'*) echo 1 ;;
  *) printf '1\tDoctrineMigrations_V1\n' ;;
esac
SH
chmod +x "$T_DIR/stubs/"{php,mariadb,mariadb-dump}
chmod 600 "$STUB_RUNTIME_PRIVATE/original"
[ -O "$STUB_RUNTIME_PRIVATE" ] && pass 'private UUID belongs to the emulated container user' || fail 'private UUID owner differs'
# When root and runuser are available, also show that a different host UID cannot list this same mode-700 tree.
chmod 755 "$T_DIR"
if [ "$(id -u)" = 0 ] && command -v runuser >/dev/null 2>&1 && \
    runuser -u nobody -- test -x "${STUB_RUNTIME_PRIVATE%/*}" 2>/dev/null; then
  touch "$T_DIR/other-user-calls"
  chmod 666 "$T_DIR/other-user-calls"
  run runuser -u nobody -- env DEPLOY_CALLS="$T_DIR/other-user-calls" \
    STUB_HOST_PRIVATE="$STUB_RUNTIME_PRIVATE" "$repo/bin/backup.sh"
  assert_rc 1 'host-mode probe as another user fails on the mode-700 private UUID'
  assert_contains "$T_ERR" 'listing the files failed' 'another host user cannot list the private UUID'
else
  echo '  skip other-UID probe: unavailable; non-root host denial is emulated above with mode 000'
fi
: > "$DEPLOY_CALLS"
run env STUB_REAL_BACKUP=1 "$script" dev "$sha"
assert_rc 0 'deploy backup succeeds with real mode-700 private media'
archive=$(find "$STUB_REAL_BACKUP_DIR" -name 'basic-backup-*.tar.gz' -type f | head -1)
assert_file "$archive" 'deploy publishes a verified archive with private media'
assert_eq private-original "$(tar -xzOf "$archive" media/private/uuid/original)" 'deploy archive preserves the private original'
assert_eq drwx------ "$(ls -ld "$STUB_RUNTIME_PRIVATE" | cut -c1-10)" 'deploy preserves private UUID mode 700'
assert_eq -rw------- "$(ls -l "$STUB_RUNTIME_PRIVATE/original" | cut -c1-10)" 'deploy preserves private original mode 600'
assert_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'migration proceeds after the real backup succeeds'
rm "$T_DIR/stubs/"{php,mariadb,mariadb-dump}
# /api/health must report the version and commit just deployed; a stale or wrong answer fails the deployment.
: > "$DEPLOY_CALLS"
STUB_HEALTH_VERSION=0.0.1 run "$script" dev "$sha"
assert_rc 1 'a health answer with another version fails the deployment'
assert_contains "$T_OUT" "does not report version develop and commit ${sha:0:12}" 'the version mismatch is explained'
assert_contains "$T_OUT" 'rolling back' 'a version mismatch starts the rollback'
STUB_HEALTH_COMMIT=000000000000 run "$script" dev "$sha"
assert_rc 1 'a health answer with another commit fails the deployment'
assert_contains "$T_OUT" 'does not report version' 'the commit mismatch is explained'
for invalid_version in 'bad;version' 'bad version' '01234567890123456789012345678901234567890'; do
  : > "$DEPLOY_CALLS"
  run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 "$invalid_version" dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
  assert_rc 1 'invalid version argument is refused'
  assert_contains "$T_ERR" 'Invalid version' 'version validation explains the failure'
  assert_eq '' "$(cat "$DEPLOY_CALLS")" 'invalid version never reaches Docker'
done
echo '<?php // Another synthetic migration.' > "$repo/backend/migrations/VersionNext.php"
git -C "$repo" add backend/migrations/VersionNext.php
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -qm 'test: third release'
third=$(git -C "$repo" rev-parse HEAD)
export STUB_NEW_TAG="sha-${third:0:12}" STUB_RETAIN_TAG="sha-${sha:0:12}" STUB_BUILD_FAIL=1
for disk in docker stack; do
  : > "$DEPLOY_CALLS"
  if [ "$disk" = docker ]; then
    STUB_SPLIT=1 STUB_DOCKER_MIB=500 run "$script" dev "$third"
    assert_contains "$T_OUT" 'Docker has 500 MiB free and needs 5632 MiB' 'Docker is short'
  else
    STUB_SPLIT=1 STUB_STACK_MIB=0 run "$script" dev "$third"
    assert_contains "$T_OUT" 'stack has 0 MiB free and needs' 'the stack is short'
  fi
  assert_rc 1 "$disk: a separate full device stops the build"
  assert_not_contains "$DEPLOY_CALLS" 'build php nginx node' "$disk: nothing starts"
done
# The stand-in really allocates two MiB for cache and partial images. Include the release tree and logs.
for saved in "php:sha-${sha:0:12}" "php:sha-${previous:0:12}" other-cache; do echo keep > "$STUB_STORE/$saved"; done
used_kib() { du -sk "$STUB_STORE" "$base" | awk '{n+=$1} END {print n}'; }
before_build=$(used_kib)
log_allowance_kib=128
: > "$DEPLOY_CALLS"
run "$script" dev "$third"
assert_rc 1 'build failure stops before activation'
assert_contains "$T_OUT" 'no space left on device' 'the stand-in filled its disk'
assert_eq 'buildx prune -f --filter id=parent
buildx prune -f --filter id=child
buildx prune -f --filter id=foreign
buildx prune -f --filter id=parent' "$(sed -n 's/^.* hsts=[^ ]* \(.*prune.*\)$/\1/p' "$DEPLOY_CALLS")" 'only new records including a concurrent build, then just the blocked parent'
assert_not_contains "$DEPLOY_CALLS" "image rm basic-dev/node:$STUB_NEW_TAG" 'the existing tag stays'
assert_contains "$DEPLOY_CALLS" "image rm basic-dev/php:$STUB_NEW_TAG" 'the partial image goes'
[ "$(used_kib)" -le "$((before_build + log_allowance_kib))" ] && pass 'only log space remains' || fail 'the failed build kept space'
for saved in "php:sha-${sha:0:12}" "php:sha-${previous:0:12}" other-cache; do assert_eq keep "$(cat "$STUB_STORE/$saved")" "$saved stays"; done
assert_not_contains "$T_OUT" 'rolling back' 'build failure leaves running stack alone'
assert_eq "$base/releases/$sha" "$(readlink "$base/current")" 'build failure preserves current'
for failure in before after; do
  : > "$DEPLOY_CALLS"
  STUB_DU_FAIL=$failure run "$script" dev "$third"
  assert_rc 1 "$failure: the build failure stands"
  assert_contains "$T_OUT" 'cache stays. Check docker buildx du --verbose' "$failure: the operator gets the inspection command"
  assert_not_contains "$DEPLOY_CALLS" 'prune' "$failure: no prune with incomplete data"
  assert_not_contains "$DEPLOY_CALLS" 'image rm' "$failure: no image removal either"
  rm -f "$STUB_STORE/parent" "$STUB_STORE/child" "$STUB_STORE/foreign" "$STUB_STORE/php:$STUB_NEW_TAG"
done
: > "$DEPLOY_CALLS"
STUB_IMAGE_LIST_FAIL=1 run "$script" dev "$third"
assert_rc 1 'the build failure stands after an incomplete image list'
assert_contains "$T_OUT" 'Cannot list images' 'a failed inventory is reported'
assert_not_contains "$DEPLOY_CALLS" 'image rm' 'an incomplete image list protects every tag'
rm -f "$STUB_STORE/php:$STUB_NEW_TAG"
export STUB_BUILD_FAIL=0
: > "$DEPLOY_CALLS"
run "$script" dev "$third"
assert_rc 0 'a later release succeeds'
assert_eq 2 "$(count_files "$base/releases" '*')" 'retention keeps exactly two releases'
[ ! -d "$base/releases/$previous" ] && pass 'old release is removed' || fail 'old release remains'
assert_eq "$base/releases/$third" "$(readlink "$base/current")" 'current survives retention'
[ -d "$base/releases/$sha" ] && pass 'rollback candidate survives retention' || fail 'rollback candidate removed'
assert_not_contains "$DEPLOY_CALLS" "image rm basic-dev/php:sha-${sha:0:12}" 'retention preserves rollback image tag'
if grep -qF "$canary" "$T_OUT" "$T_ERR" "$DEPLOY_CALLS"; then fail 'synthetic secret leaked on success'; else pass 'successful output also excludes secret canary'; fi
# Release tags vX.Y.Z share the image repository with sha tags; the cleanup must never remove them.
assert_not_contains "$DEPLOY_CALLS" 'image rm basic-dev/php:v0.1.0' 'release tags are never removed by the cleanup'
# A rerun of an older SHA must leave the newer live release and its database alone.
for mode in newer fail empty malformed; do
  : > "$DEPLOY_CALLS"
  if [ "$mode" = newer ]; then
    run env STUB_REMOTE_HEAD="$third" "$script" dev "$sha"
    assert_rc 0 'an old run exits successfully when develop has advanced'
    assert_contains "$T_OUT" 'skipped: newer deploy exists' 'an obsolete deploy explains its skip'
  else
    run env STUB_REMOTE_MODE="$mode" "$script" dev "$sha"
    assert_rc 1 "$mode remote lookup fails closed"
    assert_contains "$T_OUT" 'cannot verify remote deployment head' "$mode lookup failure is explained"
  fi
  assert_eq "$base/releases/$third" "$(readlink "$base/current")" "$mode lookup leaves current unchanged"
  assert_not_contains "$DEPLOY_CALLS" ' up -d ' "$mode lookup never replaces running containers"
  assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' "$mode lookup never migrates"
  assert_not_contains "$DEPLOY_CALLS" 'backup args=' "$mode lookup never backs up"
  assert_not_contains "$DEPLOY_CALLS" 'app:seed' "$mode lookup never seeds"
  assert_not_contains "$DEPLOY_CALLS" 'image rm' "$mode lookup never prunes images"
  assert_not_contains "$T_OUT" 'rolling back' "$mode lookup never triggers rollback"
done
: > "$DEPLOY_CALLS"
run env STUB_REMOTE_HEAD="$third" "$script" dev "$third"
assert_rc 0 'the current remote develop head deploys'
assert_contains "$DEPLOY_CALLS" ' up -d ' 'the current head activates the stack'
lookup_line=$(grep -n '^git ls-remote' "$DEPLOY_CALLS" | cut -d: -f1)
up_line=$(grep -n ' up -d ' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
[ -n "$lookup_line" ] && [ "$lookup_line" -lt "${up_line:-0}" ] && pass 'head lookup precedes the first live state change' || fail 'head lookup missing or too late'
# Stage: gated by the Release workflow context; the tag vX.Y.Z of GITHUB_REF must resolve to exactly the deployed SHA;
# own stack, own ports, seeded with the demo data like dev.
stage="$T_DIR/basic-stage"
mkdir -p "$stage"
sed -e 's/^APP_NAME=.*/APP_NAME=basic-stage/' -e 's/^IMAGE_REPOSITORY=.*/IMAGE_REPOSITORY=basic-stage/' \
  -e 's/^NGINX_PORT=.*/NGINX_PORT=20200/' -e 's/^CADDY_PORT=.*/CADDY_PORT=20210/' "$base/.env" > "$stage/.env"
stage_env_before=$(shasum "$stage/.env")
ctx='GITHUB_ACTIONS=true GITHUB_WORKFLOW=Release'
export DEPLOY_BASSLAB_PATH_STAGE="$stage" DEPLOY_BASSLAB_URL_STAGE=https://deploy.invalid:20210
export DEPLOY_ENABLED_STAGE=true DEPLOY_STACK_STAGE=basic-stage DEPLOY_NGINX_PORT_STAGE=20200 DEPLOY_CADDY_PORT_STAGE=20210
git -C "$repo" tag v0.1.0 "$sha"
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid tag -a -m 'release' v0.2.0 "$previous"
for bad in refs/tags/v0.1.0-rc.1 refs/tags/v0.1.0-test.1 refs/tags/v0.1 refs/tags/0.1.0 refs/tags/v0.1.0x 'refs/tags/v0.1.0;ls' refs/heads/main v0.1.0; do
  run env $ctx GITHUB_REF="$bad" "$script" stage "$sha" --dry-run
  assert_rc 2 "stage refuses GITHUB_REF '$bad'"
  assert_contains "$T_ERR" 'release.yml only' "stage refusal for '$bad' names the release workflow"
done
run env $ctx GITHUB_REF=refs/tags/v0.1.9 "$script" stage "$sha" --dry-run
assert_rc 2 'stage refuses a tag that does not exist locally'
assert_contains "$T_ERR" 'release.yml only' 'missing tag names the release workflow'
run env $ctx GITHUB_REF=refs/tags/v0.2.0 "$script" stage "$sha" --dry-run
assert_rc 2 'stage refuses a tag that resolves to another commit'
assert_contains "$T_ERR" 'does not resolve' 'tag/SHA mismatch is explained'
run env $ctx GITHUB_REF=refs/tags/v0.1.0 DEPLOY_BASSLAB_PATH_STAGE="$T_DIR/basic-dev" "$script" stage "$sha" --dry-run
assert_rc 2 'dev paths cannot be deployed as stage'
run env $ctx GITHUB_REF=refs/tags/v0.1.0 DEPLOY_BASSLAB_URL_STAGE=http://deploy.invalid:20210 "$script" stage "$sha" --dry-run
assert_rc 2 'stage URL must use HTTPS'
run env -u DEPLOY_BASSLAB_URL_STAGE $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha" --dry-run
assert_rc 2 'stage URL is required'
assert_contains "$T_ERR" 'Missing key DEPLOY_BASSLAB_URL_STAGE' 'missing stage variable is named'
: > "$DEPLOY_CALLS"
run env $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha" --dry-run
assert_rc 0 'stage dry run with a matching tag succeeds'
assert_contains "$T_OUT" "DRY RUN: stage" 'stage dry run names the environment'
assert_contains "$T_OUT" "must report version 0.1.0 and commit ${sha:0:12}" 'stage dry run names the version and commit to be verified'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'stage dry run never invokes SSH or Docker'
# Two release tags on one commit: the host reads the version from the commit, so the run of the older tag must not deploy the newer one.
for tag in v0.1.2 v0.1.10 v0.2; do git -C "$repo" tag "$tag" "$sha"; done
for older in v0.1.0 v0.1.2; do
  run env $ctx GITHUB_REF=refs/tags/$older "$script" stage "$sha"
  assert_rc 0 "the run of $older ends green beside a newer tag on the same commit"
  assert_contains "$T_OUT" 'skipped: newer deploy exists (v0.1.10 names the same commit)' "the run of $older says which tag deploys"
done
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'neither of them contacted the host'
run env $ctx GITHUB_REF=refs/tags/v0.1.10 "$script" stage "$sha" --dry-run
assert_contains "$T_OUT" 'must report version 0.1.10 and' 'the newest of the tags deploys under its own version'
git -C "$repo" tag -d v0.1.2 v0.1.10 v0.2 >/dev/null
# Outside the release.yml context a matching local tag is not enough, dry run included.
for missing in GITHUB_ACTIONS GITHUB_WORKFLOW GITHUB_REF; do
  context=()
  for pair in GITHUB_ACTIONS=true GITHUB_WORKFLOW=Release GITHUB_REF=refs/tags/v0.1.0; do
    case "$pair" in "$missing="*) ;; *) context+=("$pair") ;; esac
  done
  run env -u GITHUB_ACTIONS -u GITHUB_WORKFLOW -u GITHUB_REF "${context[@]}" "$script" stage "$sha" --dry-run
  assert_rc 2 "stage dry run is refused without $missing"
  assert_contains "$T_ERR" 'release.yml only' "refusal without $missing names the release workflow"
done
run env GITHUB_ACTIONS=true GITHUB_WORKFLOW=CD GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha"
assert_rc 2 'stage is refused from another workflow'
assert_contains "$T_ERR" 'release.yml only' 'other workflow is pointed to release.yml'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'refused stage deployments never invoke SSH or Docker'
export STUB_NEW_TAG="sha-${sha:0:12}" STUB_RETAIN_TAG=''
# Somebody has set up a stack of this name by hand. A first deployment that fails does not stop it, and it leaves no mark that would call it our own.
: > "$DEPLOY_CALLS"
STUB_CONTAINERS=0123456789ab STUB_CONTAINERS_OF=basic-stage STUB_HEALTH_VERSION=0.1.0-rc.1 run env $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha"
assert_rc 1 'a first deployment over containers set up by hand fails'
assert_contains "$T_OUT" 'somebody has set them up by hand' 'the log names them'
assert_not_contains "$DEPLOY_CALLS" ' down --remove-orphans' 'and none of them is removed'
[ ! -e "$stage/.deploy-first" ] && pass 'and no mark says that they are remains' || fail 'a mark makes them ours'
# A first deployment whose health answer reports another version stops the stack; nothing is current.
: > "$DEPLOY_CALLS"
STUB_HEALTH_VERSION=0.1.0-rc.1 run env $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha"
assert_rc 1 'stage with a wrong version in /api/health fails'
assert_contains "$T_OUT" 'does not report version 0.1.0' 'the wrong version is named'
assert_contains "$T_OUT" 'First deployment: no previous release' 'a failed first stage deployment stops the stack'
assert_contains "$DEPLOY_CALLS" ' down --remove-orphans' 'with the containers that it has made itself'
[ ! -e "$stage/current" ] && pass 'a failed first stage deployment leaves no current release' || fail 'current exists after a failed first deployment'
: > "$DEPLOY_CALLS"
run env $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha"
assert_rc 0 'a rerun of the stage deployment converges'
assert_contains "$DEPLOY_CALLS" 'run --rm --no-deps -T --workdir /var/www/html -e BACKUP_RECORDS_WITHDRAWALS=false php bash bin/backup.sh --runtime' 'first stage deploy uses runtime backup'
assert_not_contains "$DEPLOY_CALLS" '--if-database-exists' 'and with MariaDB it has to make an archive'
assert_not_contains "$DEPLOY_CALLS" 'build php nginx node' 'the rerun reuses the images built by the failed run'
assert_eq "$stage/releases/$sha" "$(readlink "$stage/current")" 'stage current points at the release'
assert_contains "$DEPLOY_CALLS" "deploy-host.sh $stage $sha https://deploy.invalid:20210 2 0.1.0 stage $DEPLOY_REPOSITORY_URL basic-stage 20200 20210 bassix/basic" 'version, environment and the configured target are passed to the host script'
assert_contains "$DEPLOY_CALLS" "basic-stage/php:sha-${sha:0:12}" 'stage images use the basic-stage repository'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'edge=172.30.251.0/29/172.30.251.2/172.30.251.3 ' 'stage gets its own edge block and addresses when the host .env has none'
list="$stage/releases/$sha/bin/docker-list.sh"; cp "$list" "$T_DIR/list"; sed 's/docker-compose\.mailer\.yml//' "$T_DIR/list" > "$list"; : > "$DEPLOY_CALLS"
run env $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha"
assert_rc 1 'a release without the mail catcher does not start on stage'
assert_contains "$T_OUT" 'have no mail catcher, so stage would send real mail' 'and the run says why'
assert_not_contains "$DEPLOY_CALLS" ' compose ' 'before any container'
cat "$T_DIR/list" > "$list"
: > "$DEPLOY_CALLS"
rm -f "$stage/releases/$sha/.deploy-built"
run env $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha"
assert_rc 0 'stage deployment succeeds'
grep 'build php nginx node' "$DEPLOY_CALLS" > "$T_DIR/build-calls"
assert_contains "$T_DIR/build-calls" "APP_COMMIT=${sha:0:12} APP_VERSION=0.1.0" 'stage build receives the commit and the tag version'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'APP_VERSION=0.1.0' 'Compose up receives the tag version at runtime'
assert_contains "$T_DIR/up-calls" ' suffix=-stage ' 'stage has its own cookies'
assert_contains "$T_OUT" "version=0.1.0, commit=${sha:0:12}" 'stage deployment reports the version and commit'
assert_eq 0.1.0 "$(cat "$stage/releases/$sha/.deploy-version")" 'the deployed version is recorded for rollback'
assert_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'stage migrates'
assert_contains "$DEPLOY_CALLS" 'backup args=[--runtime] dir= env= keep=' 'later stage deploys require a backup using runtime defaults'
assert_contains "$DEPLOY_CALLS" 'run --rm --no-deps -T php php bin/console app:seed' 'stage loads the demo data'
assert_not_contains "$T_OUT" 'SKIP seed' 'stage does not skip the seed'
migrate_line=$(grep -n 'doctrine:migrations:migrate' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
seed_line=$(grep -n 'app:seed' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
health_line=$(grep -n 'curl ' "$DEPLOY_CALLS" | head -1 | cut -d: -f1)
[ -n "$migrate_line" ] && [ "$migrate_line" -lt "${seed_line:-0}" ] && [ "${seed_line:-0}" -lt "${health_line:-0}" ] && pass 'stage seed runs after the migrations and before the health check' || fail 'stage seed order is wrong'
assert_contains "$DEPLOY_CALLS" 'https://deploy.invalid:20210/en' 'stage page is checked on the stage origin'
assert_contains "$DEPLOY_CALLS" 'https://deploy.invalid:20210/api/health' 'stage health check uses the stage origin'
assert_contains "$DEPLOY_CALLS" '--cacert' 'stage health check uses the stack CA'
assert_not_contains "$DEPLOY_CALLS" ' --insecure' 'stage checks never bypass TLS'
assert_not_contains "$DEPLOY_CALLS" 'image rm basic-stage/php:v0.1.0' 'stage cleanup keeps release tags'
assert_eq "$stage_env_before" "$(shasum "$stage/.env")" 'stage host environment remains byte-identical'
if grep -qF "$canary" "$T_OUT" "$T_ERR" "$DEPLOY_CALLS"; then fail 'synthetic secret leaked in the stage deployment'; else pass 'stage output also excludes secret canary'; fi
# A newer stable tag supersedes an old run; prereleases are excluded and annotated tags are peeled.
refs="$T_DIR/remote-refs"
printf '%s\trefs/tags/v0.1.0\n%s\trefs/tags/v0.9.0\n%s\trefs/tags/v0.10.0\n' "$sha" "$sha" "$third" > "$refs"
: > "$DEPLOY_CALLS"
run env $ctx GITHUB_REF=refs/tags/v0.1.0 STUB_REMOTE_REFS="$refs" "$script" stage "$sha"
assert_rc 0 'an old release run is skipped after a newer stable tag'
assert_contains "$T_OUT" 'skipped: newer deploy exists' 'stage explains the superseded tag'
assert_eq "$stage/releases/$sha" "$(readlink "$stage/current")" 'stage skip leaves current unchanged'
assert_not_contains "$DEPLOY_CALLS" ' up -d ' 'stage skip never replaces containers'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'stage skip never migrates'
assert_not_contains "$T_OUT" 'rolling back' 'stage skip never triggers rollback'
printf '%s\trefs/tags/v0.1.0\n%s\trefs/tags/v0.1.0^{}\n%s\trefs/tags/v9.0.0-test.1\n' "$previous" "$sha" "$third" > "$refs"
run env $ctx GITHUB_REF=refs/tags/v0.1.0 STUB_REMOTE_REFS="$refs" "$script" stage "$sha"
assert_rc 0 'the latest stable annotated tag deploys using its peeled commit'
assert_contains "$T_OUT" "Deployed $sha" 'the current stage tag is activated'
printf '%s\trefs/tags/v0.9.0\n%s\trefs/tags/v0.10.0\n' "$third" "$sha" > "$refs"
run env STUB_REMOTE_REFS="$refs" bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 0.10.0 stage "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 0 'stable tags are ordered numerically: 0.10.0 succeeds after 0.9.0'
run env $ctx GITHUB_REF=refs/tags/v0.1.0 "$script" stage "$sha"
assert_rc 0 'the stage version is reset for subsequent rollback scenarios'
printf '%s\trefs/tags/v0.1.0\n' "$third" > "$refs"
: > "$DEPLOY_CALLS"
run env $ctx GITHUB_REF=refs/tags/v0.1.0 STUB_REMOTE_REFS="$refs" "$script" stage "$sha"
assert_rc 0 'a tag moved after checkout skips the obsolete commit'
assert_contains "$T_OUT" 'skipped: newer deploy exists' 'a moved tag explains its skip'
assert_not_contains "$DEPLOY_CALLS" ' up -d ' 'a moved tag never activates the obsolete commit'
# A failing stage seed counts like a failing migration: the live release is not replaced.
git -C "$repo" tag v0.2.1 "$third"
export STUB_NEW_TAG="sha-${third:0:12}" STUB_SEED_FAIL=1
run env $ctx GITHUB_REF=refs/tags/v0.2.1 "$script" stage "$third"
assert_rc 1 'a failing stage seed fails the deployment'
assert_eq "$stage/releases/$sha" "$(readlink "$stage/current")" 'a failing stage seed leaves the previous release current'
export STUB_SEED_FAIL=0
# Rollback restores the version of the previous release; an unreadable record falls back to develop.
export STUB_HEALTH_FAIL=1
: > "$DEPLOY_CALLS"
run env $ctx GITHUB_REF=refs/tags/v0.2.1 "$script" stage "$third"
assert_rc 1 'a failing health check on the next tag fails the deployment'
assert_contains "$T_OUT" "Rollback restored $sha" 'the previous stage release is restored'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" "tag=sha-${third:0:12} APP_COMMIT=${third:0:12} APP_VERSION=0.2.1 " 'the new tag was started with its version'
assert_contains "$T_DIR/up-calls" "tag=sha-${sha:0:12} APP_COMMIT=${sha:0:12} APP_VERSION=0.1.0 " 'rollback starts the previous images with the previous version'
assert_contains "$T_DIR/up-calls" "--force-recreate --wait" 'the rollback recreates the containers instead of keeping the ones that failed'
assert_eq 0.1.0 "$(cat "$stage/releases/$sha/.deploy-version")" 'the previous version record is untouched'
printf 'bad;version\n' > "$stage/releases/$sha/.deploy-version"
: > "$DEPLOY_CALLS"
run env $ctx GITHUB_REF=refs/tags/v0.2.1 "$script" stage "$third"
assert_rc 1 'the failing tag is rolled back again'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" "tag=sha-${sha:0:12} APP_COMMIT=${sha:0:12} APP_VERSION=develop " 'an invalid version record falls back to develop on rollback'
export STUB_HEALTH_FAIL=0 STUB_NEW_TAG="sha-${sha:0:12}"
printf '0.1.0\n' > "$stage/releases/$sha/.deploy-version"
# Fail closed (#1033): a repository deploys only to the targets it configured itself, never to the starter's stacks.
: > "$DEPLOY_CALLS"
run env -u DEPLOY_ENABLED_DEV "$script" dev "$sha"
assert_rc 2 'a repository that did not enable dev is refused'
assert_contains "$T_ERR" 'DEPLOY_ENABLED_DEV=true' 'the refusal names the enabling variable'
run env DEPLOY_ENABLED_DEV=1 "$script" dev "$sha" --dry-run
assert_rc 2 'only the literal true enables a target, dry run included'
run env -u DEPLOY_STACK_DEV "$script" dev "$sha" --dry-run
assert_rc 2 'a missing stack name is refused, there is no default'
assert_contains "$T_ERR" 'DEPLOY_STACK_DEV' 'the missing stack variable is named'
assert_not_contains "$T_ERR" 'basic-dev' 'no starter stack name is suggested as a default'
run env -u DEPLOY_NGINX_PORT_DEV "$script" dev "$sha" --dry-run
assert_rc 2 'a missing nginx port is refused'
run env -u DEPLOY_CADDY_PORT_DEV "$script" dev "$sha" --dry-run
assert_rc 2 'a missing Caddy port is refused'
run env GITHUB_REPOSITORY=example-org/acme-shop "$script" dev "$sha" --dry-run
assert_rc 2 'the starter dev stack is refused in a build-out repository'
assert_contains "$T_ERR" 'refusing the starter stack basic-dev' 'the starter stack refusal is explained'
run env -u GITHUB_REPOSITORY "$script" dev "$sha" --dry-run
assert_rc 2 'the starter dev stack is refused when the repository is unknown (URL is not bassix/basic)'
run env GITHUB_REPOSITORY=example-org/acme-shop DEPLOY_STACK_DEV=basic-stage DEPLOY_BASSLAB_PATH_DEV="$T_DIR/basic-stage" "$script" dev "$sha" --dry-run
assert_rc 2 'the starter stage stack name is refused in a build-out repository too'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'refusals never invoke SSH or Docker'
own="$T_DIR/acme-shop-dev"
run env GITHUB_REPOSITORY=example-org/acme-shop DEPLOY_STACK_DEV=acme-shop-dev DEPLOY_NGINX_PORT_DEV=11200 DEPLOY_CADDY_PORT_DEV=11210 DEPLOY_BASSLAB_PATH_DEV="$own" "$script" dev "$sha" --dry-run
assert_rc 0 'a build-out with its own stack and ports proceeds'
assert_contains "$T_OUT" "$own" 'the dry run names the build-out directory'
run env GITHUB_REPOSITORY=example-org/acme-shop DEPLOY_STACK_DEV=acme-shop-dev DEPLOY_NGINX_PORT_DEV=11200 DEPLOY_CADDY_PORT_DEV=11210 DEPLOY_BASSLAB_PATH_DEV="$base" "$script" dev "$sha" --dry-run
assert_rc 2 'the directory must end in the configured stack name'
run env DEPLOY_NGINX_PORT_DEV=11200 DEPLOY_CADDY_PORT_DEV=11200 "$script" dev "$sha" --dry-run
assert_rc 2 'equal ports are refused'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'refusals and dry runs never invoke SSH or Docker'
# The host half refuses without a target and the starter's stack outside the starter repository.
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL"
assert_rc 1 'the host script refuses a call without a configured stack'
assert_contains "$T_ERR" 'no target configured' 'the host refusal says that the target is missing'
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 example-org/acme-shop
assert_rc 1 'the host script refuses the starter stack for a foreign repository'
assert_contains "$T_ERR" 'refusing the starter stack' 'the host refusal is explained'
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210
assert_rc 1 'the host script refuses the starter stack without a repository'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'host refusals never invoke Docker'
# The host half guards each environment against the other one.
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2
assert_rc 1 'the host script has no default environment'
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop stage "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
assert_rc 1 'the host script refuses a dev stack in stage mode'
assert_contains "$T_ERR" 'basic-dev belongs to dev' 'the dev stack is bound to dev, explained'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'dev stack in stage mode reaches neither Docker nor ssh (no build)'
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 1 'the host script refuses the stage stack in dev mode'
assert_contains "$T_ERR" 'basic-stage belongs to stage' 'the stage stack is bound to stage, explained'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'stage stack in dev mode reaches neither Docker nor ssh (no build)'
run env DEPLOY_STACK_DEV=basic-stage DEPLOY_NGINX_PORT_DEV=20200 DEPLOY_CADDY_PORT_DEV=20210 DEPLOY_BASSLAB_PATH_DEV="$stage" "$script" dev "$sha" --dry-run
assert_rc 2 'bin/deploy.sh refuses dev with the stage stack'
run env GITHUB_REPOSITORY=example-org/acme-shop DEPLOY_STACK_DEV=acmeshop-dev DEPLOY_NGINX_PORT_DEV=10200 DEPLOY_CADDY_PORT_DEV=10310 DEPLOY_BASSLAB_PATH_DEV="$T_DIR/acmeshop-dev" "$script" dev "$sha" --dry-run
assert_rc 2 'the starter port blocks are reserved outside the starter repository'
run env 'GITHUB_REPOSITORY=a b;c/d' "$script" dev "$sha" --dry-run
assert_rc 2 'a malformed repository name is refused'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'none of these refusals reaches Docker or ssh'
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 develop prod "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 1 'the host script refuses unknown environments'
sed -i.bak -e 's/^DOCKER_MODE=.*/DOCKER_MODE=prod/' "$stage/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 develop stage "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 1 'stage with prod Compose mode is rejected'
assert_contains "$T_OUT" 'Stage requires staging Compose mode' 'prod mode on stage is explained'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'prod mode on stage is rejected before any Docker call'
sed -i.bak -e 's/^DOCKER_MODE=.*/DOCKER_MODE=staging/' "$stage/.env"
sed -i.bak -e 's/^NGINX_PORT=.*/NGINX_PORT=10200/' "$stage/.env"
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 develop stage "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 1 'the host script refuses a stage stack on dev ports'
sed -i.bak -e 's/^NGINX_PORT=.*/NGINX_PORT=20200/' "$stage/.env"
# Each EDGE_* key of the host .env is resolved on its own: own values win, missing addresses follow the resolved subnet,
# and the .env.dist defaults on stage count as unset because they are the dev block.
printf 'EDGE_SUBNET=10.99.0.0/29\nEDGE_CADDY_ADDR=10.99.0.5\nEDGE_NGINX_ADDR=10.99.0.6\n' >> "$stage/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 0.1.0 stage "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 0 'stage deploys with the edge values of the host .env'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'edge=10.99.0.0/29/10.99.0.5/10.99.0.6 ' 'subnet and both addresses of the host .env win'
sed -i.bak -e '/^EDGE_CADDY_ADDR=/d' -e '/^EDGE_NGINX_ADDR=/d' "$stage/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 0.1.0 stage "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 0 'stage deploys with an own subnet and no addresses'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'edge=10.99.0.0/29/10.99.0.2/10.99.0.3 ' 'missing addresses follow the own subnet'
sed -i.bak -e 's#^EDGE_SUBNET=.*#EDGE_SUBNET=10.99.0.8/29#' "$stage/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 0.1.0 stage "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 0 'stage deploys with a subnet that does not start at .0'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'edge=10.99.0.8/29/10.99.0.10/10.99.0.11 ' 'missing addresses are the network address plus 2 and 3'
sed -i.bak -e 's#^EDGE_SUBNET=.*#EDGE_SUBNET=172.30.250.0/29#' "$stage/.env"
printf 'EDGE_CADDY_ADDR=172.30.250.2\nEDGE_NGINX_ADDR=172.30.250.3\n' >> "$stage/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$stage" "$sha" https://deploy.invalid:20210 2 0.1.0 stage "$DEPLOY_REPOSITORY_URL" basic-stage 20200 20210 bassix/basic
assert_rc 0 'stage deploys with a copied .env.dist default'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'edge=172.30.251.0/29/172.30.251.2/172.30.251.3 ' 'the .env.dist defaults on stage are replaced by the stage block'
sed -i.bak -e '/^EDGE_/d' "$base/.env"
printf 'EDGE_SUBNET=172.30.250.0/29\nEDGE_CADDY_ADDR=172.30.250.4\n' >> "$base/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
assert_rc 0 'dev deploys with a partial set of edge keys'
grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" 'edge=172.30.250.0/29/172.30.250.4/172.30.250.3 ' 'on dev an own address wins and the missing one follows the subnet'
assert_contains "$DEPLOY_CALLS" 'keep= days= protect=' 'without a setting the backup decides by the mode of the stack'
sed -i.bak -e 's/^BACKUP_KEEP=.*/BACKUP_KEEP=5/' -e 's/^BACKUP_KEEP_DAYS=.*/BACKUP_KEEP_DAYS=3/' "$base/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
assert_rc 0 'deploy accepts retention configured on the host'
assert_contains "$DEPLOY_CALLS" 'backup args=[--runtime] dir= env= keep=5 days=3 protect=' 'host retention configuration reaches the runtime backup'
# A build-out on the same host (a customer build-out): its own stack, ports, image repository and edge block match the configured target.
ft="$T_DIR/acmeshop-dev"
mkdir -p "$ft/tmp" "$ft/releases"
git -C "$repo" archive --prefix="releases/$sha/" "$sha" | tar -x -C "$ft"
sed -e 's/^APP_NAME=.*/APP_NAME=acmeshop-dev/' -e 's/^IMAGE_REPOSITORY=.*/IMAGE_REPOSITORY=acmeshop-dev/' \
  -e 's/^NGINX_PORT=.*/NGINX_PORT=10300/' -e 's/^CADDY_PORT=.*/CADDY_PORT=10310/' -e '/^EDGE_/d' "$base/.env" > "$ft/.env"
printf 'EDGE_SUBNET=172.30.252.0/29\n' >> "$ft/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$ft" "$sha" https://deploy.invalid:10310 2 develop dev "$DEPLOY_REPOSITORY_URL" acmeshop-dev 10300 10310 example-org/acme-shop
assert_rc 0 'a configured foreign stack on its own port block is deployed'
assert_contains "$DEPLOY_CALLS" 'acmeshop-dev/php:sha-' 'the images use the configured image repository'
assert_not_contains "$DEPLOY_CALLS" 'basic-dev/php:sha-' 'no starter image repository is touched'
run bash "$repo/bin/deploy-host.sh" "$ft" "$sha" https://deploy.invalid:10310 2 develop dev "$DEPLOY_REPOSITORY_URL" acmeshop-dev 10301 10311 example-org/acme-shop
assert_rc 1 'the host .env must match the configured ports'
run bash "$repo/bin/deploy-host.sh" "$ft" "$sha" https://deploy.invalid:10310 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10300 10310 example-org/acme-shop
assert_rc 1 'a basic-dev name from the foreign repository is refused even on foreign ports'
# The CD path derives ROBOTS_NOINDEX like docker-up: on for staging, off for production, and an explicit host value wins (#1210).
robots_deploy() {
  sed -i.bak -e "s/^DOCKER_MODE=.*/DOCKER_MODE=$1/" -e "s/^ROBOTS_NOINDEX=.*/ROBOTS_NOINDEX=$2/" "$base/.env"
  : > "$DEPLOY_CALLS"
  run "$script" dev "$sha"
  assert_rc 0 "deploy in $1 mode with ROBOTS_NOINDEX='$2' succeeds"
  grep ' up -d ' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
}
robots_deploy staging ''
assert_contains "$T_DIR/up-calls" ' robots=1 ' 'a staging deploy derives ROBOTS_NOINDEX=1'
robots_deploy prod ''
assert_contains "$T_DIR/up-calls" ' robots=0 ' 'a production deploy derives ROBOTS_NOINDEX=0'
robots_deploy prod 1
assert_contains "$T_DIR/up-calls" ' robots=1 ' 'an explicit ROBOTS_NOINDEX=1 wins in production'
robots_deploy staging 0
assert_contains "$T_DIR/up-calls" ' robots=0 ' 'an explicit ROBOTS_NOINDEX=0 wins in staging'
robots_deploy staging ''
# The deployed model is a host setting, validated before Docker and applied through the common mechanism.
sed -i.bak -e 's/^APP_CONTENT_MODEL=.*/APP_CONTENT_MODEL=v4/' "$base/.env"
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
assert_rc 0 'deploy selects the model from its host configuration'
assert_contains "$base/releases/$sha/backend/var/cache/content-model.yaml" 'app.content_model: v4' 'deploy applies the shared build-time override before compiling'
sed -i.bak -e 's/^APP_CONTENT_MODEL=.*/APP_CONTENT_MODEL=invalid/' "$base/.env"
: > "$DEPLOY_CALLS"
run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
assert_rc 1 'invalid model stops deployment'
assert_contains "$T_OUT" 'APP_CONTENT_MODEL must be v3 or v4' 'deploy explains the model refusal'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'invalid model starts no Docker operation'
sed -i.bak -e 's/^APP_CONTENT_MODEL=.*/APP_CONTENT_MODEL=v3/' "$base/.env"
# A refused APP_MODULES_AVAILABLE fails the new image's container build before any running container is replaced (#2067).
: > "$DEPLOY_CALLS"
STUB_WARMUP_FAIL=1 run bash "$repo/bin/deploy-host.sh" "$base" "$sha" https://deploy.invalid:10210 2 develop dev \
  "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic
assert_rc 1 'a refused module key stops the deployment'
assert_contains "$DEPLOY_CALLS" '--entrypoint php php bin/modules-check.php' 'the new image checks the module key before the swap, without the entrypoint'
assert_not_contains "$DEPLOY_CALLS" ' up -d' 'no running container is replaced after a refused module key'
assert_contains "$T_OUT" 'APP_MODULES_AVAILABLE is refused' 'the message names the key'
assert_not_contains "$T_OUT" 'rolling back' 'nothing was activated, so nothing is rolled back'
# A release without bin/backup.sh must never migrate.
git -C "$repo" rm -q bin/backup.sh
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -qm 'test: release without the backup script'
nobackup=$(git -C "$repo" rev-parse HEAD)
: > "$DEPLOY_CALLS"
run "$script" dev "$nobackup"
assert_rc 1 'a release without bin/backup.sh fails'
assert_not_contains "$DEPLOY_CALLS" 'up -d --no-build --wait' 'a release without bin/backup.sh never replaces the live containers'
assert_contains "$T_OUT" 'Missing bin/backup.sh' 'the missing script is named'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'no migration runs without the backup script'
# The current caller refuses legacy archives whose host script predates the guard.
sed '/^# Deployment freshness guard v1\.$/d' "$repo/bin/deploy-host.sh" > "$T_DIR/legacy-host"
mv "$T_DIR/legacy-host" "$repo/bin/deploy-host.sh"
git -C "$repo" add bin/deploy-host.sh
git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -qm 'test: legacy deploy script'
legacy=$(git -C "$repo" rev-parse HEAD)
: > "$DEPLOY_CALLS"
run "$script" dev "$legacy"
assert_rc 2 'an archive without the guard is refused'
assert_contains "$T_ERR" 'no deployment freshness guard' 'legacy archive refusal is explained'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'a legacy archive never reaches SSH or Docker'
chmod 700 "$STUB_HOST_PRIVATE"
finish
