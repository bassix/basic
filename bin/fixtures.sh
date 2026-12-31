#!/bin/bash
# Explicit demo import in the selected runtime. The command owns confirmation and automatic backup.
# Usage: bin/fixtures.sh [--native | Docker selection flags] demo [--force]
set -eu -o pipefail
. "$(dirname "$0")/lib/stack-work.sh"
protect_backup() {
  local stack
  stack=$(stack_directory "$1")
  fixture_backup_lock "$stack"
  closed_site "$stack"
}

if [ "${1:-}" = --native ]; then
  shift
  . "$(dirname "$0")/_project.sh"
  file=${DOCKER_ENV_FILE:-$PROJECT_DIR/.env}
  [ -f "$file" ] || file=$PROJECT_DIR/.env.dist
  protect_backup "$file"
  export BACKUP_PROTECT
  exec "$(dirname "$0")/dev-native-console.sh" app:fixtures "$@"
fi
. "$(dirname "$0")/_docker.sh"
set_name=''
for arg in "$@"; do
  case "$arg" in -h|--help|--version|-V) set_name=$arg; break ;; -*) ;; *) set_name=$arg; break ;; esac
done
[ -n "$set_name" ] || { echo 'A fixture set is required.' >&2; exit 2; }
protect_backup "$ENV_FILE"
options=()
if [ ! -t 0 ] || [ -n "$fixture_stack" ]; then options+=(-T); fi
[ -z "${BACKUP_PROTECT+set}" ] || options+=(-e "BACKUP_PROTECT=$BACKUP_PROTECT")
if [ -z "$fixture_stack" ]; then
  dc exec ${options[@]+"${options[@]}"} php php bin/console app:fixtures "$@"
  exit 0
fi

# A lost client and a refused start can return the same status. Keep the lock
# through both. The console cannot enter FreshInstallation::write until the
# host acknowledges the guard. Only the host can send that acknowledgement.
fixture_replies() {
  local line answer
  while IFS= read -r line; do
    case "$line" in
      'fixture: confirm')
        printf 'Type the environment name to confirm the demo import: ' >&2
        answer=''
        if [ -t 3 ]; then IFS= read -r answer <&3 || answer=''; fi
        printf 'confirm %s\n' "$answer" || return 1 ;;
      'fixture: ready')
        stack_docker_guard "$fixture_stack"
        # A broken pipe before delivery means the console cannot start.
        trap '' PIPE
        if ! printf 'guarded\n'; then
          stack_docker_finished "$fixture_stack"
          return 1
        fi
        exec cat >&4 ;;
      *) printf '%s\n' "$line" >&4 || return 1 ;;
    esac
  done
}

# One private return channel for Compose stdin. Never connect the terminal
# directly to it, even when the operator confirms interactively.
channel=$(mktemp -d)
trap 'rm -f "$channel/reply"; rmdir "$channel"' EXIT
mkfifo "$channel/reply"
exec 3<&0 4>&1
[ -t 0 ] || set -- "$@" --no-interaction
status=0
dc exec "${options[@]}" php php bin/console app:fixtures --stack-guard "$@" < "$channel/reply" 3<&- 4>&- |
  fixture_replies > "$channel/reply" || status=$?
if [ -d "$fixture_stack/.fixture-running" ]; then
  if [ "$status" -eq 0 ]; then
    stack_docker_finished "$fixture_stack"
  else
    stack_recovery "$fixture_stack" 'The fixture import'
  fi
fi
exit "$status"
