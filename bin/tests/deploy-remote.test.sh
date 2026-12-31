#!/bin/bash
# The runner side of the forced-command protocol (#2069, #2095): bin/deploy.sh against hosts that answer differently. The ssh stub plays
# the host: the real entry point and wrapper with the request in SSH_ORIGINAL_COMMAND (as sshd sets it), a host of the former protocol, a
# refusing host, a dead connection, a host that answers with something else, or an old host whose shell runs the word.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
repo="$work"
mkdir -p "$repo/bin/lib"
cp "$T_ROOT"/bin/deploy.sh "$repo/bin/"
cp "$T_ROOT"/bin/lib/{deploy-target,deploy-alphabets,deploy-remote}.sh "$repo/bin/lib/"
sha=$(commit_on develop 'client')
merge_to_main "$sha"
touch "$T_DIR/known_hosts"
stub_set ssh_mode verified
make_stub ssh <<SH
#!/bin/bash
for last in "\$@"; do :; done
printf 'ssh %s\n' "\$last" >> @@CALLS@@
case "\$(cat @@STATE@@/ssh_mode)" in
  verified) SSH_ORIGINAL_COMMAND=\$last exec bash "$inst/deploy-receive.sh" ;;
  archive)
    case "\$last" in
      hello) printf 'basic-deploy-receive protocol=1\nbound env=dev stack=acme-dev\n' ;;
      receive*) cat > @@STATE@@/received.tar; printf 'archive-of %s\n' "\$($STUB_REAL_GIT get-tar-commit-id < @@STATE@@/received.tar)" >> @@CALLS@@ ;;
    esac ;;
  refuse) echo 'deploy-receive: refused: synthetic' >&2; exit 2 ;;
  refuse-after-hello)
    [ "\$last" != hello ] || { printf 'basic-deploy-receive protocol=2\nbound env=dev stack=acme-dev\n'; exit 0; }
    echo 'deploy-receive: refused: synthetic' >&2; exit 2 ;;
  dead) echo 'ssh: connect to host failed' >&2; exit 255 ;;
  other) echo 'Hello, world!'; exit 0 ;;
  legacy) exec bash -c "\$last" ;;
esac
SH
export GITHUB_REPOSITORY=acme/site DEPLOY_ENABLED_DEV=true DEPLOY_STACK_DEV=acme-dev DEPLOY_NGINX_PORT_DEV=10300 DEPLOY_CADDY_PORT_DEV=10310
export DEPLOY_BASSLAB_HOST=deploy.invalid DEPLOY_BASSLAB_PORT=22 DEPLOY_BASSLAB_USER=test DEPLOY_BASSLAB_KEEP=3
export DEPLOY_BASSLAB_PATH_DEV="$base" DEPLOY_BASSLAB_URL_DEV=https://127.0.0.1:10310
unset GITHUB_ACTIONS
export DEPLOY_SSH_USE_AGENT=1 DEPLOY_SSH_KNOWN_HOSTS_FILE="$T_DIR/known_hosts"
export DEPLOY_REPOSITORY_URL=$REPOSITORY_URL
deploy() { stub_set ssh_mode "$1"; run bash "$repo/bin/deploy.sh" dev "$sha"; }
reset_calls() { : > "$calls"; }

# The present protocol: two requests, no file, and the host does the rest.
reset_calls
deploy verified
assert_rc 0 'a deployment through the entry point and the wrapper succeeds'
assert_eq "ssh hello
ssh deploy dev $sha
host-script $base $sha https://127.0.0.1:10310 3 develop dev $REPOSITORY_URL acme-dev 10300 10310 acme/site verified" "$(cat "$calls")" \
  'probe and deployment: two requests, the host script got the bound target'
assert_not_contains "$T_ERR" WARNING 'the present set-up needs no warning'
assert_file "$base/releases/$sha/bin/deploy-host.sh" 'the release came from the Git server, not from the job'
branch=$(commit_on feature/open 'not reviewed')
stub_set ssh_mode verified
run bash "$repo/bin/deploy.sh" dev "$branch"
assert_rc 2 'the refusal of the host ends the job'
assert_contains "$T_ERR" 'the commit is not the head of develop' 'the job shows the reason of the host'

# A host that answers the probe and refuses everything else: no fallback, nothing from an older way is ever sent.
reset_calls
deploy refuse-after-hello
assert_rc 2 'a hardened host that refuses the deployment ends it'
assert_eq "ssh hello
ssh deploy dev $sha" "$(cat "$calls")" 'only the probe and the request were sent; no archive, no general-shell command'

# A host that does not answer the probe as the entry point: never an older way.
for mode in refuse dead other; do
  reset_calls
  deploy "$mode"
  assert_rc 2 "host answering '$mode' to the probe: the deployment stops"
  assert_eq 'ssh hello' "$(cat "$calls")" "host answering '$mode': nothing but the probe was sent"
  assert_contains "$T_ERR" 'did not answer the forced-command probe' "host answering '$mode': the reason is printed"
done

# A host of the former protocol: served until v4.0.0, with a warning, also where the forced command is required.
for value in '' true; do
  reset_calls
  DEPLOY_REQUIRE_FORCED_COMMAND=$value deploy archive
  assert_rc 0 "a host of protocol 1 keeps working for one release (DEPLOY_REQUIRE_FORCED_COMMAND='$value')"
  assert_eq "ssh hello
ssh receive dev $sha
archive-of $sha
ssh deploy dev $sha" "$(cat "$calls")" 'protocol 1: probe, archive of the commit, deployment'
  assert_contains "$T_ERR" 'WARNING: the host accepts an archive from this job' 'the job output says what is wrong with this host'
  assert_contains "$T_ERR" 'the old way ends with v4.0.0' 'and until when it works'
done

# An old host: its shell runs the word hello and fails with 127. Only that answer selects the oldest path, with a warning.
reset_calls
deploy legacy
assert_rc 0 'an old host keeps working for one release'
assert_contains "$T_ERR" 'WARNING: the host has no forced-command entry point' 'the general-shell path is announced in the job output'
assert_contains "$calls" 'host-script' 'the old path ran the host script'
# The documented value (and its spellings) forbids the old path for good; a value that is neither true nor false stops before any contact.
for value in true TRUE yes 1 on; do
  reset_calls
  DEPLOY_REQUIRE_FORCED_COMMAND=$value deploy legacy
  assert_rc 2 "DEPLOY_REQUIRE_FORCED_COMMAND=$value: an old host is refused"
  assert_eq 'ssh hello' "$(cat "$calls")" "DEPLOY_REQUIRE_FORCED_COMMAND=$value: the old path is never sent"
done
for value in false 0 no; do
  reset_calls
  DEPLOY_REQUIRE_FORCED_COMMAND=$value deploy legacy
  assert_rc 0 "DEPLOY_REQUIRE_FORCED_COMMAND=$value: the one-release transition applies"
done
reset_calls
DEPLOY_REQUIRE_FORCED_COMMAND=maybe deploy legacy
assert_rc 2 'an unknown DEPLOY_REQUIRE_FORCED_COMMAND value fails loudly instead of counting as off'
assert_eq '' "$(cat "$calls")" 'an unknown value stops before any host is contacted'
reset_calls
GITHUB_ACTIONS=true deploy legacy
assert_contains "$T_ERR" '::warning::deploy:' 'in a workflow the warning is an annotation'

# Stage names its release tag; an older host gets the two words it knows.
work_git tag v1.0.0 "$sha"
for mode in refuse-after-hello archive; do
  stub_set ssh_mode "$mode"
  reset_calls
  run env GITHUB_ACTIONS=true GITHUB_WORKFLOW=Release GITHUB_REF=refs/tags/v1.0.0 DEPLOY_ENABLED_STAGE=true DEPLOY_STACK_STAGE=acme-stage DEPLOY_NGINX_PORT_STAGE=30200 \
    DEPLOY_CADDY_PORT_STAGE=30210 DEPLOY_BASSLAB_HOST=stage.invalid DEPLOY_BASSLAB_PORT=22 DEPLOY_BASSLAB_USER=deploy-acme DEPLOY_BASSLAB_KEEP=3 \
    DEPLOY_BASSLAB_PATH_STAGE="$T_DIR/services/acme-stage" DEPLOY_BASSLAB_URL_STAGE=https://stage.invalid:30210 bash "$repo/bin/deploy.sh" stage "$sha"
  sent=" v1.0.0"; [ "$mode" != archive ] || sent=''
  assert_eq "ssh deploy stage $sha$sent" "$(grep '^ssh deploy ' "$calls")" "stage, '$mode': the request that this kind of host knows"
done
work_git tag -d v1.0.0 >/dev/null

# Production (#2142) knows only the present protocol, also where the variable allows an older way for dev and stage.
work_git tag -a -m site-v1.0.0 site-v1.0.0 "$sha"
work_git update-ref refs/remotes/origin/main "$sha"
deploy_prod() { # $1 answer of the host, $2 DEPLOY_REQUIRE_FORCED_COMMAND
  stub_set ssh_mode "$1"
  reset_calls
  run env GITHUB_ACTIONS=true GITHUB_WORKFLOW=Production GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/tags/site-v1.0.0 GITHUB_ACTOR=anna \
    DEPLOY_APPROVERS_PROD=anna DEPLOY_CONFIRM_TAG=site-v1.0.0 DEPLOY_RUN_ATTEMPT=1 DEPLOY_ENABLED_PROD=true DEPLOY_STACK_PROD=acme-prod DEPLOY_NGINX_PORT_PROD=30300 \
    DEPLOY_CADDY_PORT_PROD=30310 DEPLOY_HOST_PROD=production.invalid DEPLOY_PORT_PROD=22 DEPLOY_USER_PROD=deploy-acme DEPLOY_KEEP_PROD=3 \
    DEPLOY_PATH_PROD="$T_DIR/services/acme-prod" DEPLOY_URL_PROD=https://127.0.0.1:30310 DEPLOY_REQUIRE_FORCED_COMMAND="$2" bash "$repo/bin/deploy.sh" prod "$sha"
}
for mode in legacy archive; do
  deploy_prod "$mode" false
  assert_rc 2 "production refuses a host of the kind '$mode'"
  assert_eq 'ssh hello' "$(cat "$calls")" "production, '$mode': only the probe was sent"
done
deploy_prod refuse-after-hello ''
assert_eq "ssh hello
ssh deploy prod $sha site-v1.0.0" "$(cat "$calls")" 'production: the request names prod, the commit and the approved tag, nothing else'
finish
