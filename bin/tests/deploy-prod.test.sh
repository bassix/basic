#!/bin/bash
# The production target (#2142) of bin/deploy.sh and bin/deploy-host.sh: who and what is refused before anything is contacted, what
# each failure on the host leaves behind, and the wall between production and the other environments. The order of the steps that
# all environments share (backup and migration before the switch, #2602) is in deploy.test.sh. Stubs only, nothing is contacted.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
commit_release() { # $1 message; prints the commit
  git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -q --allow-empty -m "$1"
  git -C "$repo" rev-parse HEAD
}
project_tag() { git -C "$repo" -c user.name=Test -c user.email=test@example.invalid tag -a -m "$1" "$1" "$2"; }
main_is() { git -C "$repo" update-ref refs/remotes/origin/main "$1"; }
prod="$T_DIR/acme-prod"
mkdir -p "$prod/releases" "$prod/tmp"
sed -e 's/^APP_NAME=.*/APP_NAME=acme-prod/' -e 's/^IMAGE_REPOSITORY=.*/IMAGE_REPOSITORY=acme-prod/' -e 's/^NGINX_PORT=.*/NGINX_PORT=30200/' \
  -e 's/^CADDY_PORT=.*/CADDY_PORT=30210/' -e 's/^DOCKER_MODE=.*/DOCKER_MODE=prod/' -e 's/^DB=.*/DB=mariadb/' \
  -e 's#^APP_PUBLIC_BASE_URL=.*#APP_PUBLIC_BASE_URL=https://www.example.test#' "$base/.env" > "$prod/.env"
env_before=$(shasum "$prod/.env")
project_tag site-v1.0.0 "$sha"
main_is "$sha"

# ---- the runner side: a dry run decides everything before a secret exists in the job ----
# The shared variables of dev and stage name a canary host: production must never fall back to them.
export DEPLOY_BASSLAB_HOST=shared-canary.invalid DEPLOY_BASSLAB_USER=shared-canary GITHUB_REPOSITORY=example-org/acme
export DEPLOY_ENABLED_PROD=true DEPLOY_STACK_PROD=acme-prod DEPLOY_NGINX_PORT_PROD=30200 DEPLOY_CADDY_PORT_PROD=30210
export DEPLOY_HOST_PROD=production.invalid DEPLOY_PORT_PROD=22 DEPLOY_USER_PROD=deploy-acme DEPLOY_KEEP_PROD=2
export DEPLOY_PATH_PROD="$prod" DEPLOY_URL_PROD=https://127.0.0.1:30210 DEPLOY_APPROVERS_PROD=anna,bob.b
approved=(GITHUB_ACTIONS=true GITHUB_WORKFLOW=Production GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/tags/site-v1.0.0
  GITHUB_ACTOR=anna DEPLOY_CONFIRM_TAG=site-v1.0.0 DEPLOY_RUN_ATTEMPT=1)
# request <changed variables…>: the dry run of an approved request with some variables changed (an empty value counts as missing).
request() { run env "${approved[@]}" "$@" "$script" prod "$sha" --dry-run; }
refused() { # $1 text of the refusal, $2 description, then the changed variables
  local text=$1 what=$2; shift 2
  request "$@"
  assert_rc 2 "$what"
  assert_contains "$T_ERR" "$text" "$what: the reason is named"
}
: > "$DEPLOY_CALLS"
request
assert_rc 0 'an approved request on a project tag passes the dry run'
assert_contains "$T_OUT" "DRY RUN: prod -> deploy-acme@production.invalid:22 $prod" 'the dry run names the production host, account and directory'
assert_contains "$T_OUT" "must report version site-v1.0.0 and commit ${sha:0:12}" 'the version is the whole project tag'
assert_contains "$T_OUT" 'Approved by anna' 'the approver is recorded in the log'
assert_not_contains "$T_OUT" shared-canary 'nothing of the shared dev and stage variables is used'
for ref in refs/heads/main refs/heads/site-v1.0.0 refs/tags/v1.0.0 refs/tags/site-v1.0 refs/tags/site-v1.0.0-rc.1 refs/tags/site-v1.0.0.1 \
  'refs/tags/site-v1.0.0;id' refs/tags/xsite-v1.0.0 site-v1.0.0 ''; do
  refused 'production.yml only' "ref '$ref' is not a project release" GITHUB_REF="$ref" DEPLOY_CONFIRM_TAG="${ref#refs/tags/}"
done
refused 'production.yml only' 'pushing the tag is not an approval' GITHUB_EVENT_NAME=push
refused 'production.yml only' 'another workflow cannot deploy production' GITHUB_WORKFLOW=Release
refused 'production.yml only' 'a local call cannot deploy production' GITHUB_ACTIONS=
refused 'DEPLOY_APPROVERS_PROD must list' 'without a list of approvers nobody may approve' DEPLOY_APPROVERS_PROD=
refused 'DEPLOY_APPROVERS_PROD must list' 'a list with spaces is refused, not half read' DEPLOY_APPROVERS_PROD='anna, bob.b'
refused 'may not approve' 'a person outside the list is refused' GITHUB_ACTOR=carl
refused 'may not approve' 'a part of a listed name is not the name' GITHUB_ACTOR=ann
refused 'may not approve' 'a dot in the list is a dot, not any character' GITHUB_ACTOR=bobxb
refused 'is unknown' 'a name that joins two entries is refused' GITHUB_ACTOR=anna,bob.b
refused 'is unknown' 'a run without a person is refused' GITHUB_ACTOR=
for attempt in 2 10 0 '' 1x; do
  refused 'start a new run' "a repeated run is not approved (attempt '$attempt')" DEPLOY_RUN_ATTEMPT="$attempt"
done
refused 'the typed tag' 'the typed tag must be the tag of the run' DEPLOY_CONFIRM_TAG=site-v0.9.0
refused 'the typed tag' 'an empty confirmation is refused' DEPLOY_CONFIRM_TAG=
refused 'not enabled' 'production is off until the repository enables it' DEPLOY_ENABLED_PROD=
refused 'not enabled' 'only the literal true enables production' DEPLOY_ENABLED_PROD=1
for name in HOST PORT USER PATH URL KEEP; do
  refused "Missing key DEPLOY_${name}_PROD" "DEPLOY_${name}_PROD has no default and no fallback" "DEPLOY_${name}_PROD="
done
refused 'DEPLOY_STACK_PROD' 'the stack has no default' DEPLOY_STACK_PROD=
refused 'must be numeric ports' 'the ports have no default' DEPLOY_CADDY_PORT_PROD=
refused 'belongs to dev' 'the starter dev stack is never production' DEPLOY_STACK_PROD=basic-dev DEPLOY_PATH_PROD="$T_DIR/basic-dev" GITHUB_REPOSITORY=bassix/basic
refused 'must use HTTPS' 'the checked address must use HTTPS' DEPLOY_URL_PROD=http://127.0.0.1:30210
project_tag site-v2.0.0 "$previous"
refused 'does not resolve to' 'a tag on another commit is refused' GITHUB_REF=refs/tags/site-v2.0.0 DEPLOY_CONFIRM_TAG=site-v2.0.0
git -C "$repo" tag -d site-v2.0.0 >/dev/null
git -C "$repo" tag site-v2.0.0 "$sha"
refused 'tag site-v2.0.0 is not annotated' 'a tag without author, date and message is refused' GITHUB_REF=refs/tags/site-v2.0.0 DEPLOY_CONFIRM_TAG=site-v2.0.0
git -C "$repo" tag -d site-v2.0.0 >/dev/null
refused 'not found' 'a tag that does not exist is refused' GITHUB_REF=refs/tags/site-v9.0.0 DEPLOY_CONFIRM_TAG=site-v9.0.0
main_is "$previous"
refused 'is not on main' 'a tag on a commit outside main is refused'
git -C "$repo" update-ref -d refs/remotes/origin/main
refused 'cannot check whether' 'without main the provenance is unknown: refused'
main_is "$sha"
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'no refusal and no dry run contacts a host'
# A host without the forced command: the general-shell path does not exist for production, whatever the variable says.
for value in '' false; do
  : > "$DEPLOY_CALLS"
  run env "${approved[@]}" DEPLOY_REQUIRE_FORCED_COMMAND="$value" "$script" prod "$sha"
  assert_rc 2 "production refuses a host without the forced command (DEPLOY_REQUIRE_FORCED_COMMAND='$value')"
  assert_eq 1 "$(grep -c '^ssh ' "$DEPLOY_CALLS")" 'only the probe was sent'
  assert_not_contains "$DEPLOY_CALLS" 'docker ' 'nothing ran on the host'
done

# ---- the host side ----
# host <commit> <version> [environment]: the host script as bin/deploy-root.sh calls it, from the release it created (the origin rule for
# tag, main and the running release is in deploy-root.test.sh). ORIGIN_CHECK replaces the word that says so.
host() {
  if [ ! -d "$prod/releases/$1" ]; then
    mkdir "$prod/releases/$1"
    git -C "$repo" archive "$1" | tar -xf - -C "$prod/releases/$1"
    mkdir -p "$prod/releases/$1/backend/src/Core/Shared/Presentation/Console"
    touch "$prod/releases/$1/backend/src/Core/Shared/Presentation/Console/ClearObsoleteConfirmationsCommand.php"
  fi
  export STUB_NEW_TAG="sha-${1:0:12}"
  : > "$DEPLOY_CALLS"
  rm -f "$DEPLOY_CALLS.visitors"
  rm -f "$T_OUT" # the copy of a deployment that was killed can still write its last lines into the old one
  run bash "$prod/releases/$1/bin/deploy-host.sh" "$prod" "$1" "$DEPLOY_URL_PROD" 2 "$2" "${3:-prod}" "$DEPLOY_REPOSITORY_URL" acme-prod 30200 30210 example-org/acme \
    ${ORIGIN_CHECK-verified}
}
set_env() { sed -e "s#^$1=.*#$1=$2#" "$prod/.env" > "$T_DIR/prod.env"; cat "$T_DIR/prod.env" > "$prod/.env"; } # $1 key, $2 value
SWITCH='up -d --no-build --wait'
unchanged() { # $1 current release or none, $2 what happened: nothing that serves visitors was touched
  assert_not_contains "$DEPLOY_CALLS" "$SWITCH" "$2: no container was replaced"
  assert_not_contains "$DEPLOY_CALLS" ' down' "$2: no container was stopped"
  assert_eq "$1" "$(basename "$(readlink "$prod/current" 2>/dev/null || echo none)")" "$2: the current release is unchanged"
}
# in_order <description> <text…>: the first calls that hold these texts come in this order.
in_order() {
  local what=$1 last=0 now text; shift
  for text in "$@"; do
    now=$(grep -nF -- "$text" "$DEPLOY_CALLS" | head -n 1 | cut -d: -f1)
    [ "${now:-0}" -gt "$last" ] || { fail "$what" "'$text' at line ${now:-none}, expected after line $last"; return; }
    last=$now
  done
  pass "$what"
}

# Refused before Docker is asked anything.
ORIGIN_CHECK='' host "$sha" site-v1.0.0
assert_rc 1 'production is not deployed without the wrapper that verifies the commit'
assert_contains "$T_ERR" 'through bin/deploy-root.sh only' 'the refusal names the way'
ORIGIN_CHECK=trusted host "$sha" site-v1.0.0
assert_rc 1 'another word than verified is refused'
host "$sha" develop
assert_rc 1 'a version other than a project tag never reaches production'
host "$sha" 1.0.0
assert_rc 1 'a starter version is not a project release'
set_env DOCKER_MODE staging
host "$sha" site-v1.0.0
assert_rc 1 'production needs the prod Compose mode'
assert_contains "$T_OUT" 'Production requires prod Compose mode' 'the mode refusal is explained'
set_env DOCKER_MODE prod
set_env APP_PUBLIC_BASE_URL http://www.example.test
host "$sha" site-v1.0.0
assert_rc 1 'production needs an HTTPS public address'
assert_contains "$T_OUT" 'HTTPS APP_PUBLIC_BASE_URL' 'the address refusal names the key'
set_env APP_PUBLIC_BASE_URL https://www.example.test
set_env HSTS_POLICY sometimes
host "$sha" site-v1.0.0
assert_rc 1 'an unknown HSTS_POLICY stops the deployment'
set_env HSTS_POLICY ''
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'none of these refusals reaches Docker'
chmod 600 "$prod/releases/$sha/docker/php/content-model.sh"
host "$sha" site-v1.0.0
assert_rc 1 'a private source in the extracted release stops deployment'
assert_contains "$T_OUT" 'chmod o+rX docker/php/content-model.sh' 'the host log names the repair'
assert_not_contains "$DEPLOY_CALLS" 'build php nginx node' 'the refused release never builds'
unchanged none 'unreadable image source'
chmod 755 "$prod/releases/$sha/docker/php/content-model.sh"
STUB_CONTAINERS=0123456789ab host "$sha" site-v1.0.0
assert_rc 1 'a stack that was set up by hand is not treated as a first deployment'
assert_contains "$T_OUT" 'Adopt a stack that was set up by hand' 'the refusal points to the documented way'
unchanged none 'stack set up by hand'
STUB_CONTAINERS=0123456789ab STUB_CONTAINERS_OF=acme-dev STUB_MIGRATE_FAIL=1 host "$sha" site-v1.0.0
assert_not_contains "$T_OUT" 'set up by hand' 'control: the containers of another stack on the host do not count'
STUB_PS_FAIL=1 host "$sha" site-v1.0.0
assert_rc 1 'a host that cannot list its containers is refused, not taken for empty'
unchanged none 'unknown container state'

printf '#!/bin/bash\nls -A "%s" > "%s"\n' "$prod" "$T_DIR/on-disk" > "$T_DIR/stubs/sync"; chmod +x "$T_DIR/stubs/sync"; hash -r
STUB_KILL=1 host "$sha" site-v1.0.0
mv "$T_DIR/stubs/sync" "$T_DIR/sync-aside"; hash -r
assert_rc 137 'control: the first deployment is killed in the middle of the migration'
grep -qx .deploy-first "$T_DIR/on-disk" && pass 'and its mark was written to the disk before the first container' || fail 'a power failure would take the mark and leave the containers'
STUB_CONTAINERS=0123456789ab host "$sha" site-v1.0.0
assert_rc 1 'the remains of an interrupted first deployment are not deployed over'
assert_contains "$T_OUT" 'docker compose -p acme-prod down' 'the refusal names the command that removes them'
assert_not_contains "$T_OUT" 'set up by hand' 'and does not take them for a stack that somebody set up by hand'
unchanged none 'interrupted first deployment'
rm "$prod/.deploy-first"

# A first deployment that ended without containers leaves no mark. Otherwise the stack that somebody then sets up by hand would count as its
# remains, and the message would tell the operator to take a live site down.
for step in BUILD_FAIL WARMUP_FAIL STACK_BUSY UP_FAIL BACKUP_FAIL MIGRATE_FAIL SEED_FAIL HEALTH_FAIL; do
  rm -f "$prod/releases/$sha/.deploy-built"
  export "STUB_$step=1"; host "$sha" site-v1.0.0; export "STUB_$step=0"
  [ "$T_RC" -ne 0 ] && [ ! -e "$prod/.deploy-first" ] && pass "$step: the first deployment fails and leaves no mark" || fail "$step: the mark of the first deployment remains (rc $T_RC)"
  [ ! -e "$prod/.deploy-confirmations" ] && pass "$step: no switch remains to recover" || fail "$step: confirmation note remains"
  STUB_CONTAINERS=0123456789ab host "$sha" site-v1.0.0
  assert_contains "$T_OUT" 'Adopt a stack that was set up by hand' "$step: a stack set up by hand after that is recognised"
  assert_not_contains "$T_OUT" ' down ' "$step: and nobody is told to take it down"
done

# Once health passes, even a complete first teardown cannot stand in for failed confirmation cleanup.
STUB_CONFIRMATIONS_FAIL=1 host "$sha" site-v1.0.0
assert_rc 1 'failed confirmation cleanup fails the first deployment'
assert_eq "release $sha" "$(cat "$prod/.deploy-confirmations")" 'the failed cleanup still needs recovery'
host "$sha" site-v1.0.0
assert_rc 1 'the first deployment waits for recovery'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'no Docker call before recovery'
rm "$prod/.deploy-confirmations" # stand in for the documented operator recovery

# "The host is gone" (docs/operations.md) ends with a first deployment on a restored, full database. A backup that ends without an error and does not name its
# archive is none, whatever else it says: with MariaDB no answer lets the migration start.
for says in ' ' 'backup: done' 'backup: no SQLite database yet, nothing to back up'; do
  STUB_BACKUP_SAYS=$says host "$sha" site-v1.0.0
  assert_rc 1 "a first deployment, and the backup says '$says': it stops"
  assert_contains "$T_OUT" 'did not say which archive it wrote, so no migration starts' "'$says': with the reason"
  assert_contains "$DEPLOY_CALLS" 'bin/backup.sh --runtime' "'$says': control: the backup ran"
  assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' "'$says': no migration"
done

# A restore that died before it had erased again whoever came back with the database: nothing starts, whatever the backup of the release knows.
STUB_MAILS=.restore-deletions-run.Ab12Cd.jsonl host "$sha" site-v1.0.0
assert_rc 1 'after a restore that was not finished nothing is deployed'
assert_contains "$T_OUT" 'A restore of this stack was not finished' 'the log says why'
STUB_MAILS_FAIL=1 host "$sha" site-v1.0.0
assert_rc 1 'nor when nobody can look'; assert_contains "$T_OUT" 'Cannot look into the mail storage' 'and the log says so'
assert_not_contains "$DEPLOY_CALLS" 'bin/backup.sh --runtime' 'before the backup'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'and before any migration'

# A backup with a damaged list of erasures cannot be put back after a failed migration, neither with the damaged list nor with the repaired one.
STUB_BACKUP_DAMAGED='mail/deletions.jsonl mail/account-erasures.jsonl' host "$sha" site-v1.0.0
assert_rc 1 'a damaged list of erasures stops the deployment'
assert_contains "$T_OUT" 'The migration did not start: a list of erasures is damaged (mail/deletions.jsonl mail/account-erasures.jsonl)' 'the log names the lists'
assert_contains "$T_OUT" 'mail-lock.php var/mail --repair-list deletions.jsonl' 'the log names the command for the first damaged list'
assert_contains "$T_OUT" '"A damaged list of erasures"' 'and the repair'
assert_contains "$DEPLOY_CALLS" 'bin/backup.sh --runtime' 'control: the backup ran'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'and no migration'
assert_contains "$T_OUT" 'set BACKUP_LISTS_REQUIRED=0 in the .env for it' 'a list that nobody can repair locks nobody out: the log names the word'
cp "$prod/.env" "$T_DIR/env.kept"; printf 'BACKUP_LISTS_REQUIRED=0\n' >> "$prod/.env"
STUB_BACKUP_DAMAGED=mail/deletions.jsonl STUB_MIGRATE_FAIL=1 host "$sha" site-v1.0.0
assert_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'with it the migration starts'
assert_contains "$T_OUT" 'Warning: a list of erasures is damaged (mail/deletions.jsonl), and the migration starts all the same (BACKUP_LISTS_REQUIRED=0). If it fails, this backup cannot be put back' 'and the log says what that means'
cat "$T_DIR/env.kept" > "$prod/.env"

# The first deployment: a failure stops the new stack, keeps its volumes and leaves no mark.
STUB_MIGRATE_FAIL=1 host "$sha" site-v1.0.0
assert_rc 1 'a failed first migration fails the deployment'
assert_contains "$T_OUT" 'First deployment: no previous release; stopping failed stack' 'the new stack is stopped'
assert_not_contains "$DEPLOY_CALLS" "$SWITCH" 'the application never started'
assert_contains "$DEPLOY_CALLS" ' down --remove-orphans' 'the containers of the failed first deployment are removed'
grep -Eq ' down .*(-v|--volumes)' "$DEPLOY_CALLS" && fail 'a failed deployment removed volumes' || pass 'a failed deployment keeps its volumes'
[ ! -e "$prod/.deploy-environment" ] && pass 'a failed deployment does not mark the stack' || fail 'a failed deployment marked the stack'
[ ! -e "$prod/.deploy-first" ] && pass 'a failed first deployment that was cleaned up leaves no mark' || fail 'the mark of the first deployment remains'
DOCKER_MODE=staging STUB_OPERATOR_FAIL=1 host "$sha" site-v1.0.0
assert_rc 1 'a retry checks a retained operator even without a current release'
assert_contains "$T_OUT" 'contactRecipients' 'the retained field is named'
assert_not_contains "$DEPLOY_CALLS" 'bin/backup.sh --runtime' 'invalid retained routing stops before backup'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'invalid retained routing stops before migration'
STUB_OPERATOR_FAIL=after-seed host "$sha" site-v1.0.0
assert_rc 1 'a restored operator with reserved recipients stops the first deployment'
assert_contains "$DEPLOY_CALLS" 'app:seed' 'the operator is checked after seeding'
assert_contains "$T_OUT" 'contactRecipients' 'the failed field is visible'
assert_not_contains "$DEPLOY_CALLS" "$SWITCH" 'the site stays offline'
# A stack that starts from .env.dist holds the block and the site address of the dev stack.
printf 'EDGE_SUBNET=172.30.250.0/29\nEDGE_CADDY_ADDR=172.30.250.2\nEDGE_NGINX_ADDR=172.30.250.3\n' >> "$prod/.env"
env_before=$(shasum "$prod/.env")
host "$sha" site-v1.0.0
assert_rc 0 'the first deployment succeeds'
[ ! -e "$prod/.deploy-first" ] && pass 'the first deployment is over' || fail 'the mark of the first deployment remains'
assert_contains "$T_OUT" 'browsers will use HTTPS only for www.example.test and every subdomain of it, for one year' 'the log says what browsers will keep'
assert_not_contains "$DEPLOY_CALLS" 'app:mail:sink-account' 'production has no test mail catcher to verify'
in_order 'first deployment checks the environment and retained routing before backup' 'app:mail:check --no-interaction --no-ansi --first-install' 'bin/backup.sh --runtime'
assert_eq 2 "$(grep -cF 'app:mail:check' "$DEPLOY_CALLS")" 'first deployment checks again when the operator exists'
assert_not_contains "$DEPLOY_CALLS" '--environment-only' 'neither deployment check bypasses retained routing'
assert_eq 1 "$(grep -cF -- '--first-install' "$DEPLOY_CALLS")" 'only the preflight permits an uninitialized database'
in_order 'first deployment: module check, database, backup, migration, base data, switch, health' 'modules-check' \
  '--no-recreate --wait --wait-timeout 180 mariadb' 'bin/backup.sh --runtime' 'doctrine:migrations:migrate' 'app:seed' "$SWITCH" 'curl '
assert_eq "$sha" "$(basename "$(readlink "$prod/current")")" 'the release is current'
assert_not_contains "$DEPLOY_CALLS" 'ls-remote' 'the origin is not asked a second time: the wrapper did it under its lock'
assert_eq site-v1.0.0 "$(cat "$prod/releases/$sha/.deploy-version")" 'the project tag is recorded as the version'
assert_eq prod "$(cat "$prod/.deploy-environment")" 'the stack is marked as production'
assert_contains "$T_OUT" "version=site-v1.0.0, commit=${sha:0:12}" 'the log names version and commit'
assert_not_contains "$DEPLOY_CALLS.visitors" 500 'no visitor meets the release before its migration'
grep "$SWITCH" "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" ' hsts=subdomains ' 'production sends Strict-Transport-Security with subdomains (R-94-02)'
assert_contains "$T_DIR/up-calls" ' robots=0 ' 'production is open to search engines'
assert_contains "$T_DIR/up-calls" ' suffix=unset ' 'cookie suffix for this deployment'
assert_contains "$T_DIR/up-calls" 'edge=172.30.252.0/29/172.30.252.2/172.30.252.3 ' 'production has its own edge block when the host .env has none'
assert_not_contains "$T_OUT" 'does not redirect' 'the published HTTP port redirects to HTTPS, no notice'
grep '^curl ' "$DEPLOY_CALLS" > "$T_DIR/curl-calls"
assert_contains "$T_DIR/curl-calls" '--location --max-redirs 3 --proto-redir =https https://127.0.0.1:30210/' 'the start page of the default language is checked, not an English one'
assert_contains "$T_DIR/curl-calls" '--connect-to www.example.test::127.0.0.1:30210 https://www.example.test/' 'the public host is asked for at the Caddy of this stack'
assert_contains "$DEPLOY_CALLS.caddy" 'www.example.test:8443' 'the site address of the template counts as unset: Caddy answers the public host'
assert_not_contains "$T_DIR/curl-calls" '/en' 'a site without English passes the check'
assert_not_contains "$T_DIR/curl-calls" ' --insecure' 'the check never bypasses TLS'
for word in fixtures demo --force; do
  assert_not_contains "$DEPLOY_CALLS" "$word" "production never loads demo data ($word)"
done

# After the check the new release is live. An old one that cannot be removed is a warning and no failed deployment.
mkdir -p "$prod/releases/0000000000000000000000000000000000000001" "$prod/releases/0000000000000000000000000000000000000002"; touch -t 202001010000 "$prod/releases/0000000000000000000000000000000000000001" "$prod/releases/0000000000000000000000000000000000000002"
printf '#!/bin/bash\ncase "$*" in "-rf %s"*.gone) echo "rm: cannot remove" >&2; exit 1 ;; esac\nexec %s "$@"\n' "$prod/tmp/0000000000000000000000000000000000000001" "$(PATH=/usr/bin:/bin command -v rm)" > "$T_DIR/stubs/rm"; chmod +x "$T_DIR/stubs/rm"
again=$(commit_release 'test: a release that is live'); host "$again" site-v1.0.1
assert_rc 0 'an old release that cannot be removed does not turn the deployment red'
assert_contains "$T_OUT" "Warning: $again is live, but old releases" 'the log says so'
assert_not_contains "$T_OUT" 'stopped before the migration' 'and does not say that the former release still runs'
rm "$T_DIR/stubs/rm"; rm -rf "$prod/releases/0000000000000000000000000000000000000001" "$prod/releases/0000000000000000000000000000000000000002"; hash -r
export STUB_NEW_TAG="sha-${sha:0:12}"; host "$sha" site-v1.0.0; rm -rf "$prod/releases/$again"

# The next release. Every failure before the switch leaves the live containers alone; one after it rolls back.
second=$(commit_release 'test: second project release')
project_tag site-v1.1.0 "$second"
export STUB_MAIL_CHECK_FAIL=1
host "$second" site-v1.1.0
unset STUB_MAIL_CHECK_FAIL
assert_rc 1 'a rejected production address stops deployment'
assert_contains "$T_OUT" 'MAIL_FROM_ADDRESS' 'the operator sees the reason'
assert_not_contains "$DEPLOY_CALLS" 'bin/backup.sh' 'mail is checked before backup'
assert_not_contains "$DEPLOY_CALLS" 'migrations:migrate' 'no migration after a mail failure'
assert_not_contains "$DEPLOY_CALLS" '--environment-only' 'an existing production also checks the operator'
unchanged "$sha" 'failed mail check'
export STUB_BACKUP_FAIL=1
host "$second" site-v1.1.0
assert_rc 1 'a failed backup stops the deployment'
unchanged "$sha" 'failed backup'
assert_contains "$T_OUT" "The deployment stopped before the migration; the release $sha was not touched" 'a failed backup says what the visitors get'
assert_not_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'no migration without a backup'
export STUB_BACKUP_FAIL=0 STUB_MIGRATE_FAIL=1
host "$second" site-v1.1.0
assert_rc 1 'a failed migration stops the deployment'
unchanged "$sha" 'failed migration'
assert_contains "$T_OUT" "The release $sha still serves" 'the live release was checked with its own version'
export STUB_MIGRATE_FAIL=0 STUB_HEALTH_FAIL=1
host "$second" site-v1.1.0
assert_rc 1 'a release that does not answer fails the deployment'
assert_not_contains "$DEPLOY_CALLS" 'app:modules:clear-obsolete-confirmations' 'failed health preserves the old confirmations'
assert_contains "$T_OUT" "Rollback restored $sha" 'the previous release is restored'
grep -- '--force-recreate' "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" "tag=sha-${sha:0:12} APP_COMMIT=${sha:0:12} APP_VERSION=site-v1.0.0 " 'the rollback starts the previous images with the previous project tag'
assert_contains "$T_DIR/up-calls" ' hsts=subdomains ' 'the rollback keeps the transport policy'
assert_eq "$sha" "$(basename "$(readlink "$prod/current")")" 'the previous release is current again'
export STUB_HEALTH_FAIL=0
: > "$DEPLOY_CALLS.served"
STUB_PUBLIC_FAIL=1 host "$second" site-v1.1.0
assert_rc 1 'a release that does not answer for the public host fails the deployment'
assert_eq "sha-${sha:0:12}" "$(sort -u "$DEPLOY_CALLS.served")" 'a public certificate failure keeps the candidate hidden'
assert_contains "$T_OUT" 'CADDY_SITE_ADDRESS must be empty or name www.example.test:8443 beside 127.0.0.1:8443, and NG_ALLOWED_HOSTS must name www.example.test' 'the message names both settings'
assert_contains "$T_OUT" "Rollback restored $sha" 'and the previous release is restored'
for writer in 'retired-worker False' 'php True'; do
  STUB_EXTRA_WRITER="$writer" host "$second" site-v1.1.0
  assert_rc 1 "$writer prevents cleanup"
  assert_not_contains "$DEPLOY_CALLS" 'app:modules:clear-obsolete-confirmations' 'the old writer cannot race cleanup'
  assert_contains "$T_OUT" "Rollback restored $sha" 'a failed cleanup preflight restores the previous release'
done
STUB_CONFIRMATIONS_FAIL=committed host "$second" site-v1.1.0
assert_rc 1 'a failed confirmation cleanup stops deployment'
assert_eq cleared "$(cat "$DEPLOY_CALLS.confirmations")" 'the database committed before the error'
assert_eq "$second" "$(basename "$(readlink "$prod/current")")" 'the healthy replacement stays current'
assert_eq "sha-${second:0:12}" "$(cat "$DEPLOY_CALLS.live")" 'the old images did not restart'
assert_eq "release $second" "$(cat "$prod/.deploy-confirmations")" 'the uncertain outcome requires recovery'
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 1 'an uncertain commit blocks a return'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'no Docker call before recovery'
rm "$prod/.deploy-confirmations" # stand in for the documented operator recovery
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 0 'a deliberate return works after recovery'
# Simulate loss of power at the sync immediately after renaming current, before the console can run.
printf '#!/bin/bash\nif [ "$2" = "%s" ] && [ "$(readlink "$2/current")" = "%s/releases/%s" ]; then kill -9 "$PPID"; fi\n' \
  "$prod" "$prod" "$second" > "$T_DIR/stubs/sync"
chmod +x "$T_DIR/stubs/sync"; hash -r
host "$second" site-v1.1.0
mv "$T_DIR/stubs/sync" "$T_DIR/sync-aside"; hash -r
assert_rc 137 'power lost after switching current'
assert_not_contains "$DEPLOY_CALLS" 'app:modules:clear-obsolete-confirmations' 'the cleanup has not run yet'
assert_eq "release $second" "$(cat "$prod/.deploy-confirmations")" 'recovery names the image with the interrupted manifest'
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 1 'a later release cannot restore a fragment before recovery'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'pending cleanup blocks even the first Docker call'
assert_eq "$second" "$(basename "$(readlink "$prod/current")")" 'the interrupted release stays current'
# Stand in for the operator completing the documented cleanup.
rm "$prod/.deploy-confirmations"
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 0 'the return to the former release works after recovery'
host "$second" site-v1.1.0
assert_rc 0 'the next release deploys'
[ ! -e "$prod/.deploy-confirmations" ] && pass 'cleanup completed' || fail 'cleanup note remains'
in_order 'only a healthy replacement clears confirmations' 'app:seed' "$SWITCH" "$DEPLOY_URL_PROD/api/health" 'app:modules:clear-obsolete-confirmations'
assert_not_contains "$DEPLOY_CALLS.visitors" 500 'no visitor meets the next release before its migration'
assert_not_contains "$DEPLOY_CALLS" '--if-database-exists' 'an existing installation must have a database to back up'
assert_contains "$DEPLOY_CALLS" 'keep= days= protect=' 'the deployment does not shorten the 14 days of the production backups'

# The way back after a green deployment, by an administrator on the host.
rm "$prod/releases/$sha/.deploy-built"
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 0 'an administrator returns to the previous release, also to one without a build mark'
assert_eq "$sha" "$(basename "$(readlink "$prod/current")")" 'the previous release is current'
for text in 'doctrine:migrations:migrate' 'app:seed' ' build '; do
  assert_not_contains "$DEPLOY_CALLS" "$text" "going back runs no '$text'"
done
in_order 'going back makes a backup, switches and checks like a deployment' 'backup args=' 'touch /data/maintenance/on' "$SWITCH" "$DEPLOY_URL_PROD/api/health"
in_order 'going back clears obsolete confirmations after health' "$DEPLOY_URL_PROD/api/health" 'app:modules:clear-obsolete-confirmations'
assert_not_contains "$DEPLOY_CALLS" '--legacy-release' 'a release with fragment support keeps matching confirmations'
grep -F 'bin/backup.sh --runtime' "$DEPLOY_CALLS" | grep -qF "tag=sha-${second:0:12}" && pass 'the image of the running release makes the backup' || fail 'another image makes the backup'
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 1 'the running release is no way back'
export STUB_IMAGES_GONE=1
ORIGIN_CHECK=back host "$second" site-v1.1.0
unset STUB_IMAGES_GONE
assert_rc 1 'a release whose images are gone is no way back'
assert_contains "$T_OUT" 'its images are gone' 'and the reason is named'
unchanged "$sha" 'the way without images'
STUB_BACKUP_FAIL=1 ORIGIN_CHECK=back host "$second" site-v1.1.0
assert_rc 1 'without a backup there is no way'
assert_contains "$T_OUT" 'back --without-backup' 'but the log names the word for a night in which it has to be'
unchanged "$sha" 'the way without a backup'
export DEPLOY_BACK_WITHOUT_BACKUP=1
STUB_BACKUP_FAIL=1 ORIGIN_CHECK=back host "$second" site-v1.1.0
assert_rc 0 'with that word it goes on'
assert_not_contains "$DEPLOY_CALLS" 'backup args=' 'and no backup is tried'
unset DEPLOY_BACK_WITHOUT_BACKUP
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 0 'control: back to the first release'
ORIGIN_CHECK=back host "$second" site-v9.9.9
assert_rc 1 'a version that this release never had is refused'
host "$second" site-v1.1.0
assert_rc 0 'the newest release deploys again after the way back'
printf 'Version20270115120000\n' > "$prod/releases/$second/backend/migrations/needs-maintenance.txt"
mkdir -p "$prod/releases/$second/backend/migrations/mariadb/core"; echo '<?php' > "$prod/releases/$second/backend/migrations/mariadb/core/Version20270115120000.php"
ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 1 'no way back over a migration that removed something'
assert_contains "$T_OUT" 'because of Version20270115120000' 'the refusal names the migration'
unchanged "$second" 'refused way back'
rm "$prod/releases/$second/backend/migrations/needs-maintenance.txt" "$prod/releases/$second/backend/migrations/mariadb/core/Version20270115120000.php"
STUB_HEALTH_FAIL=1 ORIGIN_CHECK=back host "$sha" site-v1.0.0
assert_rc 1 'a previous release that does not answer either'
assert_contains "$T_OUT" "Rollback restored $second" 'brings the newer one back'
assert_eq "$env_before" "$(shasum "$prod/.env")" 'the host environment is never changed'
grep -qF "$canary" "$T_OUT" "$T_ERR" "$DEPLOY_CALLS" && fail 'a secret of the host environment leaked' || pass 'no secret of the host environment in output or arguments'

# The wall: no dev or stage deployment reaches a stack that production owns, whatever its variables say.
for pair in dev:develop stage:1.1.0; do
  host "$second" "${pair#*:}" "${pair%%:*}"
  assert_rc 1 "a ${pair%%:*} deployment into the production stack is refused"
  assert_contains "$T_OUT" "belongs to the environment prod, not to ${pair%%:*}" "${pair%%:*}: the wall is explained"
  assert_eq '' "$(cat "$DEPLOY_CALLS")" "${pair%%:*}: nothing was asked or started"
done
rm "$prod/.deploy-environment"
set_env HSTS_POLICY subdomains
ORIGIN_CHECK='' STUB_REMOTE_HEAD=$second host "$second" develop dev
grep "$SWITCH" "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" ' hsts=off ' 'a dev target binds no browser to HTTPS, also with an .env copied from production'
assert_contains "$T_DIR/up-calls" ' suffix=-dev ' 'cookie suffix for this deployment'
assert_contains "$T_OUT" 'Notice: HSTS_POLICY is ignored' 'and says that it ignores the value'
# Only the private curl process connects to Caddy over loopback while maintenance is on.
sed '/^docker .* --entrypoint curl /s/ --connect-to ::127\.0\.0\.2:8443 / /g' "$DEPLOY_CALLS" > "$T_DIR/dev-calls"
assert_not_contains "$T_DIR/dev-calls" '--connect-to' 'dev has no public host to ask for'
assert_contains "$DEPLOY_CALLS" '--connect-to ::127.0.0.2:8443' 'dev checks the release behind the maintenance page'
assert_not_contains "$DEPLOY_CALLS" 'https://www.example.test/' 'neither dev probe requests the production site'
set_env HSTS_POLICY ''
assert_contains "$DEPLOY_CALLS" 'https://127.0.0.1:30210/en' 'dev keeps its check of the English page'
host "$second" site-v1.1.0

# Host settings that belong to the operator.
set_env HSTS_POLICY host
set_env NGINX_HTTP_REDIRECT off
: > "$DEPLOY_CALLS.http-writes"
STUB_HTTP_POST=1 STUB_HEALTH_FAIL=1 host "$sha" site-v1.0.0
assert_rc 1 'a direct listener cannot accept writes during validation'
assert_contains "$T_OUT" 'does not redirect' 'the refusal explains the unsafe listener'
unchanged "$second" 'direct HTTP'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'the refusal precedes even the first Docker call'
assert_eq '' "$(cat "$DEPLOY_CALLS.http-writes")" 'no HTTP submission reached the candidate'
set_env NGINX_HTTP_REDIRECT auto
# Before v3.7 the previous image published the application directly on port 80.
listener="$prod/releases/$second/docker/nginx/entrypoint-http-redirect.sh"
mv "$listener" "$listener.saved"
STUB_HEALTH_FAIL=1 host "$sha" site-v1.0.0
mv "$listener.saved" "$listener"
assert_rc 1 'a switch with an unsafe automatic rollback target is refused'
assert_contains "$T_OUT" "$second does not redirect" 'the refusal identifies the rollback target'
unchanged "$second" 'unsafe rollback listener'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'the rollback listener is checked before any Docker call'
set_env CADDY_SITE_ADDRESS ''
set_env CADDY_BIND ''
host "$second" site-v1.1.0
assert_rc 0 'production deploys with the choices of the operator'
grep "$SWITCH" "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" ' hsts=host ' 'an explicit HSTS_POLICY wins'
assert_contains "$T_OUT" 'for www.example.test, for one year (HSTS_POLICY=host)' 'the log names the narrower policy'
assert_eq 'caddy bind=unset site=localhost:8443, 127.0.0.1:8443, www.example.test:8443' "$(cat "$DEPLOY_CALLS.caddy")" \
  'Caddy stays on the loopback default, answers the public host and names no address twice'
set_env HSTS_POLICY off
host "$second" site-v1.1.0
assert_rc 0 'production accepts HSTS_POLICY=off'
grep "$SWITCH" "$DEPLOY_CALLS" > "$T_DIR/up-calls"
assert_contains "$T_DIR/up-calls" ' hsts=off ' 'the production switch passes off to Caddy'
assert_contains "$T_OUT" 'browsers keep one they already have (HSTS_POLICY=off)' 'off leaves an existing browser policy alone'
set_env HSTS_POLICY clear
host "$second" site-v1.1.0
assert_contains "$T_OUT" 'browsers that visit www.example.test forget the policy' 'the way back is announced'
# SQLite has no server to start.
set_env DB sqlite
host "$second" site-v1.1.0
assert_rc 0 'production on SQLite deploys'
assert_not_contains "$DEPLOY_CALLS" '--no-recreate' 'SQLite: no database server is started'

# ---- the places in which root writes: a former owner of the directory could have left something there (R-95-92) ----
foreign="$T_DIR/foreign"; mkdir "$foreign"
for number in $(seq 10 40); do echo old > "$foreign/202601${number:0:1}${number:1:1}T000000Z-aaaaaaaaaaaa.log"; done
echo untouched > "$foreign/file"; chmod 640 "$foreign/file"
state_of() { (cd "$foreign" && find . | LC_ALL=C sort; ls -ldn . file | awk '{ print $1, $3, $4 }'; cat file); }
foreign_before=$(state_of)
aside() { mv "$prod/$1" "$(mktemp -d "$T_DIR/aside.XXXXXX")/" 2>/dev/null; }
wrong_place() { # $1 name in the stack, $2 what lies there
  host "$second" site-v1.1.0
  assert_rc 1 "$2 at $1: the deployment stops"
  grep -q "$1 is not what a deployment makes there" "$T_OUT" "$T_ERR" && pass "$2 at $1: the place is named" || fail "$2 at $1: the place is not named" "$(tail -n 3 "$T_ERR")"
  assert_eq '' "$(cat "$DEPLOY_CALLS")" "$2 at $1: nothing was started"
  assert_eq "$foreign_before" "$(state_of)" "$2 at $1: nothing outside the stack has changed"
  aside "$1"
}
for place in logs caddy .work-lock .deploy-maintenance .deploy-maintenance.next .deploy-environment .deploy-first .deploy-networks .deploy-confirmations .deploy-confirmations.next; do
  aside "$place"
  folder=0; case "$place" in logs|caddy) folder=1 ;; esac
  if [ "$folder" = 1 ]; then ln -s "$foreign" "$prod/$place"; else ln -s "$foreign/file" "$prod/$place"; fi
  wrong_place "$place" 'a link'
  ln -s "$foreign/new" "$prod/$place"; wrong_place "$place" 'a link to nothing'
  if [ "$place" = logs ]; then mkdir -m 755 "$prod/$place"; wrong_place "$place" 'a directory that others can read'
  elif [ "$folder" = 0 ]; then (umask 022; echo prod > "$prod/$place"); ln "$prod/$place" "$T_DIR/second-name"; wrong_place "$place" 'a file with a second name'; mv "$T_DIR/second-name" "$(mktemp -d "$T_DIR/aside.XXXXXX")/"; fi
  if [ "$folder" = 1 ]; then echo file > "$prod/$place"; else mkdir "$prod/$place"; fi; wrong_place "$place" 'another kind'
  (umask 0; if [ "$folder" = 1 ]; then mkdir "$prod/$place"; else echo prod > "$prod/$place"; fi); wrong_place "$place" 'something that others can write to'
done
host "$second" site-v1.1.0
assert_rc 0 'control: with places of its own the deployment succeeds'

# ---- a release from before v3.9.0 runs, and the script of a newer one handles it (deploy-admin.sh again and back) ----
# As in v3.8.1: its host script knows neither production nor the words, and the shell files beside it have fewer functions.
older=$(commit_release 'test: a release from before v3.9.0'); old="$prod/releases/$older"; mkdir -p "$old"; git -C "$repo" archive "$older" | tar -xf - -C "$old"
printf '#!/bin/bash\n# Deployment freshness guard v1.\necho "Environment must be dev or stage" >&2; exit 1\n' > "$old/bin/deploy-host.sh"
printf 'derive_robots_noindex() { echo 0; }\n' > "$old/bin/lib/compose-defaults.sh"
for file in worker-pause stack-work deploy-log fs-probe env-value; do mv "$old/bin/lib/$file.sh" "$T_DIR/"; done
# Up to v3.8.1 the parser of the .env was in _project.sh.
sed '/lib\/env-value.sh"$/d' "$old/bin/_project.sh" > "$T_DIR/c"; cat "$T_DIR/env-value.sh" "$T_DIR/c" > "$old/bin/_project.sh"
sed 's/\${CADDY_CONFIG_FILE:-\(.*\)}/\1/' "$old/docker-compose.caddy.yml" > "$T_DIR/c"; cat "$T_DIR/c" > "$old/docker-compose.caddy.yml"
echo ':8443 { reverse_proxy nginx:8080 }' > "$old/docker/caddy/Caddyfile"
echo site-v1.0.0 > "$old/.deploy-version"
newer_script() { # $1 word, $2 NAME=value or nothing
  export STUB_NEW_TAG="sha-${older:0:12}"; : > "$DEPLOY_CALLS"; rm -f "$DEPLOY_CALLS.visitors" "$T_OUT"
  run env ${2:+"$2"} bash "$prod/releases/$second/bin/deploy-host.sh" "$prod" "$older" "$DEPLOY_URL_PROD" 3 site-v1.0.0 prod "$DEPLOY_REPOSITORY_URL" acme-prod 30200 30210 example-org/acme "$1"
}
run bash "$old/bin/deploy-host.sh"; assert_rc 1 'control: its own script cannot do it'
cp "$old/bin/docker-list.sh" "$T_DIR/c"; printf '#!/bin/bash\necho "-p basic -f docker-compose.yaml"\n' > "$old/bin/docker-list.sh"
newer_script back
assert_rc 1 'its docker-list.sh names another stack: nothing starts'
cat "$T_OUT" "$T_ERR" "$prod"/logs/*.log 2>/dev/null | grep -q 'The Compose files of this release are not those of acme-prod' && pass 'and the run says why' || fail 'nobody hears why'
cat "$T_DIR/c" > "$old/bin/docker-list.sh"
: > "$DEPLOY_CALLS.served"
newer_script back STUB_INSIDE_FAIL=1
assert_rc 1 'the legacy target fails its private check'
assert_not_contains "$DEPLOY_CALLS.served" "sha-${older:0:12}" 'its direct proxy never serves the ill target'
assert_contains "$DEPLOY_CALLS" "-f $prod/releases/$second/docker-compose.caddy.yml" 'the newer script supplies the service with the configurable bind'
newer_script back
assert_rc 0 'the way back to it works with the script of the release that runs'
grep -F 'app:modules:clear-obsolete-confirmations --legacy-release' "$DEPLOY_CALLS" | grep -qF "tag=sha-${second:0:12}" && pass 'the newer image clears approvals for a release without fragment support' || fail 'legacy rollback left confirmations behind'
assert_eq "$older" "$(basename "$(readlink "$prod/current")")" 'and it runs'
printf 'release %s\nbackup /x/acme-prod-backup-20270115T031500Z-mariadb.tar.gz\nmigration Version20270115120000\nend\n' "$second" > "$prod/.deploy-maintenance"
newer_script verified DEPLOY_BACKUP_RESTORED=1
assert_rc 0 'after a backup was put back it starts again with the script of the release that had closed the site'
[ ! -e "$prod/.deploy-maintenance" ] && pass 'and the site is open' || fail 'the note stays'
assert_contains "$DEPLOY_CALLS" 'doctrine:migrations:migrate' 'as a whole deployment'
finish
