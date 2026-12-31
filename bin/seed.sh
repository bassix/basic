#!/bin/bash
# Seed existing schemas; database migrations remain an explicit separate step.
set -eu -o pipefail
if [ "${1:-}" = --native ]; then
  shift
  [ $# -eq 0 ] || exit 2
  . "$(dirname "$0")/lib/dev-native.sh"
  [ -f "${DOCKER_ENV_FILE:-$PROJECT_DIR/.env}" ] || DOCKER_ENV_FILE="$PROJECT_DIR/.env.dist"
  load_project_env
  native_ports
  native_app_env
  cd "$PROJECT_DIR/backend"
  native_backend php bin/console app:seed
  # Role accounts of the QA registry (#941): only when the private registry exists and outside CI.
  if [ -x "$PROJECT_DIR/bin/ensure-role-accounts.sh" ]; then "$PROJECT_DIR/bin/ensure-role-accounts.sh" --environment local-native --if-registry || true; fi
else
  . "$(dirname "$0")/_docker.sh"
  [ $# -eq 0 ] || exit 2
  seed_args=()
  if [ "${STARTER_SETUP:-}" = 1 ] && [ "${DOCKER_MODE:-}" = dev ] && [ ! -f "$PROJECT_DIR/.starter.lock" ] && [ -f "$PROJECT_DIR/fixtures/demo/starter/set.json" ]; then
    seed_args=(--starter-blog=docker --no-debug)
  fi
  dc run --rm --no-deps -T php php bin/console app:seed ${seed_args[@]+"${seed_args[@]}"}
  # Local Docker development stack only (#941); dev and stage hosts run bin/ensure-role-accounts.sh by hand (make accounts).
  if [ "${DOCKER_MODE:-}" = dev ] && [ -x "$PROJECT_DIR/bin/ensure-role-accounts.sh" ]; then "$PROJECT_DIR/bin/ensure-role-accounts.sh" --environment local-docker --if-registry || true; fi
fi
