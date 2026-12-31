#!/bin/bash
# Every call of bin/docker-up.sh in production fails once (#2284): the frame is in fixtures/fail-once.sh. A failure ends the start with an error or is
# named, and never brings up a stack with other settings than the environment file has. Docker is a stand-in.
set -u
. "$(dirname "$0")/lib.sh"
plain=$PATH
. "$T_ROOT/bin/tests/fixtures/fail-once.sh"
: "${T_DIR:?}"
root="$T_DIR/checkout"
mkdir -p "$root/bin/lib" "$root/docker/nginx" "$root/docker/php" "$root/docker-data" "$root/backend" "$root/frontend" "$T_DIR/stubs" "$T_DIR/home"
cp "$T_ROOT"/bin/{_base,_project,_docker,docker-list,docker-up,setup,env-check,agent-setup}.sh "$root/bin/"
cp "$T_ROOT"/bin/lib/{compose-defaults,image-permissions,env-value,resource-gate}.sh "$root/bin/lib/"
cp "$T_ROOT"/docker-compose* "$T_ROOT/.env.dist" "$root/"
cp "$T_ROOT/docker/nginx/entrypoint-http-redirect.sh" "$root/docker/nginx/"; cp "$T_ROOT/docker/php/content-model.sh" "$root/docker/php/"
mkdir -p "$root/.agents/skills"; cp -R "$T_ROOT/.agents/templates" "$root/.agents/templates"
: > "$root/backend/composer.json"; : > "$root/frontend/package.json"
sed -e 's/^DOCKER_MODE=.*/DOCKER_MODE=prod/' -e 's#^APP_PUBLIC_BASE_URL=.*#APP_PUBLIC_BASE_URL=https://www.example.test#' "$T_ROOT/.env.dist" > "$T_DIR/env"
export HOME="$T_DIR/home" DOCKER_HISTORY="$T_DIR/history" TEST_RESOURCE_CPU='90 90'
unset DOCKER_ENV_FILE DB DOCKER_MODE APP_CONTENT_MODEL DOCKER_LIST_ROOT HSTS_POLICY ROBOTS_NOINDEX MEDIA_VOLUME_PATH MAIL_VOLUME_PATH
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf '%s hsts=%s robots=%s mode=%s media=%s model=%s\n' "$*" "${HSTS_POLICY-unset}" "${ROBOTS_NOINDEX-unset}" "${DOCKER_MODE-unset}" "${MEDIA_VOLUME_PATH-unset}" "${APP_CONTENT_MODEL-unset}" >> "$DOCKER_HISTORY"
[ "$1 $2" != 'volume ls' ] || echo basic_media # both volumes are there
SH
chmod +x "$T_DIR/stubs/docker"
PATH="$T_DIR/stubs:$PATH"
cp "$T_DIR/env" "$root/.env"; run "$root/bin/setup.sh" --secrets-only; cp "$root/.env" "$T_DIR/env"
fail_tools "$T_DIR/stubs" "$plain"
# One secret is empty, so every start also writes the environment file.
fresh() { rm -f "${root:?}"/.env.setup.*; sed 's/^SETUP_TOKEN=.*/SETUP_TOKEN=/' "$T_DIR/env" > "$root/.env"; : > "$DOCKER_HISTORY"; }
up() { run perl -e 'alarm 60; exec @ARGV' "$root/bin/docker-up.sh"; }
same_stack() {
  local now lost; now=$(grep ' up -d ' "$DOCKER_HISTORY")
  [ "$FAIL_CONTROL" = 0 ] || printf '%s' "$now" > "$T_DIR/wanted" # the judge runs in a shell of its own
  [ "$T_RC" != 0 ] || [ -n "$now" ] || printf 'it says success and started nothing; '
  [ -z "$now" ] || [ "$now" = "$(cat "$T_DIR/wanted")" ] || printf 'another stack starts: %s; ' "$now"
  lost=$(cat "$root/.env" "$root"/.env.setup.* 2>/dev/null | grep -Fxvf - "$T_DIR/env" | grep -v '^SETUP_TOKEN=')
  [ -z "$lost" ] || printf 'the environment file has lost %s lines' "$(printf '%s\n' "$lost" | wc -l | tr -d ' ')"
}
fail_table 'bin/docker-up.sh in production' fresh up same_stack
finish
