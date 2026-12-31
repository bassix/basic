#!/bin/bash
# bin/ollama.sh: start once with the settings from .env, report a running server, refuse a foreign port owner, stop
# only `ollama serve`, pull only missing models. Ollama, curl, lsof, ps and pgrep are stubs; no real server starts.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout"
mkdir -p "$root/bin" "$T_DIR/stubs" "$T_DIR/state" "$T_DIR/procs"
cp "$T_ROOT"/bin/{_project,ollama}.sh "$root/bin/"
mkdir "$root/bin/lib"; cp "$T_ROOT/bin/lib/env-value.sh" "$root/bin/lib/"
cp "$T_ROOT/.env.dist" "$root/.env"
export DOCKER_LIST_ROOT="$root" OLLAMA_STATE_DIR="$T_DIR/state" T_UP="$T_DIR/up" T_SERVE_ENV="$T_DIR/serve-env"
export T_CALLS="$T_DIR/calls" T_LISTENER="$T_DIR/listener" T_MENU="$T_DIR/menu-app" T_HTML="$T_DIR/html" T_PROCS="$T_DIR/procs"
export T_SPAWNED="$T_DIR/spawned" T_NO_LISTS="$T_DIR/no-lists" T_LAUNCHD="$T_DIR/launchd" T_LAUNCHD_FAIL="$T_DIR/launchd-fail"
unset OLLAMA_HOST OLLAMA_NO_CLOUD OLLAMA_CONTEXT_LENGTH OLLAMA_KEEP_ALIVE OLLAMA_FLASH_ATTENTION OLLAMA_KV_CACHE_TYPE \
  OLLAMA_MODELS OLLAMA_PULL_MODELS
# only the stub servers this test started are stopped at the end, never other processes of the user
# T_SPAWNED lists only processes the stub really started; fake process records in T_PROCS are never signalled
trap 'while read -r p; do kill "$p" 2>/dev/null; done < "$T_SPAWNED" 2>/dev/null; rm -rf "$T_DIR"' EXIT

cat > "$T_DIR/stubs/ollama" <<'SH'
#!/bin/bash
printf 'ollama %s\n' "$*" >> "$T_CALLS"
if [ "${1:-}" = serve ]; then
  env | grep '^OLLAMA_' | sort > "$T_SERVE_ENV"
  printf 'ollama serve\n' > "$T_PROCS/$$"
  printf '%s\n' "$$" >> "$T_SPAWNED"
  touch "$T_UP"
  exec sleep 300
fi
SH
cat > "$T_DIR/stubs/curl" <<'SH'
#!/bin/bash
url=${*: -1}
printf 'curl %s\n' "$url" >> "$T_CALLS"
if [ -e "$T_HTML" ]; then echo '<html>other server</html>'; exit 0; fi
[ -e "$T_UP" ] || exit 7
case "$url" in
  */api/version) echo '{"version":"0.0-test"}' ;;
  */api/ps) [ -e "$T_NO_LISTS" ] && exit 22; echo '{"models":[]}' ;;
  */api/tags) echo '{"models":[{"name":"installed:1"}]}' ;;
esac
SH
cat > "$T_DIR/stubs/lsof" <<'SH'
#!/bin/bash
[ -s "$T_LISTENER" ] && cat "$T_LISTENER"
exit 0
SH
cat > "$T_DIR/stubs/ps" <<'SH'
#!/bin/bash
# ps -o <field>= -p <pid>: the arguments of a test process come from $T_PROCS/<pid>
pid=${*: -1}
if [ -e "$T_PROCS/$pid" ]; then cat "$T_PROCS/$pid"; else echo 'other-program'; fi
SH
cat > "$T_DIR/stubs/launchctl" <<'SH'
#!/bin/bash
# launchctl list: PID, status and label of the jobs in $T_LAUNCHD; $T_LAUNCHD_FAIL makes the call fail
[ -e "$T_LAUNCHD_FAIL" ] && exit 1
[ "${1:-}" = list ] && [ -s "$T_LAUNCHD" ] && cat "$T_LAUNCHD"
exit 0
SH
cat > "$T_DIR/stubs/pgrep" <<'SH'
#!/bin/bash
[ -e "$T_MENU" ]
SH
chmod +x "$T_DIR/stubs/"*
PATH="$T_DIR/stubs:$PATH"
export PATH

echo "== start with the defaults of .env.dist"
run "$root/bin/ollama.sh"
assert_rc 0 'start succeeds'
assert_contains "$T_OUT" 'running on http://127.0.0.1:11434 (version 0.0-test)' 'start reports address and version'
assert_contains "$T_SERVE_ENV" 'OLLAMA_HOST=127.0.0.1:11434' 'loopback bind by default'
assert_contains "$T_SERVE_ENV" 'OLLAMA_NO_CLOUD=1' 'cloud disabled'
assert_contains "$T_SERVE_ENV" 'OLLAMA_CONTEXT_LENGTH=32768' 'context length from .env'
assert_contains "$T_SERVE_ENV" 'OLLAMA_KV_CACHE_TYPE=q8_0' 'quantised K/V cache'
assert_not_contains "$T_SERVE_ENV" 'OLLAMA_MODELS=' 'an empty model directory is not passed'
assert_contains "$T_OUT" 'settings: no-cloud=1 context=32768 keep-alive=5m flash-attention=1 kv-cache=q8_0 models=default' 'start prints the effective settings'
serve_pid=$(cat "$T_DIR/state/serve.pid")

echo "== status reports models and fails loudly when a list fails"
run "$root/bin/ollama.sh" status
assert_rc 0 'status succeeds'
assert_contains "$T_OUT" 'installed: installed:1' 'installed models listed'
touch "$T_NO_LISTS"
run "$root/bin/ollama.sh" status
assert_rc 1 'status fails when a model list fails'
assert_contains "$T_ERR" '/api/ps' 'the failing request is named'
rm -f "$T_NO_LISTS"

echo "== start again: reported, not started twice; the menu-bar app is named"
: > "$T_CALLS"
touch "$T_MENU"
run "$root/bin/ollama.sh" start
assert_rc 0 'second start succeeds'
assert_contains "$T_OUT" 'already running' 'running server reported'
assert_contains "$T_ERR" 'menu-bar app' 'the menu-bar app is named even when the server already answers'
assert_not_contains "$T_CALLS" 'ollama serve' 'no second server'
rm -f "$T_MENU"

echo "== pull installs only missing models; an empty override pulls nothing"
run env OLLAMA_PULL_MODELS='installed:1 missing:2' "$root/bin/ollama.sh" pull
assert_rc 0 'pull succeeds'
assert_contains "$T_CALLS" 'ollama pull missing:2' 'missing model pulled'
assert_not_contains "$T_CALLS" 'ollama pull installed:1' 'installed model skipped'
: > "$T_CALLS"
run env OLLAMA_PULL_MODELS= "$root/bin/ollama.sh" pull
assert_contains "$T_OUT" 'nothing to pull' 'an empty environment value overrides .env'
assert_not_contains "$T_CALLS" 'ollama pull' 'nothing pulled'

echo "== stop leaves a foreign process that only mentions the words alone"
printf 'python worker.py --label=ollama serve\n' > "$T_PROCS/4343"
printf '4343\n' > "$T_LISTENER"
rm -f "$T_DIR/state/serve.pid"
run "$root/bin/ollama.sh" stop
assert_rc 0 'stop without a matching server succeeds'
assert_contains "$T_OUT" 'not running' 'the foreign process is not taken for Ollama'
rm -f "$T_PROCS/4343"
: > "$T_LISTENER"

echo "== stop the started server through the port"
printf '%s\n' "$serve_pid" > "$T_LISTENER"
run "$root/bin/ollama.sh" stop
assert_rc 0 'stop succeeds'
assert_contains "$T_OUT" "stopped (pid $serve_pid)" 'stop names the pid'
if kill -0 "$serve_pid" 2>/dev/null; then fail 'the server process still runs'; else pass 'the server process is gone'; fi
rm -f "$T_UP" "$T_PROCS/$serve_pid"
: > "$T_LISTENER"

echo "== stop when nothing runs"
run "$root/bin/ollama.sh" stop
assert_rc 0 'stop without a server succeeds'
assert_contains "$T_OUT" 'not running' 'nothing to stop reported'

echo "== a foreign process on the port, also when it answers HTTP 200"
printf '4242\n' > "$T_LISTENER"
run "$root/bin/ollama.sh" start
assert_rc 1 'start refuses a silent port owner'
assert_contains "$T_ERR" 'port 11434 is taken by process 4242' 'the port owner is named'
touch "$T_HTML"
run "$root/bin/ollama.sh" start
assert_rc 1 'start refuses a foreign HTTP server'
assert_not_contains "$T_OUT" 'already running' 'a foreign HTTP 200 is not taken for Ollama'
rm -f "$T_HTML"
: > "$T_LISTENER"

echo "== environment wins over .env, network bind warns"
run env OLLAMA_HOST=0.0.0.0:11500 OLLAMA_MODELS="$T_DIR/models dir" "$root/bin/ollama.sh" start
assert_rc 0 'start with overrides succeeds'
assert_contains "$T_SERVE_ENV" 'OLLAMA_HOST=0.0.0.0:11500' 'bind from the environment'
assert_contains "$T_SERVE_ENV" "OLLAMA_MODELS=$T_DIR/models dir" 'model directory with a space passed whole'
assert_contains "$T_CALLS" 'http://127.0.0.1:11500/api/version' 'the client uses the loopback address'
assert_contains "$T_ERR" 'without authentication' 'network bind warns'

echo "== a server managed by launchd (Homebrew service)"
rm -f "$T_PROCS"/* ; : > "$T_LISTENER"
# an owned disposable process stands for the launchd server, so a wrong stop could only hit this test's own process
sleep 300 &
managed=$!
printf '%s\n' "$managed" >> "$T_SPAWNED"
printf '/opt/homebrew/opt/ollama/bin/ollama serve\n' > "$T_PROCS/$managed"
printf '%s\n' "$managed" > "$T_LISTENER"
# a long job list before the match: the whole list is read
for i in $(seq 1 3000); do printf -- '-\t0\tcom.example.job%s\n' "$i"; done > "$T_LAUNCHD"
printf '%s\t0\tsh.brew.ollama\n' "$managed" >> "$T_LAUNCHD"
run "$root/bin/ollama.sh" start
assert_rc 0 'start with a launchd server succeeds'
assert_contains "$T_ERR" 'managed by launchd (sh.brew.ollama)' 'the launchd job is named at start'
assert_contains "$T_ERR" 'brew services stop ollama' 'the way to the .env settings is named'
run "$root/bin/ollama.sh" status
assert_contains "$T_OUT" 'managed by: launchd (sh.brew.ollama)' 'status names the launchd job'
run "$root/bin/ollama.sh" stop
assert_rc 1 'stop refuses a launchd server'
assert_contains "$T_ERR" 'would restart it' 'stop explains why'
if kill -0 "$managed" 2>/dev/null; then pass 'the launchd server got no signal'; else fail 'the launchd server was signalled'; fi
touch "$T_LAUNCHD_FAIL"
run "$root/bin/ollama.sh" stop
assert_rc 1 'stop refuses when the job list cannot be read'
assert_contains "$T_ERR" 'nothing stopped' 'stop explains the unknown answer'
if kill -0 "$managed" 2>/dev/null; then pass 'no signal when the job list fails'; else fail 'signalled despite an unreadable job list'; fi
rm -f "$T_LAUNCHD_FAIL" "$T_PROCS/$managed" "$T_LAUNCHD"; : > "$T_LISTENER"
kill "$managed" 2>/dev/null

echo "== unknown command"
run "$root/bin/ollama.sh" restart-all
assert_rc 2 'unknown command exits 2'

finish
