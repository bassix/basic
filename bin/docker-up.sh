#!/bin/bash
# Start and wait for the selected stack; development installs dependencies before starting watchers.
set -eu -o pipefail
. "$(dirname "$0")/lib/resource-gate.sh"
. "$(dirname "$0")/_docker.sh"
if [ "$DOCKER_MODE" != minimal ]; then
  . "$(dirname "$0")/lib/image-permissions.sh"
  image_permissions "$PROJECT_DIR" "$DOCKER_MODE" || exit 1
fi
if [ "${APP_CONTENT_MODEL+x}" != x ]; then
  APP_CONTENT_MODEL=$(env_value "$ENV_FILE" APP_CONTENT_MODEL) || APP_CONTENT_MODEL=v3
fi
export APP_CONTENT_MODEL
. "$PROJECT_DIR/docker/php/content-model.sh"
content_model_validate || exit 1
[ $# -eq 0 ] || { echo 'Usage: docker-up.sh [--mode MODE] [--db ENGINE] [--with-tools] [--without caddy] [--repair-volumes]' >&2; exit 2; }
# The mounted backend has no Git metadata in Docker dev; resolve its checkout on the host instead (#1152).
if [ "$DOCKER_MODE" = dev ]; then
  APP_COMMIT=$(git -C "$PROJECT_DIR" rev-parse --short=12 HEAD 2>/dev/null) || APP_COMMIT=dev
  export APP_COMMIT
fi
if [ "$DOCKER_MODE" != minimal ]; then
  for file in backend/composer.json frontend/package.json; do
    [ -f "$PROJECT_DIR/$file" ] || { echo "Cannot build the application stack: $file is missing (backend/ or frontend/ not checked out). Use --mode minimal for databases and smtp4dev." >&2; exit 1; }
  done
fi
# Dev mode with the static admin and no admin build serves an empty /admin/ (404); say so once, never rewrite .env (#1193).
if [ "$DOCKER_MODE" = dev ] && [ "$NGINX_ADMIN_MODE" = static ] && [ ! -f "$PROJECT_DIR/frontend/dist/admin/browser/index.html" ]; then
  echo "WARNING: NGINX_ADMIN_MODE=static in dev mode and no admin build in frontend/dist/admin/browser: /admin/ will answer 404. Clear NGINX_ADMIN_MODE in .env or set it to dev." >&2
fi
# Generate empty secrets and database passwords in the ignored environment (no output of values).
[ ! -e "$ENV_FILE" ] || DOCKER_ENV_FILE="$ENV_FILE" "$PROJECT_DIR/bin/setup.sh" --secrets-only --mode "$DOCKER_MODE"
mkdir -p "$MEDIA_VOLUME_PATH" "$MAIL_VOLUME_PATH"
docker_bind_volumes || exit 1
RESOURCE_GATE_HINT=1
# Docker populates a fresh media volume from the php image before nginx mounts its subdirectories.
dc config -q
resource_gate "Compose build" || exit 1
dc build
if [ "$DOCKER_MODE" = dev ] || [ "$DOCKER_MODE" = e2e ]; then
  resource_gate "Composer dependencies" || exit 1
  dc run --rm --no-deps -T php composer install --no-interaction
  resource_gate "Yarn dependencies" || exit 1
  dc run --rm --no-deps -T node yarn install --immutable
fi
if [ "$DOCKER_MODE" = dev ] || [ "$DOCKER_MODE" = e2e ]; then
  resource_gate "Compose development compilation" || exit 1
fi
# The dev node container may compile for minutes on the first start of a stack (start_period in docker-compose.node.dev.yml).
wait_timeout=180; [ "$DOCKER_MODE" != dev ] && [ "$DOCKER_MODE" != e2e ] || wait_timeout=420
dc up -d --no-build --wait --wait-timeout "$wait_timeout"
services=$("$PROJECT_DIR/bin/docker-list.sh" --env-file "$ENV_FILE" "${SELECT[@]}" --services | tr '\n' ' ')
# In development the first request to the API builds the Symfony container. That takes longer than the website waits for an answer, so the
# first page a person opens would be an error page (#1997). 503 is an answer as well: the API runs and names what it still misses.
api_answers() {
  local answer
  answer=$(dc exec -T nginx wget -S -T 90 -O /dev/null http://127.0.0.1/api/health 2>&1) || case "$answer" in *'HTTP/1.1 503'*) ;; *) return 1 ;; esac
}
if [ "$DOCKER_MODE" = dev ]; then
  case " $services" in *" nginx "*)
    echo 'Preparing the API for the first page.'
    # nginx ends a request after a minute while PHP goes on with its work, so a slow computer gets three tries.
    api_answers || api_answers || api_answers || {
      echo "The stack runs, but the API did not answer, so the website would show an error page. See the reason with: make logs ARGS=\"php nginx\"" >&2
      exit 1
    } ;;
  esac
fi
print_endpoints "$DOCKER_MODE" "$services"
[ "$DOCKER_MODE" != prod ] || hsts_notice "${APP_PUBLIC_BASE_URL:-$(env_get APP_PUBLIC_BASE_URL)}"
dc ps
