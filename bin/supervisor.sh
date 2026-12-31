#!/bin/bash
# The supervisor service of #1885 (docker-compose.supervisor.yml), a Compose project of its own: <APP_NAME>-supervisor.
# Usage: bin/supervisor.sh up | down | ps | logs | status | test-notify ["text"]      (make supervisor ARGS="up")
#   up           prepares the data directory (config.json from the example, never overwritten), builds and starts it
#   down         stops it; the state on the host stays
#   status       prints what is owed now and the last event lines (read on the host, no container needed)
#   test-notify  sends one test message through the configured messenger (a dry run while SUPERVISOR_NOTIFY_DRY=1)
# DOCKER_ENV_FILE selects another environment file (a second stack on the same machine needs its own APP_NAME).
set -eu -o pipefail
. "$(dirname "$0")/lib/resource-gate.sh"
. "$(dirname "$0")/_base.sh"
. "$(dirname "$0")/_project.sh"
load_project_env
case "$ENV_FILE" in /*) ;; *) ENV_FILE="$(cd "$(dirname "$ENV_FILE")" && pwd)/$(basename "$ENV_FILE")" ;; esac
data=$(env_get SUPERVISOR_DATA ./docker-data/supervisor)
case "$data" in /*) ;; *) data="$PROJECT_DIR/${data#./}" ;; esac
SUPERVISOR_DATA=$data
SUPERVISOR_USER=$(id -u):$(id -g)
SUPERVISOR_TRANSCRIPTS=$(env_get SUPERVISOR_TRANSCRIPTS "$data/session")
case "$SUPERVISOR_TRANSCRIPTS" in /*) ;; *) SUPERVISOR_TRANSCRIPTS="$PROJECT_DIR/${SUPERVISOR_TRANSCRIPTS#./}" ;; esac
export SUPERVISOR_DATA SUPERVISOR_USER SUPERVISOR_TRANSCRIPTS
MEDIA_VOLUME_PATH=$(env_get MEDIA_VOLUME_PATH ./docker-data/media)
MAIL_VOLUME_PATH=$(env_get MAIL_VOLUME_PATH ./docker-data/mail)
export MEDIA_VOLUME_PATH MAIL_VOLUME_PATH # interpolated by the shared base file, not used here
files=$("$PROJECT_DIR/bin/docker-list.sh" --env-file "$ENV_FILE" --mode supervisor --files)
args=(-p "$(env_get APP_NAME basic)-supervisor" --env-file "$ENV_FILE")
for f in $files; do args+=(-f "$PROJECT_DIR/$f"); done
# Commands that do not start the service need no real token to resolve the file.
case "${1:-}" in up | test-notify) ;; *) export SUPERVISOR_GITEA_TOKEN=${SUPERVISOR_GITEA_TOKEN:-unused} ;; esac
dc() { docker compose "${args[@]}" "$@"; }
cmd=${1:-}
[ $# -eq 0 ] || shift
case "$cmd" in
up)
	mkdir -p "$data/state" "$SUPERVISOR_TRANSCRIPTS"
	[ -f "$data/config.json" ] || cp "$PROJECT_DIR/docker/supervisor/config.example.json" "$data/config.json"
	[ -f "$data/holds.json" ] || echo '[]' >"$data/holds.json"
	dc config -q
	resource_gate "Supervisor image build" || exit 1
	dc build
	dc up -d --no-build --wait --wait-timeout 240
	dc ps
	;;
down) dc down --remove-orphans ;;
ps) dc ps ;;
logs) dc logs --tail 100 "$@" ;;
status)
	cat "$data/state/owed.txt" 2>/dev/null || echo "no run yet: $data/state/owed.txt does not exist"
	echo "--- last events ---"
	tail -n 15 "$data/state/events.log" 2>/dev/null || true
	;;
test-notify) dc exec -T supervisor python3 /app/notify.py "${*:-supervisor test message}" ;;
*)
	echo 'Usage: bin/supervisor.sh up | down | ps | logs | status | test-notify ["text"]' >&2
	exit 2
	;;
esac
