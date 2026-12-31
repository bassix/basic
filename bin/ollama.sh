#!/bin/bash
# Local Ollama server for the agent helpers (bin/ai-ollama.sh) and local development.
# Usage: bin/ollama.sh [start|stop|status|logs|pull]   (make ollama ARGS=…; start is the default)
#   start   start `ollama serve` in the background with the settings below; a running server is only reported
#   stop    stop the server this script started (pid file) or the `ollama serve` listening on the configured port
#   status  version, process, bind address, loaded and installed models
#   logs    follow the server log
#   pull    pull every model of OLLAMA_PULL_MODELS that is not installed yet
# Settings (environment before .env, never sourced; defaults as in .env.dist): OLLAMA_HOST, OLLAMA_NO_CLOUD,
#   OLLAMA_CONTEXT_LENGTH, OLLAMA_KEEP_ALIVE, OLLAMA_FLASH_ATTENTION, OLLAMA_KV_CACHE_TYPE, OLLAMA_MODELS,
#   OLLAMA_PULL_MODELS. OLLAMA_HOST=0.0.0.0:… exposes the API to the whole network without authentication.
# Files: OLLAMA_STATE_DIR (default ~/.ollama/logs) holds serve.log (rotated above 10 MB at start) and serve.pid.
set -eu -o pipefail
. "$(dirname "$0")/_project.sh"

ENV_FILE="$PROJECT_DIR/.env"
[ -f "$ENV_FILE" ] || ENV_FILE="$PROJECT_DIR/.env.dist"
STATE_DIR=${OLLAMA_STATE_DIR:-$HOME/.ollama/logs}
LOG="$STATE_DIR/serve.log"
PID_FILE="$STATE_DIR/serve.pid"
LOG_LIMIT=10485760

# setting <key> <default>: environment value, else the .env value, else the default
# setting <key> <default>: a set environment variable wins, even when empty (printenv exits 0 for a set key); else the
# .env value; else the default
setting() {
  local value
  if value=$(printenv "$1"); then printf '%s' "$value"; return 0; fi
  value=$(env_value "$ENV_FILE" "$1" 2>/dev/null || true)
  printf '%s' "${value:-$2}"
}

HOST=$(setting OLLAMA_HOST 127.0.0.1:11434)
PORT=${HOST##*:}
# the bind address 0.0.0.0 or :: is reached locally through the loopback address
CLIENT_HOST=${HOST%:*}
case "$CLIENT_HOST" in 0.0.0.0 | '' | '[::]' | ::) CLIENT_HOST=127.0.0.1 ;; esac
API="http://$CLIENT_HOST:$PORT"

die() { echo "ollama: $*" >&2; exit 1; }
api() { curl -fsS --max-time 3 "$API$1" 2>/dev/null; }
# ollama_version: the version only when the port answers like Ollama (JSON with a version), so a foreign HTTP server
# on the port is never taken for Ollama
ollama_version() { api /api/version | jq -er '.version | strings' 2>/dev/null; }
listener_pid() { lsof -nP -t -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -n 1; }
# is_ollama_serve <pid>: the executable is `ollama` and its first argument is `serve` (not a mere mention of the words)
is_ollama_serve() {
  local exe sub
  read -r exe sub _ <<EOF_ARGS
$(ps -o args= -p "$1" 2>/dev/null)
EOF_ARGS
  [ "${exe##*/}" = ollama ] && [ "$sub" = serve ]
}
menu_app_running() { pgrep -f 'Ollama.app/Contents/MacOS/Ollama' >/dev/null 2>&1; }
# launchd_label <pid>: the launchd job that runs this process (for example sh.brew.ollama of `brew services`), else empty;
# exit 2 when the job list cannot be read, so callers never act on an unknown answer. The whole list is read (no early
# exit), so the producer is never cut off.
launchd_label() {
  local jobs
  command -v launchctl >/dev/null 2>&1 || return 0
  jobs=$(launchctl list 2>/dev/null) || return 2
  printf '%s\n' "$jobs" | awk -v pid="$1" '$1 == pid && label == "" { label = $3 } END { if (label != "") print label }'
}
# managed_hint <label>: how to run the server with the .env settings instead of the launchd job
managed_hint() {
  case "$1" in
    sh.brew.ollama) echo 'brew services stop ollama' ;;
    *) echo "launchctl bootout gui/$(id -u)/$1" ;;
  esac
}

start() {
  command -v ollama >/dev/null 2>&1 || die 'ollama is not installed (macOS: brew install ollama)'
  if menu_app_running; then
    echo 'ollama: the Ollama menu-bar app is running; it ignores these settings and may hold the port. Quit it for this server.' >&2
  fi
  if version=$(ollama_version); then
    label=$(launchd_label "$(listener_pid || true)")
    if [ -n "$label" ]; then
      echo "ollama: already running on $API (version $version), managed by launchd ($label) with its own settings, not the ones of .env" >&2
      echo "ollama: to use the .env settings run: $(managed_hint "$label") && make ollama" >&2
      return 0
    fi
    echo "ollama: already running on $API (version $version); settings unchanged (make ollama ARGS=stop, then start)"
    return 0
  fi
  pid=$(listener_pid || true)
  [ -z "$pid" ] || die "port $PORT is taken by process $pid ($(ps -o comm= -p "$pid" 2>/dev/null || echo unknown)) that does not answer as Ollama"
  mkdir -p "$STATE_DIR"
  if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt "$LOG_LIMIT" ]; then mv "$LOG" "$LOG.1"; fi
  no_cloud=$(setting OLLAMA_NO_CLOUD 1)
  context=$(setting OLLAMA_CONTEXT_LENGTH 32768)
  keep_alive=$(setting OLLAMA_KEEP_ALIVE 5m)
  flash=$(setting OLLAMA_FLASH_ATTENTION 1)
  kv_cache=$(setting OLLAMA_KV_CACHE_TYPE q8_0)
  models=$(setting OLLAMA_MODELS '')
  serve_env=(OLLAMA_HOST="$HOST" OLLAMA_NO_CLOUD="$no_cloud" OLLAMA_CONTEXT_LENGTH="$context" OLLAMA_KEEP_ALIVE="$keep_alive"
    OLLAMA_FLASH_ATTENTION="$flash" OLLAMA_KV_CACHE_TYPE="$kv_cache")
  # an empty OLLAMA_MODELS keeps Ollama's default model directory
  [ -z "$models" ] || serve_env+=(OLLAMA_MODELS="$models")
  nohup env "${serve_env[@]}" ollama serve >> "$LOG" 2>&1 < /dev/null &
  echo $! > "$PID_FILE"
  for _ in $(seq 1 30); do
    if version=$(ollama_version); then
      echo "ollama: running on $API (version $version), pid $(cat "$PID_FILE"), bind $HOST, log $LOG"
      echo "settings: no-cloud=$no_cloud context=$context keep-alive=$keep_alive flash-attention=$flash kv-cache=$kv_cache models=${models:-default}"
      case "$HOST" in 0.0.0.0:* | '[::]':* | ::*) echo 'ollama: bound to all interfaces: everyone on the network can use this API without authentication' >&2 ;; esac
      return 0
    fi
    kill -0 "$(cat "$PID_FILE")" 2>/dev/null || break
    sleep 1
  done
  tail -n 20 "$LOG" >&2 || true
  die "the server did not answer on $API; see $LOG"
}

stop() {
  pid=''
  if [ -f "$PID_FILE" ] && is_ollama_serve "$(cat "$PID_FILE")"; then pid=$(cat "$PID_FILE"); fi
  if [ -z "$pid" ]; then
    candidate=$(listener_pid || true)
    if [ -n "$candidate" ] && is_ollama_serve "$candidate"; then pid=$candidate; fi
  fi
  if [ -n "$pid" ]; then
    if ! label=$(launchd_label "$pid"); then
      echo "ollama: cannot read the launchd job list, so it is unknown whether launchd manages pid $pid; nothing stopped" >&2
      return 1
    fi
    if [ -n "$label" ]; then
      echo "ollama: pid $pid is managed by launchd ($label), which would restart it at once; stop it with: $(managed_hint "$label")" >&2
      return 1
    fi
  fi
  if [ -z "$pid" ]; then
    rm -f "$PID_FILE"
    if menu_app_running; then echo 'ollama: no `ollama serve` of this script; the menu-bar app is running, quit it there'; else echo 'ollama: not running'; fi
    return 0
  fi
  kill "$pid"
  for _ in $(seq 1 15); do
    kill -0 "$pid" 2>/dev/null || { rm -f "$PID_FILE"; echo "ollama: stopped (pid $pid)"; return 0; }
    sleep 1
  done
  die "process $pid did not stop; end it with: kill -9 $pid"
}

status() {
  if ! version=$(ollama_version); then echo "ollama: not reachable on $API"; return 1; fi
  echo "ollama: running on $API (version $version), configured bind $HOST"
  pid=$(listener_pid || true)
  [ -z "$pid" ] || echo "process: $pid, listening on $(lsof -nP -a -p "$pid" -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | awk 'NR == 2 { print $9 }')"
  label=$( [ -z "$pid" ] || launchd_label "$pid")
  [ -z "$label" ] || echo "managed by: launchd ($label); the .env settings apply only after: $(managed_hint "$label") && make ollama"
  loaded=$(api /api/ps | jq -er '[.models[]?.name] | if length == 0 then "none" else join(", ") end') ||
    die "the server answers, but its list of loaded models (/api/ps) failed"
  installed=$(api /api/tags | jq -er '[.models[]?.name] | if length == 0 then "none" else join(", ") end') ||
    die "the server answers, but its list of installed models (/api/tags) failed"
  echo "loaded: $loaded"
  echo "installed: $installed"
}

pull() {
  ollama_version >/dev/null || die "not reachable on $API (make ollama first)"
  wanted=$(setting OLLAMA_PULL_MODELS '')
  [ -n "$wanted" ] || { echo 'ollama: OLLAMA_PULL_MODELS is empty, nothing to pull'; return 0; }
  installed=$(api /api/tags | jq -r '.models[]?.name')
  for model in $wanted; do
    if printf '%s\n' "$installed" | grep -qxF "$model"; then echo "ollama: $model is installed"; continue; fi
    OLLAMA_HOST="$CLIENT_HOST:$PORT" ollama pull "$model"
  done
}

case "${1:-start}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  logs) [ -f "$LOG" ] || die "no log yet at $LOG"; exec tail -n 50 -f "$LOG" ;;
  pull) pull ;;
  *) echo 'Usage: bin/ollama.sh [start|stop|status|logs|pull]' >&2; exit 2 ;;
esac
