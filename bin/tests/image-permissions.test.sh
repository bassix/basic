#!/bin/bash
# Exercise the real build wrapper with no Compose installation or host settings.
set -u
. "$(dirname "$0")/lib.sh"
umask 022
tree="$T_DIR/source tree"
mkdir -p "$tree/bin/lib" "$tree/docker/php" "$tree/frontend/node_modules" "$tree/backend/var" "$tree/content/a folder"
cp "$T_ROOT"/bin/docker-{build,up}.sh "$tree/bin/"
cp "$T_ROOT/bin/lib/image-permissions.sh" "$tree/bin/lib/"
echo 'resource_gate() { :; }' > "$tree/bin/lib/resource-gate.sh"
cat > "$tree/bin/_docker.sh" <<'SH'
PROJECT_DIR=$(dirname "$0")/..
DOCKER_MODE=${TEST_MODE:-prod}
dc() { echo "$*"; }
SH
compose_build() { run bash "$tree/bin/docker-build.sh" "$@"; }
build() { compose_build php; }
file=docker/php/content-model.sh
mkdir -m 700 "$tree/backend/.archive"
touch "$tree/backend/.archive/private"
chmod 600 "$tree/backend/.archive/private"
private=backend/config/secrets/prod/prod.decrypt.private.php
mkdir -p "$tree/${private%/*}"
touch "$tree/$private"
chmod 600 "$tree/$private"
assert_contains "$T_ROOT/.dockerignore" 'backend/config/secrets/**/*.decrypt.private.php' 'Docker excludes Symfony decryption keys'
touch "$tree/$file" "$tree/backend/var/private" "$tree/frontend/node_modules/private"
chmod 600 "$tree/$file" "$tree/backend/var/private" "$tree/frontend/node_modules/private"
build
assert_rc 1 'a file readable only by its owner stops the build'
assert_contains "$T_ERR" "$file" 'the entrypoint dependency is named'
assert_contains "$T_ERR" 'chmod o+rX' 'the operator gets a repair command'
assert_not_contains "$T_ERR" '.archive' 'no archive path appears in diagnostics or repairs'
assert_not_contains "$T_ERR" "$private" 'no repair exposes the private decryption key'
assert_not_contains "$T_OUT" 'build php' 'Compose was never called'
TEST_MODE=dev build
assert_rc 1 'the development PHP stage also needs the model'
compose_build worker
assert_rc 0 'the worker reuses an image and has no build stage'
compose_build worker --with-dependencies
assert_rc 1 'building worker dependencies checks PHP'
# Mode 000 also tests the order when root can still source the file.
echo 'exit 42' > "$tree/$file"
chmod 000 "$tree/$file"
run env APP_CONTENT_MODEL=v3 bash "$tree/bin/docker-up.sh"
assert_rc 1 'stack startup checks permissions before sourcing the model'
assert_contains "$T_ERR" "chmod o+rX $file" 'startup prints the repair even for an unreadable model'
chmod 644 "$tree/$file"
chmod 700 "$tree/content/a folder"
build
assert_rc 1 'a private directory stops the build even if empty'
assert_contains "$T_ERR" 'content/a\ folder' 'the repair quotes spaces'
chmod 744 "$tree/content/a folder"
build
assert_rc 1 'reading directory names alone does not allow traversal'
chmod 755 "$tree/content/a folder"
build
assert_rc 0 'ignored dependencies and runtime files do not block the build'
assert_contains "$T_OUT" 'build php' 'build arguments survive'
mkdir -m 700 "$tree/backend/locks"
touch "$tree/frontend/compile.cache"
chmod 600 "$tree/frontend/compile.cache"
TEST_MODE=dev compose_build --no-cache
assert_rc 0 'a full development build ignores local locks and compilation caches'
assert_eq '' "$(cat "$T_ERR")" 'no advice to open unrelated private paths'
compose_build node
assert_rc 1 'production node copies the frontend'
assert_contains "$T_ERR" 'frontend/compile.cache' 'node names its own input'
assert_not_contains "$T_ERR" 'backend/locks' 'node does not copy backend files'
chmod 644 "$tree/frontend/compile.cache"
compose_build --build-arg NAME=value node
assert_rc 0 'node alone does not require backend access'
assert_contains "$T_OUT" 'build --build-arg NAME=value node' 'options and service pass through'
compose_build --build-arg NAME=value
assert_rc 1 'a build option value is not a service selection'
chmod 755 "$tree/backend/locks"
mkdir -p "$tree/docker/node" "$tree/docker/nginx"
touch "$tree/docker/node/start-dev-supervisor.mjs" "$tree/docker/nginx/default.conf"
chmod 600 "$tree/docker/node/start-dev-supervisor.mjs" "$tree/docker/nginx/default.conf"
TEST_MODE=dev build
assert_rc 0 'development PHP needs neither node nor nginx configuration'
TEST_MODE=dev compose_build php node
assert_rc 1 'the second selected development service is checked'
assert_contains "$T_ERR" 'start-dev-supervisor.mjs' 'node development helper is checked'
assert_not_contains "$T_ERR" 'default.conf' 'unselected nginx is skipped'
compose_build node
assert_rc 0 'production node does not copy the development helper'
chmod 644 "$tree/docker/nginx/default.conf"
TEST_MODE=dev compose_build nginx
assert_rc 1 'nginx consumes the development node image as a build context'
chmod 644 "$tree/docker/node/start-dev-supervisor.mjs"
touch "$tree/backend/placeholder"
chmod 600 "$tree/backend/placeholder"
mv "$tree/backend/placeholder" "$tree/backend/.env"
build
assert_rc 1 'private backend defaults cannot enter the image unreadable'
assert_contains "$T_ERR" 'Keep backend/.env private' 'the operator gets safe guidance'
assert_not_contains "$T_ERR" 'chmod' 'no permission change is suggested for credentials'
assert_not_contains "$T_OUT" 'build php' 'no build with private defaults'
assert_contains "$T_ERR" 'umask 022 && git clone --no-local' 'strict defaults get a fresh checkout command'
chmod 640 "$tree/backend/.env"
build
assert_rc 1 'group readable defaults under umask 027 still need a clean checkout'
assert_contains "$T_ERR" 'umask 022 && git clone --no-local' 'umask 027 gets the same safe command'
assert_not_contains "$T_ERR" 'chmod' 'group readable defaults remain private'
TEST_MODE=dev compose_build
assert_rc 0 'development does not copy backend defaults'
compose_build node
assert_rc 0 'production node does not copy backend defaults'
mv "$tree/backend/.env" "$tree/backend/.env.local"
build
assert_rc 0 'ignored local overrides stay private'
# A private parent can be the only protection for a readable local override.
chmod 644 "$tree/backend/.env.local"
chmod 700 "$tree/backend"
build
assert_rc 1 'a private parent stops the build'
assert_contains "$T_ERR" 'directory: backend' 'the private parent is named'
assert_not_contains "$T_ERR" 'chmod' 'no repair exposes ignored descendants'
assert_contains "$T_ERR" 'umask 022 && git clone --no-local' 'a fresh checkout leaves the original private'
assert_not_contains "$T_OUT" 'build php' 'no build with a private parent'
chmod 600 "$tree/backend/.env.local"
chmod 755 "$tree/backend"
chmod 640 "$tree/$file"
build
assert_rc 1 'a checkout under umask 027 is also refused'
touch "$tree/content/"{a,b,c,d,e,f}
chmod 600 "$tree/content/"{a,b,c,d,e,f}
build
assert_rc 1 'many failures still stop the build'
assert_eq 5 "$(grep -c 'chmod o+rX' "$T_ERR")" 'only five repairs are printed'
assert_eq 6 "$(find "$tree/content" -type f -perm 0600 | wc -l | tr -d ' ')" 'the check never changes access'
TEST_MODE=minimal build
assert_rc 0 'a database only stack needs no application sources'
mkdir "$tree/stubs"
printf '#!/bin/bash\nexit 2\n' > "$tree/stubs/find"
chmod +x "$tree/stubs/find"
PATH="$tree/stubs:$PATH" build
assert_rc 1 'a failed traversal cannot pass as an empty result'
assert_not_contains "$T_OUT" 'build php' 'no build after a traversal error'
finish
