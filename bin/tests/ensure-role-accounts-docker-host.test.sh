#!/bin/bash
# The real registry helper inherits DOCKER_HOST through the shell wrapper and Node spawn (#1535).
# Docker is a stub: no daemon or SSH connection, and only a temporary operator registry is written.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/operator"
mkdir -p "$root/bin/lib" "$root/mcr/tools" "$root/mcr/server" "$T_DIR/stubs"
cp "$T_ROOT/bin/ensure-role-accounts.sh" "$root/bin/"
cp "$T_ROOT/bin/lib/common.sh" "$T_ROOT/bin/lib/deploy-target.sh" "$root/bin/lib/"
cp "$T_ROOT/mcr/tools/ensure-role-accounts.mjs" "$root/mcr/tools/"
cp "$T_ROOT/mcr/server/qa-registry.mjs" "$T_ROOT/mcr/server/qa-accounts.mjs" "$root/mcr/server/"
cat > "$T_DIR/stubs/docker" <<'STUB'
#!/bin/bash
printf '%s %s\n' "${DOCKER_HOST:-unset}" "$*" >> "$CALLS"
printf '{"status":"created","password":"%s"}\n' "$TEST_ACCOUNT_PASSWORD"
STUB
chmod +x "$T_DIR/stubs/docker"
export BASIC_ROOT="$root" PATH="$T_DIR/stubs:$PATH" CALLS="$T_DIR/calls" QA_ACCOUNTS_FILE="$root/.accounts.json"
export DOCKER_HOST=ssh://operator@demo-host TEST_ACCOUNT_PASSWORD=synthetic-value-$$
unset CI
: > "$CALLS"

run "$root/bin/ensure-role-accounts.sh" --environment dev --stack demo-dev --runtime docker:demo-dev_php
assert_rc 0 'role accounts can be ensured through the docker runtime'
assert_eq "$(wc -l < "$CALLS" | tr -d ' ')" 3 'all three roles reach the docker stub'
assert_eq "$(cut -d ' ' -f 1 "$CALLS" | sort -u)" "$DOCKER_HOST" 'every docker invocation inherits the operator DOCKER_HOST'
assert_contains "$CALLS" 'exec -i demo-dev_php php bin/console app:staff:ensure' 'the requested container runtime is used'
assert_file "$QA_ACCOUNTS_FILE" 'the private registry is written on the operator machine'

# A refusal says why and what helps (#2690). The stub answers like the application: TEST_ANSWER, or nothing at all.
cat > "$T_DIR/stubs/docker" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >> "$CALLS"
[ -n "${TEST_ANSWER:-}" ] || { echo 'Error: No such container' >&2; exit 1; }
printf '%s\n' "$TEST_ANSWER"
exit 1
STUB
unset DOCKER_HOST
export QA_ACCOUNTS_FILE="$root/.local.json"
production='{"status":"refused","reason":"This runtime is in production mode; role accounts are never created in production."}'
mismatch='{"status":"refused","reason":"The account exists but does not match; repeat with --repair to bring it back."}'
local_stack() { : > "$CALLS"; TEST_ANSWER=$answer run "$root/bin/ensure-role-accounts.sh" --environment local-docker --runtime docker:demo_php "$@"; }

# every flag that the wrapper passes on, alone and together
flag_sets=('' --repair --rotate '--repair --rotate' '--stack demo' '--stack demo --repair')
for flags in "${flag_sets[@]}"; do
	# shellcheck disable=SC2086 # the flags are words
	answer=$production local_stack $flags
	assert_rc 1 "a stack in production mode is refused on this machine too (${flags:-no flag})"
	assert_contains "$T_ERR" 'Refused for admin, editorial, contact: This runtime is in production mode' 'the message says why'
	assert_contains "$T_ERR" 'need a stack in dev or stage mode: DOCKER_MODE=dev on your own machine' 'where role accounts work'
	assert_contains "$T_ERR" 'comes from app:admin:create (docs/operations.md)' 'and where the first administrator comes from'
	assert_not_contains "$T_ERR" 'repair' 'it does not speak of the repair that cannot help'
	assert_not_contains "$CALLS" ' --repair' 'which is not even tried'
	assert_not_contains "$CALLS" '--confirm-' 'and the local stack never claims to be another environment'
	[ ! -e "$QA_ACCOUNTS_FILE" ]; assert_eq "$?" 0 'no registry is written'
done

answer=$mismatch local_stack
assert_rc 1 'an account that does not match is refused'
assert_contains "$T_ERR" 'Run bin/ensure-role-accounts.sh for this environment with --repair.' 'and here the repair is offered'
assert_eq "$(grep -c -- ' --repair' "$CALLS")" 0 'but never done unasked'
answer=$mismatch local_stack --repair
assert_eq "$(grep -c -- ' --repair' "$CALLS")" 3 'with --repair it is tried for every role'
assert_not_contains "$T_ERR" 'for this environment with --repair' 'and not offered a second time'

# The hook of the setup paths, with an existing registry, with and without persona mailboxes: the wrapper adds no advice of its own.
printf '{"version":1,"accounts":[]}\n' > "$QA_ACCOUNTS_FILE"
chmod 600 "$QA_ACCOUNTS_FILE"
for personas in 0 1; do
	printf 'APP_NAME=demo\nDOCKER_MODE=dev\nMAIL_PERSONAS=%s\n' "$personas" > "$root/.env"
	for flags in "${flag_sets[@]}"; do
		# shellcheck disable=SC2086
		answer=$production local_stack --if-registry $flags
		assert_rc 0 "the hook never fails the setup (${flags:-no flag}, personas $personas)"
		assert_contains "$T_ERR" 'Refused for admin, editorial, contact: This runtime is in production mode' 'the reason is there'
		[ "$personas" = 0 ] || assert_contains "$T_ERR" 'Persona mailboxes not ready; the lines above say why' 'for the mailboxes too'
		assert_contains "$T_ERR" 'This step is bin/ensure-role-accounts.sh --environment local-docker --runtime docker:demo_php.' 'and the step'
		assert_not_contains "$T_ERR" 'repair' 'no line speaks of a repair'
		assert_eq "$(grep -c 'Refused for' "$T_ERR")" "$((personas + 1))" 'the persona step names the reason as well'
	done
done
answer=$mismatch local_stack --if-registry
assert_eq "$(grep -c 'for this environment with --repair\.' "$T_ERR")" 2 'a repair that helps is offered by the tool, in both steps'
assert_eq "$(grep 'This step is' "$T_ERR" | grep -c repair)" 0 'and not by the wrapper'
rm -f "$root/.env" "$QA_ACCOUNTS_FILE"

answer='' local_stack
assert_rc 2 'a stack that does not run is no refusal'
assert_contains "$T_ERR" 'gave no answer (docker:demo_php); is the stack running' 'and is named as such'

run "$root/bin/ensure-role-accounts.sh" --help
assert_rc 0 'the help is no error'
assert_contains "$T_OUT" 'A refusal prints the reason of the application, and --repair only when a repair can help.' 'the help names the reason and the repair'
assert_contains "$T_OUT" 'A stack in production mode is refused, also on this machine' 'and the stack in production mode'
assert_contains "$T_OUT" 'comes from app:admin:create.' 'with the command for the first administrator'
finish
