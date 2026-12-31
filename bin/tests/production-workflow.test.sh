#!/bin/bash
# Static test of .gitea/workflows/production.yml (#2142) with grep and awk: a pushed project tag only announces, a person starts the
# deployment, everything is checked before a secret is written, production has secrets and variables of its own. What the checks refuse is tested
# with bin/deploy.sh in deploy-prod.test.sh; that no workflow combines a deployment secret with another runner label, in release-workflow.test.sh.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

WF="$T_ROOT/.gitea/workflows/production.yml"
assert_file "$WF" "production.yml exists"
code() { grep -vE '^[[:space:]]*#' "$WF"; } # the workflow without comment lines
job() { # <job>: its lines
	awk -v j="  $1:" '/^jobs:/ { jobs = 1; next } jobs && /^  [A-Za-z0-9_-]+:/ { on = ($0 == j) } jobs && on { print }' "$WF"
}
step() { # <name-prefix>: the lines of the step
	awk -v p="      - name: $1" 'index($0, p) == 1 { on = 1; print; next } /^      - name:/ { on = 0 } on { print }' "$WF"
}
has() { if grep -qF -- "$1" "$WF"; then pass "$2"; else fail "$2" "'$1' missing in production.yml"; fi; }

echo "# Triggers: a project tag announces, a person starts"
assert_eq "name: Production" "$(grep -m1 '^name:' "$WF")" "the workflow name bin/deploy.sh asks for"
# The whole block, not a list of known trigger names: a trigger that nobody thought of must turn this red.
assert_eq "push:,tags: ['site-v*'],workflow_dispatch:,inputs:,tag:,required: true" \
	"$(code | awk '/^on:/ { on = 1; next } on && /^[a-z]/ { exit } on && /[^ ]/ && !/^ *description:/ { sub(/^ */, ""); print }' | paste -sd, -)" \
	"exactly two triggers: a project tag and a manual start with the typed tag"
assert_eq "1" "$(code | grep -c '^on:')" "one block of triggers"
assert_eq "production-disabled,production-waiting,production" "$(awk '/^jobs:/ { on = 1; next } on && /^  [A-Za-z0-9_-]+:/ { gsub(/[ :]/, ""); print }' "$WF" | paste -sd, -)" "the jobs"
assert_contains <(job production-disabled) "if: \${{ vars.DEPLOY_ENABLED_PROD != 'true' }}" "without the switch both events end in the notice"
assert_contains <(job production-waiting) "if: \${{ vars.DEPLOY_ENABLED_PROD == 'true' && github.event_name == 'push' }}" "a pushed tag only waits for approval"
assert_contains <(job production) "if: \${{ vars.DEPLOY_ENABLED_PROD == 'true' && github.event_name == 'workflow_dispatch' }}" "only a manual start deploys"
assert_eq "4" "$(code | grep -cE '^[[:space:]]*if:')" "no other condition than the three jobs and the cleanup"
for name in production-disabled production-waiting; do
	assert_eq "0" "$(job "$name" | grep -cE 'secrets\.|bin/|ssh|git |curl')" "$name touches no secret, script, host or repository"
	assert_contains <(job "$name") "runs-on: \${{ vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$name needs no runner with deploy access"
	assert_contains <(job "$name") "docs/cd.md" "$name says where to read on"
done
has "  group: production" "one production run at a time"
has "  cancel-in-progress: false" "a running deployment is never cancelled"
case site-v1.0.0 in v*) fail "the release workflow of the starter ignores project tags" ;; *) pass "the release workflow of the starter ignores project tags (v*)" ;; esac
assert_contains "$T_ROOT/.gitea/workflows/release.yml" "tags: ['v*']" "release.yml still listens to v* only"

echo "# Secrets and variables: production has its own"
assert_eq "secrets.DEPLOY_KNOWN_HOSTS_PROD,secrets.DEPLOY_SSH_PRIVATE_KEY_PROD" "$(code | grep -oE 'secrets\.[A-Z_]+' | sort -u | paste -sd, -)" "exactly the two production secrets"
assert_eq "2" "$(step 'SSH files' | grep -c 'secrets\.')" "the secrets appear only in the step \"SSH files\""
assert_eq "2" "$(code | grep -c 'secrets\.')" "and nowhere else"
expected='DEPLOY_APPROVERS_PROD DEPLOY_CADDY_PORT_PROD DEPLOY_ENABLED_PROD DEPLOY_HOST_PROD DEPLOY_KEEP_PROD DEPLOY_NGINX_PORT_PROD DEPLOY_PATH_PROD DEPLOY_PORT_PROD DEPLOY_REPOSITORY_URL DEPLOY_STACK_PROD DEPLOY_URL_PROD DEPLOY_USER_PROD'
# The complete list, not one forbidden name: a host shared with dev and stage may have any name (#1997). Only `vars.NAME` and `secrets.NAME`
# can be on it, so vars['NAME'], toJSON(secrets) and `secrets: inherit` are red too. Names are compared without regard to case, as Gitea does.
allowed=$(for name in $expected CI_RUNS_ON DEPLOY_RUNS_ON; do echo "vars.$name"; done; printf 'secrets.%s\n' DEPLOY_KNOWN_HOSTS_PROD DEPLOY_SSH_PRIVATE_KEY_PROD)
unlisted() { # <workflow>: what it reads from the repository settings without being on the list
	grep -vE '^[[:space:]]*#' "$1" | grep -oiE '(^|[^A-Za-z0-9_./-])(vars|secrets)([^A-Za-z0-9_/-][A-Za-z0-9_]*|$)' | sed -E 's/^[^A-Za-z]//' |
		tr '[:lower:]' '[:upper:]' | LC_ALL=C sort -u | grep -vxF "$(printf '%s\n' "$allowed" | tr '[:lower:]' '[:upper:]')"
}
assert_eq "" "$(unlisted "$WF")" "production reads only the variables and secrets of its list"
planted() { # <description> <text in production.yml> <replacement> <what must be reported>
	OLD=$2 NEW=$3 perl -0pe 's/\Q$ENV{OLD}\E/$ENV{NEW}/' "$WF" >"$T_DIR/planted.yml"
	assert_eq "$4" "$(unlisted "$T_DIR/planted.yml")" "$1 is red"
}
host='DEPLOY_HOST_PROD: ${{ vars.DEPLOY_HOST_PROD }}'
planted 'the host of the stage environment' "$host" 'DEPLOY_HOST_PROD: ${{ vars.DEPLOY_HOST_STAGE }}' VARS.DEPLOY_HOST_STAGE
planted 'a shared host under another prefix' "$host" 'DEPLOY_HOST_PROD: ${{ vars.SHARED_HOST }}' VARS.SHARED_HOST
planted 'a shared host as a fallback' "$host" 'DEPLOY_HOST_PROD: ${{ vars.DEPLOY_HOST_PROD || vars.STAGE_SERVER }}' VARS.STAGE_SERVER
planted 'a variable in brackets' "$host" "DEPLOY_HOST_PROD: \${{ vars['SHARED_HOST'] }}" 'VARS['
planted 'the key of another host' '${{ secrets.DEPLOY_SSH_PRIVATE_KEY_PROD }}' '${{ secrets.SHARED_KEY }}' SECRETS.SHARED_KEY
planted 'every secret at once' '${{ secrets.DEPLOY_SSH_PRIVATE_KEY_PROD }}' '${{ toJSON(secrets) }}' 'SECRETS)'
# Every line of the environment completely: a fallback such as "|| github.actor" for the approvers would let everybody approve.
{
	echo "DEPLOY_REPOSITORY_URL: \${{ vars.DEPLOY_REPOSITORY_URL || format('{0}/{1}.git', github.server_url, github.repository) }}"
	echo 'GITEA_TOKEN: ${{ github.token }}'
	echo 'DEPLOY_CONFIRM_TAG: ${{ inputs.tag }}'
	echo 'DEPLOY_RUN_ATTEMPT: ${{ github.run_attempt }}'
	for name in $expected; do [ "$name" = DEPLOY_REPOSITORY_URL ] || printf '%s: ${{ vars.%s }}\n' "$name" "$name"; done
} | LC_ALL=C sort > "$T_DIR/environment.expected"
job production | awk '/^    env:/ { on = 1; next } on && /^    [a-z]/ { exit } on && !/^ *#/ { sub(/^ */, ""); print }' | LC_ALL=C sort > "$T_DIR/environment"
run diff "$T_DIR/environment.expected" "$T_DIR/environment"
assert_rc 0 "every variable reaches the script under its own name, unchanged and without a fallback"
assert_eq "1" "$(code | grep -cE '^ {0,4}env:')" "no second environment for the workflow or another job"
assert_eq "0" "$(code | grep -c 'github\.actor')" "the workflow names no person: the script reads who started the run"
for name in $expected; do
	[ "$name" = DEPLOY_REPOSITORY_URL ] || assert_contains "$T_ROOT/docs/cd.md" "\`$name\`" "docs/cd.md documents $name"
done
assert_eq "2" "$(step 'SSH files' | grep -cE 'chmod 600|umask 077')" "SSH files: umask 077 and chmod 600"
assert_eq "0" "$(grep -cE 'set -[a-z]*x' "$WF")" "no set -x anywhere"

echo "# Steps and their order"
assert_eq "Tools,Checkout (run token through a credential helper, main and tags),Check tag, provenance, approval and configuration,SSH files,Deploy to production,Remove SSH files and credential helper" \
	"$(job production | grep -E '^      - name:' | sed 's/^      - name: //' | paste -sd, -)" "the steps in order: everything is checked before a secret exists in the job"
assert_contains <(step 'Check tag') 'bin/deploy.sh prod "$(git rev-parse HEAD)" --dry-run' "the check is the dry run of the deployment itself"
assert_eq "0" "$(step 'Deploy to production' | grep -c -- '--dry-run')" "the deployment is no dry run"
assert_contains <(step 'Deploy to production') 'bin/deploy.sh prod "$(git rev-parse HEAD)"' "the deployment is for the checked-out commit"
assert_contains <(step 'Remove SSH files') "if: always()" "the cleanup always runs"
assert_contains <(step 'Remove SSH files') 'rm -rf "${RUNNER_TEMP:-/tmp}/basic-production"' "the cleanup removes the key"
assert_eq "bin/deploy.sh" "$(code | grep -o 'bin/[a-z-]*\.sh' | sort -u | paste -sd, -)" "no other script of bin/ is called"
assert_eq "0" "$(code | grep -c 'continue-on-error')" "no step is allowed to fail"
assert_eq "0" "$(code | grep -cE '^[[:space:]]*-?[[:space:]]*uses:')" "no uses: actions"
assert_eq "0" "$(code | grep -ciE 'fixtures|demo|git push|release-publish')" "no demo data, no push, no published release"

echo "# Syntax of the run blocks"
awk -v dir="$T_DIR" '
	/^ *run: \|$/ { match($0, /^ */); base = RLENGTH; n++; file = sprintf("%s/block-%02d.sh", dir, n); on = 1; next }
	on { match($0, /^ */); if ($0 !~ /[^ ]/ || RLENGTH > base) { sub(/^ */, ""); print > file; next } on = 0 }' "$WF"
assert_eq "8" "$(count_files "$T_DIR" 'block-*.sh')" "every run block was extracted"
for f in "$T_DIR"/block-*.sh; do
	run bash -n "$f"
	assert_rc 0 "bash -n $(basename "$f")"
done
assert_eq "0" "$(cat "$T_DIR"/block-*.sh | grep -c '\${{')" "no expression inside a run block: the typed tag is never part of a command"
finish
