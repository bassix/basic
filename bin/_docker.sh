# Shared Compose invocation; file selection belongs exclusively to docker-list.sh.
# Arguments before -- select the stack; arguments after -- go to the Compose command.
set -u
. "$(dirname "${BASH_SOURCE[0]}")/_base.sh"
. "$(dirname "${BASH_SOURCE[0]}")/_project.sh"
SELECT=()
while [ $# -gt 0 ]; do
  case "$1" in
    --mode|--db|--env-file|--without)
      [ $# -ge 2 ] || { echo "$1 needs a value" >&2; exit 2; }
      case "$1" in
        --mode) DOCKER_MODE=$2; export DOCKER_MODE ;;
        --db) select_db "$2" ;;
        --env-file) DOCKER_ENV_FILE=$2; export DOCKER_ENV_FILE ;;
      esac
      SELECT+=("$1" "$2"); shift 2 ;;
    --with-tools) SELECT+=("$1"); shift ;;
    --repair-volumes) REPAIR_VOLUMES=1; shift ;;
    --) shift; break ;;
    *) break ;;
  esac
done
load_project_env
case "$ENV_FILE" in /*) ;; *) ENV_FILE="$(cd "$(dirname "$ENV_FILE")" && pwd)/$(basename "$ENV_FILE")" ;; esac
# Child scripts must use the same file after we change to the project directory.
export DOCKER_ENV_FILE="$ENV_FILE"
DOCKER_MODE=${DOCKER_MODE:-$(env_get DOCKER_MODE prod)}
DB=${DB:-$(env_get DB mariadb)}
export DB DOCKER_MODE
# Empty NGINX_ADMIN_MODE: the admin dev server in dev mode, the production build otherwise (#1193). An explicit value wins;
# the exported value overrides the empty one in the env file for Compose interpolation.
NGINX_ADMIN_MODE=${NGINX_ADMIN_MODE:-$(env_get NGINX_ADMIN_MODE "")}
if [ -z "$NGINX_ADMIN_MODE" ]; then
  if [ "$DOCKER_MODE" = dev ]; then NGINX_ADMIN_MODE=dev; else NGINX_ADMIN_MODE=static; fi
fi
export NGINX_ADMIN_MODE
# Empty ROBOTS_NOINDEX: X-Robots-Tag noindex in dev and staging, never in production (#1201); the CD deploy shares the helper (#1210).
. "$(dirname "${BASH_SOURCE[0]}")/lib/compose-defaults.sh"
ROBOTS_NOINDEX=$(derive_robots_noindex "$DOCKER_MODE")
export ROBOTS_NOINDEX
# Empty HSTS_POLICY: Strict-Transport-Security with subdomains in production, none elsewhere (#2142); the CD deploy shares the helper.
HSTS_POLICY=$(derive_hsts_policy "$DOCKER_MODE" "${APP_PUBLIC_BASE_URL:-$(env_get APP_PUBLIC_BASE_URL)}") || exit 2
export HSTS_POLICY
MEDIA_VOLUME_PATH=${MEDIA_VOLUME_PATH:-$(env_get MEDIA_VOLUME_PATH ./docker-data/media)}
case "$MEDIA_VOLUME_PATH" in /*) ;; *) MEDIA_VOLUME_PATH="$PROJECT_DIR/$MEDIA_VOLUME_PATH" ;; esac
export MEDIA_VOLUME_PATH
# Token sources of the control room (#948): the checkout path as agents saw it and, only when they exist, the read-only
# source folders. A missing folder stays empty so Compose never creates it under the home directory.
MCR_HOST_PROJECT_ROOT=${MCR_HOST_PROJECT_ROOT:-$(env_get MCR_HOST_PROJECT_ROOT "")}
MCR_HOST_PROJECT_ROOT=${MCR_HOST_PROJECT_ROOT:-$PROJECT_DIR}
MCR_CODEX_SESSIONS_HOST=${MCR_CODEX_SESSIONS_HOST:-$(env_get MCR_CODEX_SESSIONS_HOST "")}
[ -n "$MCR_CODEX_SESSIONS_HOST" ] || { [ -d "$HOME/.codex/sessions" ] && MCR_CODEX_SESSIONS_HOST="$HOME/.codex/sessions"; }
MCR_CLAUDE_PROJECT_HOST=${MCR_CLAUDE_PROJECT_HOST:-$(env_get MCR_CLAUDE_PROJECT_HOST "")}
claude_dir="$HOME/.claude/projects/$(printf '%s' "$MCR_HOST_PROJECT_ROOT" | sed 's/[^A-Za-z0-9]/-/g')"
[ -n "$MCR_CLAUDE_PROJECT_HOST" ] || { [ -d "$claude_dir" ] && MCR_CLAUDE_PROJECT_HOST="$claude_dir"; }
MCR_AGY_CONVERSATIONS_HOST=${MCR_AGY_CONVERSATIONS_HOST:-$(env_get MCR_AGY_CONVERSATIONS_HOST "")}
[ -n "$MCR_AGY_CONVERSATIONS_HOST" ] || { [ -d "$HOME/.gemini/antigravity-cli/conversations" ] && MCR_AGY_CONVERSATIONS_HOST="$HOME/.gemini/antigravity-cli/conversations"; }
export MCR_HOST_PROJECT_ROOT MCR_CODEX_SESSIONS_HOST MCR_CLAUDE_PROJECT_HOST MCR_AGY_CONVERSATIONS_HOST
MAIL_VOLUME_PATH=${MAIL_VOLUME_PATH:-$(env_get MAIL_VOLUME_PATH ./docker-data/mail)}
case "$MAIL_VOLUME_PATH" in /*) ;; *) MAIL_VOLUME_PATH="$PROJECT_DIR/$MAIL_VOLUME_PATH" ;; esac
export MAIL_VOLUME_PATH
# The media and mail volumes bind these directories; Docker does not create the source of a bind-backed volume, so a
# missing one fails every compose run, exec or restart with "no such file or directory" (#952). Every script that
# sources this file therefore creates them first, not only docker-up.sh.
mkdir -p "$MEDIA_VOLUME_PATH" "$MAIL_VOLUME_PATH"
# A bind-backed named volume keeps the device it was created with. One created while MAIL_VOLUME_PATH or MEDIA_VOLUME_PATH was
# relative (or pointed to another checkout) keeps that stale device, and every container (re)create then fails with
# "error mounting /var/lib/docker/volumes/basic_mail/_data ... no such file or directory" (#985). Volumes are never removed
# automatically: docker_bind_volumes only REPORTS the stale device, the expected path and the exact fix, and fails. Rebinding
# can make media look gone, so the removal happens only on the explicit flag --repair-volumes (bin/docker-up.sh,
# bin/db-migrate.sh), and even then only when the old device is missing or empty or has the same content as the expected
# path, and no container uses the volume.
docker_bind_volumes() {
  local pair name expected device held
  for pair in "media:$MEDIA_VOLUME_PATH" "mail:$MAIL_VOLUME_PATH"; do
    name="$(env_get APP_NAME basic)_${pair%%:*}" expected=${pair#*:}
    device=$(docker volume inspect "$name" --format '{{ index .Options "device" }}' 2>/dev/null) || {
      # It does not exist yet, if the list says so.
      held=$(docker volume ls --quiet --filter "name=^$name\$") && [ -z "$held" ] || { echo "Cannot read the volume $name; nothing was changed." >&2; return 1; }
      continue
    }
    if [ -z "$device" ] || [ "$device" = "$expected" ]; then continue; fi
    echo "Volume $name is bound to '$device' but the configured path is '$expected'." >&2
    echo "Nothing was changed. After checking that '$expected' is the directory you mean, fix it with: bin/docker-down.sh && docker volume rm $name, or repeat this command with --repair-volumes." >&2
    [ "${REPAIR_VOLUMES:-}" = 1 ] || return 1
    # --repair-volumes: the old device may be gone or empty, or hold the same files; anything else could be data.
    if [ -e "$device" ] && { ! held=$(ls -A "$device") || [ -n "$held" ]; } && ! diff -rq "$device" "$expected" >/dev/null 2>&1; then
      echo "Refused: '$device' holds files that '$expected' does not; move them by hand first. The volume stays." >&2
      return 1
    fi
    if docker volume rm "$name" >/dev/null 2>&1; then
      echo "Volume $name removed (it held no data of its own); Compose recreates it bound to '$expected'." >&2
    else
      echo "Volume $name is still used by a container; run bin/docker-down.sh and repeat. The volume stays." >&2
      return 1
    fi
  done
}
SELECT+=(--mode "$DOCKER_MODE" --db "$DB")
files=$("$PROJECT_DIR/bin/docker-list.sh" --env-file "$ENV_FILE" "${SELECT[@]}" --files) || exit $?
COMPOSE_ARGS=(-p "$(env_get APP_NAME basic)" --env-file "$ENV_FILE")
while IFS= read -r file; do COMPOSE_ARGS+=(-f "$PROJECT_DIR/$file"); done <<< "$files"
case " ${SELECT[*]} " in *' --with-tools '*) COMPOSE_ARGS+=(--profile tools) ;; esac
cd "$PROJECT_DIR" || exit 1
dc() { docker compose "${COMPOSE_ARGS[@]}" "$@"; }
