#!/bin/bash
# Every call on the way of a request fails once (#2284, #2095): the jobs of cd.yml, release.yml and production.yml, and bin/deploy.sh on the runner.
# The host is in deploy-root-fail. A failure never ends as a deployment that did not happen, and never as "skipped". The frame is in
# fixtures/fail-once.sh; nothing is contacted.
set -u
. "$(dirname "$0")/lib.sh"
plain=$PATH
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
. "$T_ROOT/bin/tests/fixtures/fail-once.sh"
: "${DEPLOY_CALLS:?}" "${T_DIR:?}"
export FAIL_LEAST=8
# The host answers like bin/deploy-root.sh, or like the older bin/deploy-receive.sh that takes an archive.
export HOST_PROTOCOL=2
cat > "$T_DIR/stubs/ssh" <<'SH'
#!/bin/bash
for request in "$@"; do :; done
echo "$request" >> "$DEPLOY_CALLS"
case "$request" in hello) echo "basic-deploy-receive protocol=$HOST_PROTOCOL" ;; 'receive '*) cat > /dev/null ;; esac
SH
fail_tools "$T_DIR/stubs" "$plain"
nothing() { :; }

# ---- the runner: bin/deploy.sh ----
git -C "$repo" tag v1.0.0 "$sha"; git -C "$repo" -c user.name=Test -c user.email=test@example.invalid tag -a -m site-v1.0.0 site-v1.0.0 "$sha"; git -C "$repo" update-ref refs/remotes/origin/main "$sha"
export GITHUB_REPOSITORY=example-org/acme GITHUB_ACTIONS=true
for name in STAGE PROD; do export "DEPLOY_ENABLED_$name=true" "DEPLOY_NGINX_PORT_$name=30200" "DEPLOY_CADDY_PORT_$name=30210"; done
export DEPLOY_STACK_STAGE=acme-stage DEPLOY_BASSLAB_PATH_STAGE="$T_DIR/acme-stage" DEPLOY_BASSLAB_URL_STAGE=https://127.0.0.1:30210
export DEPLOY_STACK_PROD=acme-prod DEPLOY_HOST_PROD=production.invalid DEPLOY_PORT_PROD=22 DEPLOY_USER_PROD=deploy-acme DEPLOY_KEEP_PROD=2
export DEPLOY_PATH_PROD="$T_DIR/acme-prod" DEPLOY_URL_PROD=https://127.0.0.1:30210 DEPLOY_APPROVERS_PROD=anna
runner() { : > "$DEPLOY_CALLS"; run env "$@" "$script" "$target" "$sha"; }
asked() { # a success has asked the host for exactly this release, and no check has failed before it
  [ "$FAIL_CONTROL" = 1 ] || [ "$T_RC" != 0 ] || printf 'a check that failed is passed over; '
  [ "$T_RC" != 0 ] || [ "$(grep -v '^git ' "$DEPLOY_CALLS" | tail -n 1)" = "deploy $target $sha${approved:+ $approved}" ] || printf 'it says success and asked for: %s' "$(tail -n 1 "$DEPLOY_CALLS")"
}
# Only a message names the environment in capitals.
words='^tr \[:lower:\]'
target=stage approved=v1.0.0
stage() { runner GITHUB_WORKFLOW=Release GITHUB_REF=refs/tags/v1.0.0; }
fail_table 'bin/deploy.sh stage' nothing stage asked "$words"
HOST_PROTOCOL=1 approved=''
fail_table 'bin/deploy.sh stage, an older host' nothing stage asked "$words"
HOST_PROTOCOL=2
target=prod approved=site-v1.0.0
production() { runner GITHUB_WORKFLOW=Production GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/tags/site-v1.0.0 GITHUB_ACTOR=anna DEPLOY_CONFIRM_TAG=site-v1.0.0 DEPLOY_RUN_ATTEMPT=1; }
fail_table 'bin/deploy.sh prod' nothing production asked "$words"

# ---- the three jobs that hold a deployment key: their steps as a runner starts them, one after the other, the last one always ----
printf '#!/bin/bash\n' > "$T_DIR/stubs/sleep"; printf '#!/bin/bash\n' > "$T_DIR/stubs/apk.real"; chmod +x "$T_DIR/stubs/sleep" "$T_DIR/stubs/apk.real"
sed "s/^tool=ssh;/tool=apk;/; s/ssh.real/apk.real/" "$T_DIR/stubs/ssh" > "$T_DIR/stubs/apk"; chmod +x "$T_DIR/stubs/apk"
id=0123456789012345678901234567890123456789
printf '#!/bin/bash\ncase "$*" in "rev-parse "*) echo %s ;; esac\n' "$id" > "$T_DIR/stubs/git.real"
job="$T_DIR/job"; mkdir -p "$job/home"
cat > "$job/runner" <<'SH'
#!/bin/bash
result=0 number=1
while :; do
  step=''; for file in "$JOB/steps/$number."* "$JOB/steps/$number-always."*; do [ ! -f "$file" ] || step=$file; done
  [ -n "$step" ] || exit "$result"
  number=$((number + 1))
  case "$step" in *-always.*) ;; *) [ "$result" = 0 ] || continue ;; esac
  while IFS= read -r line; do export "$line"; done < "$GITHUB_ENV"
  case "$step" in *.sh) sh -e "$step" ;; *) bash --noprofile --norc -e -o pipefail "$step" ;; esac || result=1
done
SH
fresh() {
  rm -rf "${job:?}/work" "${job:?}/temp"; mkdir -p "$job/work/bin/lib" "$job/temp"; : > "$DEPLOY_CALLS"; : > "$job/env"
  printf '#!/bin/bash\n[ -n "$2" ] || exit 2 # like the real one\necho "deploy.sh $*, key $([ -s "$RUNNER_TEMP/%s/key" ] && echo there || echo missing)" >> "$DEPLOY_CALLS"\n' "$folder" > "$job/work/bin/deploy.sh"
  printf '#!/bin/bash\necho "publish $*" >> "$DEPLOY_CALLS"\n' > "$job/work/bin/release-publish.sh"
  : > "$job/work/bin/lib/common.sh"; echo 'require_published_releases() { :; }' > "$job/work/bin/lib/release-guard.sh"
  chmod +x "$job/work/bin/"*.sh
}
workflow() {
  run env JOB="$job" HOME="$job/home" RUNNER_TEMP="$job/temp" GITHUB_ENV="$job/env" GITHUB_SERVER_URL=https://git.example.invalid GITHUB_SHA="$id" GITHUB_REF_NAME=v1.0.0 GITEA_TOKEN=synthetic-token GITHUB_TOKEN=synthetic-token \
    DEPLOY_SSH_PRIVATE_KEY_PROD=synthetic-key DEPLOY_KNOWN_HOSTS_PROD=synthetic-host DEPLOY_SSH_PRIVATE_KEY=synthetic-key DEPLOY_KNOWN_HOSTS=synthetic-host bash -c 'cd "$JOB/work" && exec bash "$JOB/runner"'
}
deployed_once() {
  [ "$T_RC" != 0 ] || [ "$(cat "$DEPLOY_CALLS")" = "$complete" ] || printf 'the job is green after: %s; ' "$(cat "$DEPLOY_CALLS")"
  [ "$T_RC" != 0 ] || [ ! -e "$job/temp/$folder" ] || printf 'the job is green and the key is still there'
}
job_table() { # $1 workflow, $2 job, $3 its steps, $4 folder of its key; $complete: what a green job has done
  folder=$4
  rm -rf "${job:?}/steps"; mkdir "$job/steps"
  awk -v dir="$job/steps" -v job="  $2:" '
    /^  [a-z]/ { on = $0 == job } !on { next }
    /^      - name:/ { n++; always = ""; kind = "bash" } /^        if: always/ { always = "-always" } /^        shell: sh/ { kind = "sh" }
    /^        run: \|$/ { file = sprintf("%s/%d%s.%s", dir, n, always, kind); body = 1; next }
    body && /^          / { print substr($0, 11) > file; next } { body = 0 }' "$T_ROOT/.gitea/workflows/$1.yml"
  assert_eq "$3" "$(count_files "$job/steps" '*')" "$1.yml: the $3 steps of the job"
  assert_eq "rm -rf \"\${RUNNER_TEMP:-/tmp}/$folder\"" "$(tail -n 1 "$job/steps/$3-always.sh")" "$1.yml: the last command of the job removes the key"
  # Only the length of a pause.
  fail_table "the job \"$2\" of $1.yml" fresh workflow deployed_once '^(od|tr) '
}
complete="deploy.sh prod $id --dry-run, key missing"$'\n'"deploy.sh prod $id, key there"
job_table production production 6 basic-production
complete="deploy.sh dev $id, key there"
job_table cd deploy-dev 4 basic-cd-ssh
complete="deploy.sh stage $id, key there"$'\n'"publish v1.0.0 $id"
job_table release release 7 basic-release
finish
