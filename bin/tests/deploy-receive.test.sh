#!/bin/bash
# The forced command of a deployment key (#2069, #2095): bin/deploy-receive.sh as the deployment account runs it. Two accepted requests, refused input
# that is never executed, one fixed call of the wrapper, and nothing of the account's environment. What the wrapper does is in deploy-root.test.sh.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
rm -f "$calls.sudo"

# ---- the two requests ----
call hello
assert_rc 0 'hello is answered'
assert_eq "basic-deploy-receive protocol=2
bound env=dev stack=acme-dev
files-sha256 $(installed_files_sum)" "$(cat "$T_OUT")" 'hello shows the protocol, the target of the account and the checksum of the installed files'
assert_eq "sudo -n -- $inst/deploy-root.sh" "$(cat "$calls.sudo")" 'the wrapper is called without any argument, never asking for a password'
call "deploy dev $sha"
assert_rc 0 'a deployment takes the whole way through both scripts'
assert_contains "$calls" "host-script $base $sha " 'the host script ran for the requested commit'
assert_eq "sudo -n -- $inst/deploy-root.sh" "$(tail -n 1 "$calls.sudo")" 'the request is not part of the command line'
rm -f "$state/acme-dev/deployed" # a release that already runs is left alone
with_stub deploy_rc 7 call "deploy dev $sha"
assert_rc 1 'a deployment that fails reaches the job as 1, whatever its own code was'

# ---- refused input is never executed: every line would create the canary file if anything ran it ----
rm -f "$calls.sudo"
upper_sha=$(printf '%s' "$sha" | tr a-f A-F)
refused=(
  "hello;touch $canary" "hello && touch $canary" "hello | touch $canary" "hello \`touch $canary\`" "hello \$(touch $canary)"
  "hello'touch $canary'" "hello\"touch $canary\"" $'hello\ntouch '"$canary" $'hello\ttouch '"$canary" "touch $canary" "bash -c 'touch $canary'"
  "sh" "id" "bash" "cat /etc/passwd" "hello extra" "receive" "receive dev" "receive dev $sha" "receive prod $sha" "receive $sha" "deploy" "deploy dev"
  "deploy dev $sha develop" "deploy dev ${sha:0:39}" "deploy dev ${sha:0:7}" "deploy dev ${sha}0" "deploy dev $upper_sha"
  "deploy dev $sha;touch $canary" $'deploy dev '"$sha"$'\ntouch '"$canary" "deploy dev -$sha" "deploy dev /$sha" "deploy dev ../x" "deploy dev .." "deploy -dev $sha"
  "deploy stage $sha" "deploy prod $sha" "deploy prod $sha v1.0.0" "deploy stage $sha site-v1.0.0" "deploy prod $sha site-v1.0" "deploy prod $sha site-v1.0.0-rc.1"
  "deploy prod $sha site-v1.0.0 x" "deploy prod $sha site-v1.0.0;touch $canary" "deploy prod site-v1.0.0 $sha" "deploy prod $sha  site-v1.0.0" "deploy stage $sha v1.0.0 "
  "deploy acme-dev $sha" "deploy DEV $sha" "deploy develop $sha" "deploy dev/../stage $sha" "deploy  dev $sha" "deploy dev  $sha"
  "deploy dev $sha 1.2.3" "deploy $sha dev" "deploy $sha develop" "HELLO" " hello" "hello " "hello  " " deploy dev $sha" "deploy dev $sha "
  "-hello" "--help" "-o ProxyCommand=touch$canary" "hello > $canary" "hello < /etc/passwd" "hello \$HOME" "hello *" "" "$(printf 'a%.0s' $(seq 1 130))"
)
for request in "${refused[@]}"; do
  call "$request"
  shown=$(printf '%s' "${request:0:40}" | tr -c '[:print:]' '?')
  assert_rc 2 "refused with exit 2: ${shown//$T_DIR/T}"
  [ -s "$T_OUT" ] && fail "a refusal prints nothing on stdout: ${shown//$T_DIR/T}"
done
assert_eq missing "$([ -e "$canary" ] && echo present || echo missing)" 'no refused input was executed (canary file never created)'
assert_eq missing "$([ -e "$calls.sudo" ] && echo present || echo missing)" 'no refused input reached the wrapper'
run env -u SSH_ORIGINAL_COMMAND bash "$inst/deploy-receive.sh" </dev/null
assert_rc 2 'an interactive login is refused'
run env SSH_ORIGINAL_COMMAND=hello bash "$inst/deploy-receive.sh" "$etc/$account/dev.conf" </dev/null
assert_rc 2 'an argument in the key line of the former set-up is refused, not ignored'
assert_contains "$T_ERR" 'takes no argument' 'the refusal says why'

# ---- nothing of the account's environment reaches the programs, whatever sshd or a start-up file left there ----
: > "$calls"
run env SSH_ORIGINAL_COMMAND="deploy dev $sha" HOME=/hostile/home BASH_ENV=/hostile/rc GIT_SSH_COMMAND=hostile-ssh GIT_DIR=/hostile GIT_CONFIG_COUNT=1 \
  GIT_CONFIG_KEY_0=url.evil.insteadOf GIT_CONFIG_VALUE_0=x GIT_CONFIG_GLOBAL=/hostile/gitconfig DOCKER_HOST=tcp://hostile:2375 DOCKER_CONFIG=/hostile/docker \
  SUDO_USER=root PATH="$T_DIR/hostile-path:$PATH" EVIL_VARIABLE=1 bash "$inst/deploy-receive.sh" </dev/null
assert_rc 0 'a request with a hostile environment is served'
for name in BASH_ENV GIT_SSH_COMMAND GIT_DIR GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 DOCKER_HOST EVIL_VARIABLE hostile; do
  assert_not_contains "$stubstate/git-env" "$name" "git does not see $name of the account"
  assert_not_contains "$calls.env" "$name" "the release does not see $name of the account"
done
assert_contains "$stubstate/git-env" 'GIT_CONFIG_GLOBAL=/dev/null' 'git ignores the global configuration'
assert_contains "$stubstate/git-env" 'GIT_CONFIG_NOSYSTEM=1' 'git ignores the system configuration'
assert_contains "$calls.env" "HOME=$inst/home" 'HOME is the empty directory of the installation'
assert_contains "$calls.env" "DOCKER_CONFIG=$state/docker" 'Docker keeps its build state in a directory of root that can be written'
finish
