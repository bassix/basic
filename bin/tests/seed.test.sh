#!/bin/bash
# Verify both dispatch paths without touching a running stack or a real environment.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout with spaces"
mkdir -p "$root/bin/lib" "$root/backend" "$T_DIR/stubs"
cp "$T_ROOT"/bin/{_base,_project,_docker,docker-list,seed}.sh "$root/bin/"
cp "$T_ROOT/bin/lib/compose-defaults.sh" "$T_ROOT/bin/lib/env-value.sh" "$root/bin/lib/"
cp "$T_ROOT/bin/lib/dev-native.sh" "$root/bin/lib/"
mkdir -p "$root/docker/php"
cp "$T_ROOT/docker/php/content-model.sh" "$root/docker/php/"
cp "$T_ROOT"/docker-compose* "$root/"
cp "$T_ROOT/.env.dist" "$root/.env.dist"
export DOCKER_LIST_ROOT="$root" SEED_CALLS="$T_DIR/calls"
unset DOCKER_ENV_FILE DB DOCKER_MODE
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf '%s\n' "$@" > "$SEED_CALLS"
SH
cat > "$T_DIR/stubs/php" <<'SH'
#!/bin/bash
[ "$DB" = sqlite ] && [ "$APP_ENV" = dev ] || exit 1
[ "$DATABASE_URL" = "sqlite:///$DOCKER_LIST_ROOT/backend/var/data/basic.sqlite" ] || exit 1
printf '%s\n' "$@" > "$SEED_CALLS"
SH
chmod +x "$T_DIR/stubs/"*
PATH="$T_DIR/stubs:$PATH"
export PATH
run "$root/bin/seed.sh" --db sqlite --env-file "$root/.env.dist"
assert_rc 0 'Docker seed accepts stack selection and paths with spaces'
assert_contains "$SEED_CALLS" app:seed 'Docker delegates to app:seed'
assert_not_contains "$SEED_CALLS" doctrine:migrations 'seeding does not implicitly migrate'
mkdir -p "$root/fixtures/demo/starter"
printf '{}\n' >"$root/fixtures/demo/starter/set.json"
run env STARTER_SETUP=1 "$root/bin/seed.sh" --mode dev --env-file "$root/.env.dist"
assert_rc 0 'setup runs the development import'
assert_contains "$SEED_CALLS" starter-blog=docker 'setup asks the loader to check for a fresh database'
run "$root/bin/seed.sh" --mode dev --env-file "$root/.env.dist"
assert_not_contains "$SEED_CALLS" starter-blog=docker 'ordinary seed leaves posts alone'
touch "$root/.starter.lock"
run env STARTER_SETUP=1 "$root/bin/seed.sh" --mode dev --env-file "$root/.env.dist"
assert_not_contains "$SEED_CALLS" starter-blog=docker 'a build-out with its own folder keeps it private'
run "$root/bin/seed.sh" --native
assert_rc 0 'native seed follows the local SQLite conventions without .env'
assert_contains "$SEED_CALLS" app:seed 'native delegates to app:seed'
assert_file "$root/var/dev-native.secret" 'native seed also gets a generated development secret without APP_SECRET'
run "$root/bin/seed.sh" --native unexpected
assert_rc 2 'native rejects extra arguments'
run env APP_CONTENT_MODEL=v4 "$root/bin/seed.sh" --native
assert_rc 0 'native v4 seeding applies the build-time switch'
assert_contains "$root/backend/var/cache/content-model.yaml" 'app.content_model: v4' 'native seed compiles the selected model'
finish
