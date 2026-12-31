#!/bin/bash
# bin/demo.sh and bin/ensure-role-accounts.sh (#941) with stubs: no runtime, no real registry, no node run of the helper.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/project"
mkdir -p "$root/bin/lib" "$root/fixtures/demo/web-agency" "$root/mcr/tools" "$T_DIR/stubs"
cp "$T_ROOT/bin/demo.sh" "$T_ROOT/bin/ensure-role-accounts.sh" "$root/bin/"
cp "$T_ROOT/bin/lib/common.sh" "$T_ROOT/bin/lib/deploy-target.sh" "$root/bin/lib/"
printf "APP_NAME=basic\n" > "$root/.env"
export GITHUB_REPOSITORY=bassix/basic
printf '{}\n' > "$root/fixtures/demo/web-agency/set.json"
cat > "$root/bin/fixtures.sh" <<'STUB'
#!/bin/bash
printf 'fixtures %s\n' "$*" >> "$DEMO_CALLS"
exit "${DEMO_FIXTURES_RC:-0}"
STUB
cat > "$T_DIR/stubs/node" <<'STUB'
#!/bin/bash
printf 'node %s\n' "$*" >> "$DEMO_CALLS"
exit "${DEMO_NODE_RC:-0}"
STUB
chmod +x "$root/bin/fixtures.sh" "$T_DIR/stubs/node"
export BASIC_ROOT="$root" PATH="$T_DIR/stubs:$PATH" DEMO_CALLS="$T_DIR/calls" QA_ACCOUNTS_FILE="$T_DIR/registry.json"
unset CI
: > "$DEMO_CALLS"

run env DOCKER_MODE=dev "$root/bin/demo.sh" --set web-agency --overwrite --force
assert_rc 0 'the set is loaded and the accounts are ensured on a development stack'
assert_contains "$DEMO_CALLS" 'fixtures web-agency --overwrite --force' 'the set name and overwrite reach the fixtures command'
assert_contains "$DEMO_CALLS" "--registry $T_DIR/registry.json --environment local-docker --runtime docker:basic_php" 'Docker defaults to the local-docker environment and its container'
assert_not_contains "$DEMO_CALLS" "$root/.accounts.json" 'the registry comes from QA_ACCOUNTS_FILE only'

: > "$DEMO_CALLS"
run "$root/bin/demo.sh" --set web-agency --native --force
assert_contains "$DEMO_CALLS" 'fixtures --native web-agency --force' 'native selection comes first'
assert_contains "$DEMO_CALLS" '--environment local-native --runtime native' 'native uses the native runtime'

: > "$DEMO_CALLS"
run env DOCKER_MODE=prod "$root/bin/demo.sh" --set web-agency --force
assert_rc 0 'a production-mode Docker host loads the set'
assert_not_contains "$DEMO_CALLS" 'node ' 'but never ensures accounts on a host that is not recognisably a development stack'
assert_contains "$T_ERR" 'Role accounts skipped' 'and says so'
assert_contains "$T_ERR" 'On the operator machine, run: DOCKER_HOST=ssh://<user>@<host>' 'a host hint directs accounts to the operator machine'
: > "$DEMO_CALLS"
run env DOCKER_MODE=prod "$root/bin/demo.sh" --set web-agency --force --environment stage
assert_contains "$DEMO_CALLS" '--environment stage --runtime docker:basic-stage_php' 'an explicit environment ensures them'
: > "$DEMO_CALLS"
run env DOCKER_MODE=prod "$root/bin/demo.sh" --set web-agency --force --mode dev
assert_contains "$DEMO_CALLS" '--environment local-docker' '--mode dev counts as the development stack'
: > "$DEMO_CALLS"
run "$root/bin/demo.sh" --set web-agency --environment dev --mode dev --no-accounts
assert_rc 0 'the accounts step can be skipped'
assert_contains "$DEMO_CALLS" 'fixtures --mode dev web-agency' 'Docker selection flags precede the set'
assert_not_contains "$DEMO_CALLS" 'node ' 'no node call without accounts'
assert_not_contains "$T_ERR" 'On the operator machine' 'the local development flow needs no remote hint'

: > "$DEMO_CALLS"
run env DOCKER_MODE=staging "$root/bin/demo.sh" --set web-agency --environment dev --no-accounts
assert_rc 0 'a CD host can skip accounts after importing'
assert_contains "$T_OUT" 'Target environment: dev' 'the deployment target is separate from the Symfony runtime reported by fixtures'
assert_not_contains "$DEMO_CALLS" 'node ' 'the CD host never calls the registry helper with --no-accounts'
assert_contains "$T_ERR" '--environment dev --stack <stack> --runtime docker:<stack>_php' 'the CD host hint gives the operator command for the selected environment'
assert_not_contains "$T_ERR" 'repair' 'and leaves it to the tool whether a repair helps'
assert_contains "$T_ERR" "never in the host's release folder" 'the hint keeps the registry outside pruned releases'

: > "$DEMO_CALLS"
run env DEMO_FIXTURES_RC=3 "$root/bin/demo.sh" --set web-agency --force
assert_rc 3 'a failed import stops before the accounts'
assert_not_contains "$DEMO_CALLS" 'node ' 'no accounts after a failed import'

run "$root/bin/demo.sh" --set nope
assert_rc 1 'an unknown set is refused'

mkdir -p "$root/fixtures/project/acme-shop" "$root/fixtures/project/web-agency"
printf '{}\n' > "$root/fixtures/project/acme-shop/set.json"
printf '{}\n' > "$root/fixtures/project/web-agency/set.json"
: > "$DEMO_CALLS"
run "$root/bin/demo.sh" --set acme-shop --environment dev --force
assert_rc 0 'a build-out set under fixtures/project/ loads like a demo set (#1024)'
assert_contains "$DEMO_CALLS" 'fixtures acme-shop --force' 'its name reaches the fixtures command'
run "$root/bin/demo.sh" --set web-agency --environment dev --force --no-accounts
assert_rc 0 'a project set of the same name as a demo set loads'
cat "$T_OUT" "$T_ERR" > "$T_DIR/both"
assert_contains "$T_DIR/both" 'takes precedence' 'and the precedence is announced'
run "$root/bin/demo.sh" --set demo --environment dev --force
assert_rc 1 'the name demo is reserved for the blog demo'
rm -rf "$root/fixtures/project"
run "$root/bin/demo.sh" --set web-agency --environment production
assert_rc 1 'production is refused'
assert_contains "$T_ERR" 'production is refused' 'the refusal says why'
run "$root/bin/demo.sh"
assert_rc 1 'a set name is required'

: > "$DEMO_CALLS"
run "$root/bin/ensure-role-accounts.sh" --environment prod
assert_rc 1 'ensure refuses production'
run "$root/bin/ensure-role-accounts.sh" --environment stage --repair
assert_contains "$DEMO_CALLS" '--environment stage --runtime docker:basic-stage_php --repair' 'stage maps to its container and forwards --repair'
run env QA_ACCOUNTS_FILE=relative.json "$root/bin/ensure-role-accounts.sh" --environment dev
assert_rc 1 'a relative registry path is refused'

: > "$DEMO_CALLS"
run "$root/bin/ensure-role-accounts.sh" --environment local-native --if-registry
assert_rc 0 'hook mode without a registry file does nothing'
assert_not_contains "$DEMO_CALLS" 'node ' 'no registry, no node call'
: > "$T_DIR/registry.json"
run env CI=true "$root/bin/ensure-role-accounts.sh" --environment local-native --if-registry
assert_not_contains "$DEMO_CALLS" 'node ' 'CI never ensures accounts'
run "$root/bin/ensure-role-accounts.sh" --environment local-native --if-registry
assert_contains "$DEMO_CALLS" 'node ' 'hook mode with a registry file ensures'
run env DEMO_NODE_RC=1 "$root/bin/ensure-role-accounts.sh" --environment local-native --if-registry
assert_rc 0 'hook mode never fails the setup path'
run env DEMO_NODE_RC=1 "$root/bin/ensure-role-accounts.sh" --environment local-native
assert_rc 1 'direct mode reports the failure'
# A linked worktree has its own database: without a registry of its own nothing is written to the main checkout's file.
main="$T_DIR/main"
mkdir -p "$main/bin/lib"
git -C "$main" init -q
cp "$T_ROOT/bin/ensure-role-accounts.sh" "$main/bin/"
cp "$T_ROOT/bin/lib/common.sh" "$main/bin/lib/"
git -C "$main" add -A
git -C "$main" -c user.name=t -c user.email=t@example.invalid commit -q -m init
git -C "$main" worktree add -q "$T_DIR/wt"
: > "$DEMO_CALLS"
run env -u QA_ACCOUNTS_FILE BASIC_ROOT="$T_DIR/wt" "$T_DIR/wt/bin/ensure-role-accounts.sh" --environment local-native
assert_rc 0 'a worktree without QA_ACCOUNTS_FILE skips quietly'
assert_not_contains "$DEMO_CALLS" 'node ' 'and does not touch any registry'
assert_contains "$T_ERR" 'this is a worktree' 'and says why'
run env BASIC_ROOT="$T_DIR/wt" QA_ACCOUNTS_FILE="$T_DIR/own.json" "$T_DIR/wt/bin/ensure-role-accounts.sh" --environment local-native
assert_contains "$DEMO_CALLS" "--registry $T_DIR/own.json" 'a worktree with its own registry file ensures'
finish
