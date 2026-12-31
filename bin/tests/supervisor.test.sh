#!/bin/bash
# Self-test of the supervisor (#1885, docker/supervisor): the gap of 2026-11-27 replayed, one case per rule that fires and
# one that does not, the notifier's signature, the host scripts and the Compose file. No network, no daemon needed.
set -u
export PYTHONDONTWRITEBYTECODE=1
. "$(dirname "$0")/lib.sh"
command -v python3 >/dev/null 2>&1 || { echo "SKIP supervisor: python3 missing"; exit 0; }
run python3 "$T_ROOT/bin/tests/supervisor.test.py"
assert_rc 0 'supervisor rules, replay of the gap and notifier signature'
[ "$T_RC" = 0 ] || cat "$T_ERR"

# Host scripts: the waker follows the event log and writes its heartbeat; the wake relay reacts to each ESCALATE-WAKE line once.
data="$T_DIR/data"
mkdir -p "$data/state"
export SUPERVISOR_DATA="$data" SUPERVISOR_SESSION_NAME=test-session
printf '2026-11-28 10:00Z OWED k | text\n' >"$data/state/events.log"
echo 1 >"$data/state/waker.cursor"
echo 0 >"$data/state/wake.cursor"
printf '2026-11-28 10:10Z ESCALATE-WAKE k | owed for 10 min, session idle for 10 min (attempt 1)\n' >>"$data/state/events.log"
run env SUPERVISOR_WAIT_MAX=5 "$T_ROOT/bin/supervisor-wait-event.sh"
assert_rc 0 'the waker ends at a new event line'
assert_contains "$T_OUT" 'ESCALATE-WAKE k' 'the waker shows the new line'
[ -f "$data/state/waker.alive" ] && pass 'the waker writes its heartbeat file' || fail 'the waker writes its heartbeat file'
mkdir -p "$T_DIR/stub"
printf '#!/bin/bash\necho "$*" > "%s/claude.args"\necho SENT\n' "$T_DIR" >"$T_DIR/stub/claude"
chmod +x "$T_DIR/stub/claude"
run env PATH="$T_DIR/stub:$PATH" "$T_ROOT/bin/supervisor-wake.sh"
assert_rc 0 'the wake relay runs'
assert_contains "$T_DIR/claude.args" 'test-session' 'the relay names the configured session'
assert_contains "$data/state/events.log" 'WAKE-RESULT SENT' 'the relay logs its result'
rm -f "$T_DIR/claude.args"
run env PATH="$T_DIR/stub:$PATH" "$T_ROOT/bin/supervisor-wake.sh"
[ ! -e "$T_DIR/claude.args" ] && pass 'a wake line is handled only once' || fail 'a wake line is handled only once'

# Compose file, asserted on the text so that it also runs where no Compose plugin exists (the tooling job of CI has none):
# the confinement rules of the docker skill for the optional service.
f="$T_ROOT/docker-compose.supervisor.yml"
for line in '    read_only: true' '    cap_drop: [ALL]' '    security_opt: [no-new-privileges:true]' '    restart: unless-stopped' \
	'    healthcheck:' '          memory: 128m' '      driver: json-file' '      - external' '      SUPERVISOR_GITEA_TOKEN: ${SUPERVISOR_GITEA_TOKEN:?required}' \
	'      - ${SUPERVISOR_TRANSCRIPTS:-./docker-data/supervisor/session}:/session:ro'; do
	grep -qxF -- "$line" "$f" && pass "compose file has: ${line#"${line%%[![:space:]]*}"}" || fail "compose file lacks: $line"
done
[ "$(grep -c 'ports:' "$f")" = 0 ] && pass 'compose file publishes no port' || fail 'compose file publishes no port'
[ "$(grep -cE '^      - (internal|edge|media-internal)$' "$f")" = 0 ] && pass 'compose file joins only the external network' || fail 'compose file joins only the external network'
grep -qE '^FROM [^ ]+@sha256:[0-9a-f]{64}$' "$T_ROOT/docker/supervisor/Dockerfile" && pass 'the Dockerfile base image carries a digest' || fail 'the Dockerfile base image carries a digest'
# Where a Compose plugin exists, the resolved file is checked as well.
if docker compose version >/dev/null 2>&1; then
	env_file="$T_DIR/supervisor.env"
	sed -E 's/^(APP_SECRET|SETUP_TOKEN|SECRETS_KEY|DB_PASSWORD|DB_ROOT_PASSWORD|PG_PASSWORD)=$/\1=config-placeholder/' "$T_ROOT/.env.dist" >"$env_file"
	files=$(env -i PATH="$PATH" "$T_ROOT/bin/docker-list.sh" --env-file "$env_file" --mode supervisor --files)
	set -- --env-file "$env_file"
	for f in $files; do set -- "$@" -f "$T_ROOT/$f"; done
	run env -i PATH="$PATH" SUPERVISOR_USER=1000:1000 SUPERVISOR_GITEA_TOKEN=x docker compose "$@" config --format json
	assert_rc 0 'the supervisor file resolves'
	cp "$T_OUT" "$T_DIR/supervisor.json"
	run jq -e '(.services | keys) == ["supervisor"] and (.services.supervisor | .read_only == true and .cap_drop == ["ALL"] and ((.ports // []) | length) == 0 and .healthcheck.test != null and .restart == "unless-stopped" and .logging.driver == "json-file" and .deploy.resources.limits.memory != null and (.security_opt | index("no-new-privileges:true") != null) and (.networks | keys == ["external"]))' "$T_DIR/supervisor.json"
	assert_rc 0 'read-only root, no capabilities, no published port, health check, limits, external network only'
else
	echo 'SKIP supervisor compose checks: Docker Compose v2 is not installed'
fi
finish
