#!/bin/bash
# Inject a short write into setup, using only a synthetic input and stand-ins for stack startup.
set -u
. "$(dirname "$0")/lib.sh"
export RESOURCE_GATE_DISABLED=1 DOCKER_LIST_ROOT="$T_DIR" DOCKER_ENV_FILE="$T_DIR/input" PERSONA_ENVIRONMENT=dev
ln -s "$T_ROOT/bin" "$T_DIR/bin"
mkdir "$T_DIR/stubs"
cat > "$T_DIR/stubs/cat" <<'SH'
#!/bin/bash
case "${1:-}" in
  "$DOCKER_ENV_FILE".setup.*) if [ ! -s "$DOCKER_ENV_FILE" ]; then printf 'MAIL_PERSONAS=1\nMAIL_PERSONA_ADMIN=partial'; exit 1; fi ;;
esac
exec /bin/cat "$@"
SH
chmod +x "$T_DIR/stubs/cat"
printf '%s\n' '# first' MAIL_PERSONAS=1 MAIL_PERSONA_ADMIN= '# last' > "$T_DIR/.env.dist"
cp "$T_DIR/.env.dist" "$DOCKER_ENV_FILE"
sed 's/^MAIL_PERSONA_ADMIN=$/MAIL_PERSONA_ADMIN=qa-admin-dev@example.invalid/' "$T_DIR/.env.dist" > "$T_DIR/expected"
run env PATH="$T_DIR/stubs:$PATH" "$T_ROOT/bin/setup.sh" --secrets-only --mode dev
assert_rc 1 'a short write fails setup'
assert_eq $'MAIL_PERSONAS=1\nMAIL_PERSONA_ADMIN=partial' "$(cat "$DOCKER_ENV_FILE")" 'the write reached the destination'
saved=("$DOCKER_ENV_FILE".setup.*)
assert_file "${saved[0]}" 'the recovery file stays beside the destination'
assert_contains "$T_ERR" "${saved[0]}" 'the message names the recovery file'
if cmp -s "$T_DIR/expected" "${saved[0]}"; then pass 'the whole prepared file survived'; else fail 'incomplete recovery file'; fi

# The last value was cut short but both keys still pass env-check. Retry before recovery.
run "$T_ROOT/bin/setup.sh" --secrets-only --mode dev
assert_rc 0 'a retry on the truncated file reaches cleanup'
if cmp -s "$T_DIR/expected" "${saved[0]}"; then pass 'the recovery file survives a retry'; else fail 'retry lost the recovery file'; fi
remaining=("$DOCKER_ENV_FILE".setup.*)
assert_eq "${saved[0]}" "${remaining[*]}" 'the retry cleans up only its own temporary files'

cp "$T_DIR/expected" "$DOCKER_ENV_FILE"
touch -t 200001010000 "$DOCKER_ENV_FILE"
run env PATH="$T_DIR/stubs:$PATH" "$T_ROOT/bin/setup.sh" --secrets-only --mode dev
assert_rc 0 'an unchanged file needs no write'
if [ "$DOCKER_ENV_FILE" -ot "$T_DIR/expected" ]; then pass 'the old modification time survives'; else fail 'setup rewrote unchanged content'; fi
mkdir "$T_DIR/backend" "$T_DIR/frontend"
touch "$T_DIR/backend/composer.json" "$T_DIR/frontend/package.json"
unlink "$T_DIR/bin"
mkdir "$T_DIR/bin"
printf '#!/bin/bash\nexit 0\n' > "$T_DIR/bin/agent-setup.sh"
printf '#!/bin/bash\necho "worker is unhealthy" >&2\nexit 1\n' > "$T_DIR/bin/docker-up.sh"
cp "$T_DIR/bin/agent-setup.sh" "$T_DIR/bin/env-check.sh"
chmod +x "$T_DIR/bin/"*.sh
printf 'DOCKER_MODE=prod\nMAIL_FROM_ADDRESS=noreply@example.com\n' > "$DOCKER_ENV_FILE"
run "$T_ROOT/bin/setup.sh"
assert_rc 1 'failed stack startup stops setup'
assert_contains "$T_ERR" 'worker is unhealthy' 'keep the original diagnostic'
assert_contains "$T_ERR" 'MAIL_FROM_ADDRESS' 'explain the reserved production sender'
printf 'DOCKER_MODE=staging\nMAIL_FROM_ADDRESS=noreply@example.com\n' > "$DOCKER_ENV_FILE"
run "$T_ROOT/bin/setup.sh"
assert_rc 1 'staging still reports startup failure'
assert_not_contains "$T_ERR" 'MAIL_FROM_ADDRESS' 'no production advice for staging'
finish
