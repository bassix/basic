#!/bin/bash
# bin/ensure-role-accounts.sh derives its runtime from the project, never from a hard-coded starter name (#1083).
# Stubs only: node records its arguments, no Docker, no registry is written.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/project"
mkdir -p "$root/bin/lib" "$root/mcr/tools" "$T_DIR/stubs"
git -C "$root" init -q
cp "$T_ROOT/bin/ensure-role-accounts.sh" "$root/bin/"
cp "$T_ROOT/bin/lib/common.sh" "$T_ROOT/bin/lib/deploy-target.sh" "$root/bin/lib/"
cat > "$T_DIR/stubs/node" <<'STUB'
#!/bin/bash
printf 'node %s\n' "$*" >> "$CALLS"
exit "${NODE_RC:-0}"
STUB
chmod +x "$T_DIR/stubs/node"
export BASIC_ROOT="$root" PATH="$T_DIR/stubs:$PATH" CALLS="$T_DIR/calls" QA_ACCOUNTS_FILE="$T_DIR/registry.json"
unset CI DEPLOY_STACK_DEV DEPLOY_STACK_STAGE GITHUB_REPOSITORY
ensure="$root/bin/ensure-role-accounts.sh"

: > "$CALLS"; printf 'APP_NAME=basic\n' > "$root/.env"
run env GITHUB_REPOSITORY=bassix/basic "$ensure" --environment dev
assert_contains "$CALLS" '--environment dev --runtime docker:basic-dev_php' 'the starter resolves to basic-dev'
run env GITHUB_REPOSITORY=bassix/basic "$ensure" --environment stage --repair
assert_contains "$CALLS" '--environment stage --runtime docker:basic-stage_php --repair' 'the starter resolves to basic-stage'
run env GITHUB_REPOSITORY=bassix/basic "$ensure" --environment local-docker
assert_contains "$CALLS" '--environment local-docker --runtime docker:basic_php' 'the starter local stack is basic_php'

# --rotate reaches the helper (role accounts, and the persona operation where the local stack has personas) and production stays refused (#2057).
: > "$CALLS"
run env GITHUB_REPOSITORY=bassix/basic "$ensure" --environment stage --rotate
assert_contains "$CALLS" '--environment stage --runtime docker:basic-stage_php --rotate' '--rotate is handed to the helper'
printf 'APP_NAME=basic\nMAIL_PERSONAS=1\n' > "$root/.env"; : > "$CALLS"
run env GITHUB_REPOSITORY=bassix/basic DOCKER_ENV_FILE="$root/.env" "$ensure" --environment local-docker --rotate
assert_contains "$CALLS" '--persona-operation provision' 'the local persona mailboxes follow'
assert_contains "$CALLS" '--runtime docker:basic_php --env-file' 'with their environment file'
assert_eq "$(grep -c -- '--rotate' "$CALLS")" 2 'and both operations rotate'
: > "$CALLS"
run env GITHUB_REPOSITORY=bassix/basic "$ensure" --environment prod --rotate
assert_rc 1 'production is refused with --rotate'
assert_not_contains "$CALLS" 'node ' 'and nothing ran'

: > "$CALLS"; printf 'APP_NAME=acme-shop\n' > "$root/.env"
run "$ensure" --environment dev
assert_contains "$CALLS" '--environment dev --runtime docker:acme-shop-dev_php' 'a build-out resolves to <APP_NAME>-<env>'
run env DEPLOY_STACK_STAGE=acme-shop-test "$ensure" --environment stage
assert_contains "$CALLS" '--runtime docker:acme-shop-test_php' 'DEPLOY_STACK_<ENV> wins over APP_NAME'
run "$ensure" --environment stage --stack acme-other
assert_contains "$CALLS" '--runtime docker:acme-other_php' '--stack wins'
assert_not_contains "$CALLS" 'docker:basic' 'a build-out never reaches a basic-* container'

: > "$CALLS"; : > "$root/.env"
run "$ensure" --environment dev
assert_rc 1 'nothing configured is refused'
assert_contains "$T_ERR" 'no default name' 'and says what to set'
assert_not_contains "$CALLS" 'node ' 'without running anything'

printf 'APP_NAME=basic\n' > "$root/.env"
run "$ensure" --environment dev
assert_rc 1 'the starter name in a build-out is refused'
assert_contains "$T_ERR" "starter's name" 'with the reason'
run "$ensure" --environment stage --stack basic-stage
assert_rc 1 'an explicit starter stack is refused in a build-out too'
run "$ensure" --environment dev --stack 'Bad Name'
assert_rc 1 'an invalid stack name is refused'
assert_not_contains "$CALLS" 'node ' 'and nothing ran'

# The starter is recognised from a real origin in every URL form, with GITHUB_REPOSITORY unset (#1083 review).
printf 'APP_NAME=basic\n' > "$root/.env"
for url in git@git.example.org:bassix/basic.git \
  ssh://git@git.example.org:2222/bassix/basic.git \
  https://git.example.org/bassix/basic.git gitea-basic-ro:bassix/basic.git; do
	git -C "$root" remote remove origin 2>/dev/null; git -C "$root" remote add origin "$url"
	: > "$CALLS"
	run "$ensure" --environment dev
	assert_contains "$CALLS" '--runtime docker:basic-dev_php' "the starter origin $url resolves to basic-dev"
	run "$ensure" --environment stage
	assert_contains "$CALLS" '--runtime docker:basic-stage_php' "and to basic-stage ($url)"
done
: > "$CALLS"
run "$ensure" --environment local-docker --if-registry
assert_rc 0 'the starter hook path stays quiet'
: > "$QA_ACCOUNTS_FILE"
run "$ensure" --environment local-docker --if-registry
assert_contains "$CALLS" '--runtime docker:basic_php' 'the starter local-docker hook resolves to basic_php'
# Persona mailboxes follow the role accounts only on the local Docker stack whose environment file says MAIL_PERSONAS=1 (#1668).
printf 'APP_NAME=basic\nMAIL_PERSONAS=1\n' > "$root/.env"
: > "$CALLS"
run "$ensure" --environment local-docker
assert_rc 0 'roles and persona mailboxes run in order'
assert_eq 2 "$(grep -c '^node ' "$CALLS")" 'the persona step follows the role step'
assert_contains "$CALLS" "--persona-operation provision --opt-in --environment local-docker --registry $QA_ACCOUNTS_FILE --runtime docker:basic_php --env-file $root/.env" 'the persona step receives the ensured registry, runtime and environment file'
: > "$CALLS"
run "$ensure" --environment local-docker --if-registry
assert_contains "$CALLS" '--persona-operation provision' 'the setup hook provisions the persona mailboxes too'
for state in 'MAIL_PERSONAS=0' 'MAIL_PERSONAS=' ''; do
  printf 'APP_NAME=basic\n%s\n' "$state" > "$root/.env"
  : > "$CALLS"
  run "$ensure" --environment local-docker
  assert_not_contains "$CALLS" '--persona-operation' "'$state' keeps the anonymous sink"
done
printf 'APP_NAME=basic\nMAIL_PERSONAS=1\n' > "$root/.env"
: > "$CALLS"
run "$ensure" --environment dev
assert_not_contains "$CALLS" '--persona-operation' 'dev hosts use bin/mail-accounts.sh --ssh, never this local chain'
printf 'APP_NAME=basic\n' > "$root/.env"
git -C "$root" remote set-url origin git@git.example.org:acme/shop.git
: > "$CALLS"
run "$ensure" --environment dev
assert_rc 1 'another repository is refused the starter name'
assert_not_contains "$CALLS" 'node ' 'and nothing ran'
run "$ensure" --environment dev --stack Basic-dev
assert_rc 1 'an uppercase stack name is refused'
# A step that fails in a setup hook: the wrapper names the step and leaves every advice to the tool, whatever flag it got (#2690).
printf 'APP_NAME=acme\nMAIL_PERSONAS=1\n' > "$root/.env"
for environment in local-native local-docker dev stage; do
	for flags in '' --repair --rotate '--repair --rotate' '--stack acme-own' '--stack acme-own --repair'; do
		# shellcheck disable=SC2086 # the flags are words
		run env NODE_RC=1 "$ensure" --environment "$environment" --if-registry $flags
		assert_rc 0 "$environment, ${flags:-no flag}: the hook does not fail the setup"
		assert_contains "$T_ERR" "This step is bin/ensure-role-accounts.sh --environment $environment --runtime " 'the step is named'
		for word in repair rotate; do assert_not_contains "$T_ERR" "$word" "without the word $word"; done
	done
done
finish
