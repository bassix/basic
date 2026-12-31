#!/bin/bash
# Runs a Symfony console command with the environment of the native SQLite stack (bin/dev-native.sh), for example
# messenger:failed:retry, messenger:stop-workers or a worker of its own. Output is the command's; no secret is printed.
set -eu -o pipefail
. "$(dirname "$0")/lib/dev-native.sh"
case "${1:-}" in
  ''|-h|--help) echo 'Usage: bin/dev-native-console.sh <command> [arguments]'; [ $# -gt 0 ] || exit 2; exit 0 ;;
esac
if [ "${1:-}" = --gate ] || [ -d "$PROJECT_DIR/var/dev-native.gate" ]; then
  [ "${1:-}" != --gate ] || shift
  [ "$#" -gt 0 ] || native_fail 'Gate console needs a command.'
  . "$PROJECT_DIR/bin/lib/dev-native-gate.sh"
  NATIVE_GATE=1
  native_gate_config
  [ -d "$PROJECT_DIR/var/dev-native.gate" ] && [ -f "$PROJECT_DIR/var/dev-native.secret" ] ||
    native_fail 'Gate runtime is missing; start --gate first.'
  cd "$PROJECT_DIR/backend"
  native_backend php bin/console "$@"
  exit 0
fi
[ -f "${DOCKER_ENV_FILE:-$PROJECT_DIR/.env}" ] || DOCKER_ENV_FILE="$PROJECT_DIR/.env.dist"
case "${DOCKER_ENV_FILE:-}" in ''|/*) ;; *) DOCKER_ENV_FILE="$PWD/$DOCKER_ENV_FILE"; export DOCKER_ENV_FILE ;; esac
load_project_env
# The same rule as the launcher: caller-provided backend secrets never reach the command.
unset APP_SECRET DATABASE_URL MAILER_DSN MAIL_FROM_ADDRESS
native_ports
native_app_env
cd "$PROJECT_DIR/backend"
native_backend php bin/console "$@"
