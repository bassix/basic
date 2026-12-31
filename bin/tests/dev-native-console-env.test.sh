#!/bin/bash
# A relative DOCKER_ENV_FILE keeps pointing at the same file after the entry scripts change into backend/ (#771).
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout"
mkdir -p "$root/bin/lib" "$root/backend" "$root/frontend" "$root/conf" "$T_DIR/stubs"
cp "$T_ROOT"/bin/{_base,_project,dev-native,dev-native-console}.sh "$root/bin/"
cp "$T_ROOT"/bin/lib/{env-value,dev-native{,-process,-backend,-worker}}.sh "$root/bin/lib/"
mkdir -p "$root/docker/php"
cp "$T_ROOT/docker/php/content-model.sh" "$root/docker/php/"
cp "$T_ROOT/.env.dist" "$root/.env.dist"
secret=xxxxxxxxxxxxxxxxxxxx
printf 'APP_SECRET=%s\nMAIL_FROM_ADDRESS=relative@example.test\n' "$secret" > "$root/conf/test.env"
cat > "$T_DIR/stubs/php" <<'STUB'
#!/bin/bash
echo "$MAIL_FROM_ADDRESS $APP_SECRET" > "$CONSOLE_OUT"
STUB
chmod +x "$T_DIR/stubs/php"
export PATH="$T_DIR/stubs:$PATH" CONSOLE_OUT="$T_DIR/out" DOCKER_LIST_ROOT="$root"
cd "$root" || exit 1
run env DOCKER_ENV_FILE=conf/test.env bin/dev-native-console.sh app:seed
assert_rc 0 'console runs with a relative environment file'
assert_contains "$CONSOLE_OUT" "relative@example.test $secret" 'relative path reads the same values after the directory change'
run env DOCKER_ENV_FILE="$root/conf/test.env" bin/dev-native-console.sh app:seed
assert_contains "$CONSOLE_OUT" "relative@example.test $secret" 'absolute path reads the same values'
printf 'APP_CONTENT_MODEL=v4\n' >> "$root/conf/test.env"
run env DOCKER_ENV_FILE=conf/test.env bin/dev-native-console.sh app:seed
assert_rc 0 'native console applies the model from the environment file'
assert_contains "$root/backend/var/cache/content-model.yaml" 'app.content_model: v4' 'native console uses the shared build-time override'
run env DOCKER_ENV_FILE=conf/test.env APP_CONTENT_MODEL=invalid bin/dev-native-console.sh app:seed
assert_rc 1 'invalid native model stops before the console command'
assert_contains "$T_ERR" 'APP_CONTENT_MODEL must be v3 or v4' 'native model refusal is clear'
printf 'APP_CONTENT_MODEL=\n' >> "$root/conf/test.env"
run env DOCKER_ENV_FILE=conf/test.env bin/dev-native-console.sh app:seed
assert_rc 1 'an empty configured model stops native startup'
finish
