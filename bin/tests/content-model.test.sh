#!/bin/bash
# One build-time mechanism, without a database, network or container.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/docker/php/content-model.sh"
unset APP_CONTENT_MODEL
root="$T_DIR/site with spaces"
mkdir -p "$root"
run content_model_apply "$root"
assert_rc 0 'the default model starts without a configuration file'
[ ! -e "$root/backend" ] && pass 'v3 writes nothing' || fail 'v3 created configuration'
run env APP_CONTENT_MODEL=invalid sh -c '. "$1"; content_model_apply "$2"' sh "$T_ROOT/docker/php/content-model.sh" "$root"
assert_rc 1 'unknown models stop before configuration is written'
assert_contains "$T_ERR" 'APP_CONTENT_MODEL must be v3 or v4' 'invalid configuration has a clear message'
run env APP_CONTENT_MODEL= sh -c '. "$1"; content_model_apply "$2"' sh "$T_ROOT/docker/php/content-model.sh" "$root"
assert_rc 1 'an explicitly empty model is not the unset default'
APP_CONTENT_MODEL=v4
run content_model_apply "$root"
assert_rc 0 'v4 creates the shared override'
file="$root/backend/var/cache/content-model.yaml"
assert_eq "$(cat "$file")" $'parameters:\n    app.content_model: v4' 'the file is container configuration, not a runtime env expression'
run content_model_apply "$root"
assert_rc 0 'v4 application is idempotent'
echo 'custom project configuration' > "$file"
run content_model_apply "$root"
assert_rc 1 'startup preserves unrecognized configuration'
assert_contains "$file" 'custom project configuration' 'refusal changes no project content'
rm "$file"
APP_CONTENT_MODEL=v4 content_model_apply "$root"
APP_CONTENT_MODEL=v3
run content_model_apply "$root"
assert_rc 0 'switching back removes only the managed override'
[ ! -e "$file" ] && pass 'v3 leaves no override' || fail 'the v4 override survived'
assert_contains "$T_ROOT/.gitea/scripts/e2e-content-v4.sh" 'content_model_apply' 'E2E uses the common mechanism'
assert_contains "$T_ROOT/bin/deploy-host.sh" 'content_model_apply' 'deploy validates the same configuration before a build'
finish
