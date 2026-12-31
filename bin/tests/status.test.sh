#!/bin/bash
# One-screen status with isolated process, lock, Git, size, resource and API probes; never contacts a service.
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR/project" STATUS_TEST_DIR="$T_DIR"
export AI_CODEX_LOCK_ROOT="$T_DIR/locks" AI_CODEX_LOCK="$T_DIR/capacity" AI_CODEX_REVIEW_LOCK="$T_DIR/review"
export GITEA_URL=https://status.invalid GITEA_OWNER=test GITEA_REPO=starter
export GITEA_TOKEN=status-credential-canary GITEA_ENV_ONLY=1
export GITEA_BOT_TOKEN=status-project-canary GITEA_ADMIN_TOKEN=status-legacy-canary OTHER_SERVICE_TOKEN=status-other-canary
export COLUMNS=100 LINES=24
export AI_CODEX_LOCK_SLOTS=12
unset GITEA_TOKEN_VAR
mkdir -p "$BASIC_ROOT" "$T_DIR/stubs" "$AI_CODEX_LOCK_ROOT/topic.lock" "$AI_CODEX_LOCK" "$AI_CODEX_REVIEW_LOCK"
for tool in git ps du lsof; do
	cat >"$T_DIR/stubs/$tool" <<'SH'
#!/bin/bash
case "${0##*/}" in
git)
	case "$*" in
	*rev-parse*) printf '%s/.git\n' "$BASIC_ROOT" ;;
	*'worktree list'*)
		[ "${STATUS_FAIL_GIT:-0}" = 0 ] || exit 1
		printf 'worktree %s\0branch refs/heads/develop\0\0' "$BASIC_ROOT"
		printf 'worktree %s/topic one\0branch refs/heads/feature/1632-topic-one\0\0' "$BASIC_ROOT"
		printf 'worktree %s/topic-two\0branch refs/heads/fix/1633-topic-two\0\0' "$BASIC_ROOT"
		;;
	*) exit 1 ;;
	esac ;;
ps) [ "${STATUS_FAIL_PS:-0}" = 0 ] || exit 1; cat "$STATUS_TEST_DIR/processes" ;;
du) [ "${STATUS_FAIL_DU:-0}" = 0 ] || exit 1; printf '1048576\t%s/topic one\n2097152\t%s/topic-two\n' "$BASIC_ROOT" "$BASIC_ROOT" ;;
lsof) printf 'p%s\nn%s/topic-two\n' "$3" "$BASIC_ROOT" ;;
esac
SH
	chmod +x "$T_DIR/stubs/$tool"
done
export PATH="$T_DIR/stubs:$PATH"
printf 'pid=100\nrole=develop\nworktree=%s/topic one\n' "$BASIC_ROOT" >"$AI_CODEX_LOCK_ROOT/topic.lock/owner"
cp "$AI_CODEX_LOCK_ROOT/topic.lock/owner" "$AI_CODEX_LOCK/owner"
printf 'pid=300\nrole=review\nworktree=%s/topic-two\n' "$BASIC_ROOT" >"$AI_CODEX_REVIEW_LOCK/owner"
cat >"$T_DIR/processes" <<DATA
100 1 100 01:02:03 /bin/bash /bin/bash /tools/bin/ai-codex.sh develop 1632 $BASIC_ROOT/topic one /private/prompt
101 100 101 01:01:00 /tools/codex /tools/codex exec --sandbox workspace-write --prompt process-prompt-canary
200 1 200 12:00 /bin/bash /bin/bash /tools/bin/ai-codex.sh develop 1632 $BASIC_ROOT/topic one /private/prompt
201 200 201 00:01 /bin/sleep sleep 30
300 1 300 10:00 /bin/bash /bin/bash /tools/bin/ai-codex.sh review /private/prompt
301 300 301 09:58 /tools/codex /tools/codex exec --sandbox read-only
400 1 400 02:00 /bin/bash /bin/bash /tools/bin/ai-codex.sh review-pr 123
401 400 401 00:01 /bin/sleep sleep 30
500 1 500 03:00 /tools/codex /tools/codex exec --sandbox read-only --prompt process-prompt-canary it's unquoted
600 1 600 01:00 node node /tools/codex exec process-prompt-canary
700 1 700 01:00 bash bash -c 'echo /tools/bin/ai-codex.sh develop 100 secret'
DATA
stub_api_init
# Ignore even a token returned in an API field, and do not relay unused fields or error bodies.
# A run can finish between selecting its filter and serializing the response.
stub_route GET '/actions/runs\?status=in_progress&' 200 '{"total_count":2,"workflow_runs":[{"id":7,"status":"in_progress"},{"id":9,"status":"success","name":"api-body-canary"}]}'
stub_route GET '/actions/runs\?status=(queued|waiting|pending|requested)&' 200 '{"total_count":1,"workflow_runs":[{"id":8,"status":"queued"}]}'
stub_route GET '/actions/runs\?' 422 '{"message":"unsupported status filter"}'
stub_route GET '/actions/runs/7/jobs\?' 200 '{"jobs":[{"status":"in_progress","labels":["linux"]},{"status":"queued","labels":["linux"]},{"status":"completed","labels":["ignored"]}]}'
stub_route GET '/actions/runs/8/jobs\?' 200 '{"jobs":[{"status":"waiting","labels":["macos"]},{"status":"pending","labels":["status-credential-canary","status-project-canary","status-legacy-canary","status-other-canary"]},{"status":"requested"}]}'
run bash "$T_ROOT/bin/status.sh"
assert_rc 0 'status works with all external commands stubbed'
assert_contains "$T_OUT" 'load 0/16 cores; 100.0 GiB disk free' 'shared CPU and disk probes are reused'
assert_contains "$T_OUT" 'memory pressure normal, 32.0 GiB available' 'memory pressure and available RAM are shown'
assert_contains "$T_OUT" 'Worktrees: 3 registered; 3.0 GiB linked trees (main excluded)' 'registered count and linked-tree size handle spaces'
assert_contains "$T_OUT" '2 waiting' 'sleeping wrapper descendants identify waiters'
assert_contains "$T_OUT" '3 native exec machine-wide' 'native exec count excludes node shims and prompt mentions'
assert_contains "$T_OUT" '01:02:03 develop feature/1632-topic-one' 'running topic and elapsed age are shown'
assert_contains "$T_OUT" 'inferred: same worktree lock' 'same-topic contention is explained'
assert_contains "$T_OUT" 'inferred: review lane lock' 'the separate review lane is explained'
assert_contains "$T_OUT" 'native fix/1633-topic-two' 'unwrapped native runs use their working directory'
assert_contains "$T_OUT" 'CI linux: 1 running, 1 queued' 'CI jobs are counted per runner label'
assert_contains "$T_OUT" 'CI macos: 0 running, 1 queued' 'waiting CI jobs are queued'
assert_contains "$T_OUT" 'CI (label unavailable): 0 running, 1 queued' 'missing API labels are explicit'
assert_contains "$T_OUT" '[redacted]' 'token values returned in API labels are masked'
for canary in status-credential-canary status-project-canary status-legacy-canary status-other-canary process-prompt-canary api-body-canary; do
	assert_not_contains "$T_OUT" "$canary" 'sensitive values are absent from stdout'
	assert_not_contains "$T_ERR" "$canary" 'sensitive values are absent from stderr'
done
assert_not_contains "$STUB_API_DIR/argv.log" status-credential-canary 'HTTP credentials are never command arguments'
assert_contains "$STUB_API_DIR/argv.log" '-H @-' 'HTTP credentials use stdin without a credential file'
assert_eq 0 "$(requests_matching '/runs/9/jobs')" 'completed runs do not trigger job queries'
assert_eq 1 "$(requests_matching '/runs/7/jobs')" 'run state changes or ignored filters never double-count jobs'

assert_not_contains "$T_ERR" deprecated 'new project key suppresses legacy warning'
GITEA_BOT_TOKEN='' run bash "$T_ROOT/bin/status.sh"
assert_rc 0 'legacy credential name remains masked'
assert_contains "$T_ERR" 'rename it to GITEA_BOT_TOKEN' 'status names the replacement key'
assert_not_contains "$T_OUT" status-legacy-canary 'legacy credential is masked in API labels'
assert_not_contains "$T_ERR" status-legacy-canary 'legacy warning never prints the credential'

echo '== offline, inferred resource waits and unavailable probes'
cat >"$T_DIR/processes" <<DATA
800 1 800 05:00 /bin/bash /bin/bash /tools/bin/ai-codex.sh develop 1633 $BASIC_ROOT/topic-two /private/prompt
801 800 801 00:01 /bin/sleep sleep 10
DATA
before=$(wc -l <"$STUB_API_DIR/requests.log")
TEST_RESOURCE_CPU='30 16' TEST_RESOURCE_MEMORY='warn 7340032 0' TEST_RESOURCE_DISK=41943040 run bash "$T_ROOT/bin/status.sh" --offline
assert_rc 0 'overloaded resources never block the status command'
assert_contains "$T_OUT" 'inferred: load 30/16, memory pressure warn' 'current overload explains a resource waiter'
assert_contains "$T_OUT" 'CI queue: offline (not queried)' 'offline mode is explicit'
assert_eq "$before" "$(wc -l <"$STUB_API_DIR/requests.log")" 'offline mode never calls the API'
TEST_RESOURCE_MEMORY='unknown 48 unknown' run bash "$T_ROOT/bin/status.sh" --offline
assert_rc 0 'partial memory metrics do not break status'
assert_contains "$T_OUT" 'memory pressure unavailable, 0.0 GiB available' 'status preserves available memory when pressure is unknown'
assert_contains "$T_OUT" 'inferred: low available memory' 'status still explains the active memory limit'
printf '900 1 900 05:00 /bin/bash /bin/bash unrelated-task\n' >>"$T_DIR/processes"
printf 'pid=900\nrole=develop\nworktree=%s/topic one\n' "$BASIC_ROOT" >"$AI_CODEX_LOCK/owner"
AI_CODEX_LOCK_SLOTS=1 run bash "$T_ROOT/bin/status.sh" --offline
assert_contains "$T_OUT" 'inferred: hardware ceiling' 'capacity contention is distinguished from resources'
assert_file "$AI_CODEX_LOCK/owner" 'stale lock records remain untouched'
assert_contains "$T_OUT" 'Lock records absent from process snapshot:' 'stale metadata is not reported as a running job'
TEST_RESOURCE_CPU=invalid TEST_RESOURCE_MEMORY=invalid TEST_RESOURCE_DISK=invalid STATUS_FAIL_PS=1 STATUS_FAIL_GIT=1 run bash "$T_ROOT/bin/status.sh" --offline
assert_rc 0 'failed optional probes do not prevent the snapshot'
assert_contains "$T_OUT" 'load unavailable; disk unavailable' 'missing resources are never healthy zeros'
assert_contains "$T_OUT" 'Worktrees: unavailable' 'an unreadable worktree registry is explicit'
assert_contains "$T_OUT" 'Process list unavailable' 'an unreadable process list is explicit'
STATUS_FAIL_DU=1 run bash "$T_ROOT/bin/status.sh" --offline
assert_contains "$T_OUT" 'unavailable linked trees' 'an incomplete size probe is explicit'

echo '== host reservations from other repositories and swap-only waits'
: >"$T_DIR/processes"
for i in {1000..1010}; do
	printf '%s 1 %s 00:10 /tools/codex /tools/codex exec\n' "$i" "$i" >>"$T_DIR/processes"
done
cat >>"$T_DIR/processes" <<DATA
800 1 800 05:00 /bin/bash /bin/bash /tools/bin/ai-codex.sh develop 1633 $BASIC_ROOT/topic-two /private/prompt
801 800 800 00:01 /bin/sleep sleep 10
9101 1 9101 00:01 /bin/bash /bin/bash /another/project/bin/worker
DATA
mkdir -p "$AI_CODEX_HOST_LOCK_ROOT/capacity"
printf 'pid=9101\nworktree=/another/repository\n' >"$AI_CODEX_HOST_LOCK_ROOT/capacity/owner"
run bash "$T_ROOT/bin/status.sh" --offline
assert_rc 0 'host reservations are read without changing them'
assert_contains "$T_OUT" 'hardware ceiling: 11 exec +1 pending/12' 'another repository consumes the final host slot'
assert_not_contains "$T_OUT" 'resource sampling/startup' 'host capacity never falls back to the generic reason'
printf 'pid=800\n' >"$AI_CODEX_HOST_LOCK_ROOT/capacity/owner"
TEST_RESOURCE_CPU='30 16' run bash "$T_ROOT/bin/status.sh" --offline
assert_contains "$T_OUT" 'inferred: load 30/16' 'an admitted waiter reports resource pressure instead of its own reservation'
assert_not_contains "$T_OUT" 'hardware ceiling' 'the waiter already owns its host capacity'
printf 'pid=9101\nworker_pgid=1000\n' >"$AI_CODEX_HOST_LOCK_ROOT/capacity/owner"
run bash "$T_ROOT/bin/status.sh" --offline
assert_not_contains "$T_OUT" 'hardware ceiling' 'a native worker and its reservation count only once'
printf 'pid=999999\nworker_pgid=9101\n' >"$AI_CODEX_HOST_LOCK_ROOT/capacity/owner"
run bash "$T_ROOT/bin/status.sh" --offline
assert_contains "$T_OUT" 'hardware ceiling: 11 exec +1 pending/12' 'an orphan worker group retains its reservation'
printf 'pid=999999\nworker_pgid=999999\n' >"$AI_CODEX_HOST_LOCK_ROOT/capacity/owner"
run bash "$T_ROOT/bin/status.sh" --offline
assert_not_contains "$T_OUT" 'hardware ceiling' 'a dead wrapper and worker group consume no capacity'
rm -rf "$AI_CODEX_HOST_LOCK_ROOT/capacity"
cat >"$T_DIR/processes" <<DATA
800 1 800 05:00 /bin/bash /bin/bash /tools/bin/ai-codex.sh develop 1633 $BASIC_ROOT/topic-two /private/prompt
801 800 800 00:01 /bin/sleep sleep 10
DATA
cat >"$T_DIR/swap-probes.sh" <<'SH'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
resource_probe_memory() { printf 'normal 33554432 %s\n' "$RESOURCE_TEST_CLOCK"; }
SH
BASH_ENV="$T_DIR/swap-probes.sh" run bash "$T_ROOT/bin/status.sh" --offline
assert_rc 0 'swap sampling never blocks status'
assert_contains "$T_OUT" 'inferred: swap growing' 'a swap-only waiter reports the sampled reason'
RESOURCE_GATE_DISABLED=1 TEST_RESOURCE_CPU='30 16' run bash "$T_ROOT/bin/status.sh" --offline
assert_rc 0 'status remains usable with the emergency switch'
assert_not_contains "$T_OUT" 'inferred: load' 'disabled admission does not report load as a wait reason'

echo '== API pagination, failures and one-screen overflow'
stub_api_init
fifty=''
for i in {1..50}; do fifty="${fifty:+$fifty,}{\"id\":$i,\"status\":\"success\"}"; done
stub_route GET '/actions/runs\?status=(in_progress|queued|waiting|pending|requested)&limit=50&page=1$' 200 "{\"total_count\":51,\"workflow_runs\":[$fifty]}"
stub_route GET '/actions/runs\?status=(in_progress|queued|waiting|pending|requested)&limit=50&page=2$' 200 '{"total_count":51,"workflow_runs":[{"id":51,"status":"in_progress"}]}'
stub_route GET '/actions/runs\?' 422 '{"message":"unsupported status filter"}'
fifty=''
for i in {1..50}; do fifty="${fifty:+$fifty,}{\"status\":\"completed\"}"; done
stub_route GET '/actions/runs/51/jobs\?limit=50&page=1$' 200 "{\"total_count\":51,\"jobs\":[$fifty]}"
stub_route GET '/actions/runs/51/jobs\?limit=50&page=2$' 200 '{"total_count":51,"jobs":[{"status":"in_progress","labels":["page-two"]}]}'
run bash "$T_ROOT/bin/status.sh"
assert_contains "$T_OUT" 'CI page-two: 1 running, 0 queued' 'active runs and jobs on later pages are counted'
stub_api_init
stub_route GET '/actions/runs\?' 403 '{"message":"api-error-canary status-credential-canary"}'
run bash "$T_ROOT/bin/status.sh"
assert_rc 0 'CI API failure leaves local status usable'
assert_contains "$T_OUT" 'CI queue: unavailable' 'CI failure cannot look like an empty queue'
assert_not_contains "$T_OUT" api-error-canary 'HTTP error bodies are not printed'
assert_not_contains "$T_ERR" status-credential-canary 'HTTP errors do not expose credentials'
GITEA_TOKEN='' run bash "$T_ROOT/bin/status.sh"
assert_contains "$T_OUT" 'export GITEA_TOKEN; no .env is read' 'missing credentials are explicit and never loaded from a file'
: >"$T_DIR/processes"
run bash "$T_ROOT/bin/status.sh" --offline
assert_contains "$T_OUT" 'No active Codex runs' 'idle status is explicit'
for i in {1000..1040}; do
	printf '%s 1 %s 00:10 /tools/codex /tools/codex exec\n' "$i" "$i" >>"$T_DIR/processes"
done
run bash "$T_ROOT/bin/status.sh" --offline
assert_contains "$T_OUT" '41 running' 'overflow totals include every run'
assert_contains "$T_OUT" 'more runs (included in totals)' 'overflow is summarized visibly'
assert_eq yes "$(awk 'END {print (NR <= 24 ? "yes" : "no")}' "$T_OUT")" 'output stays within one screen'
assert_eq yes "$(awk 'length > 100 {bad=1} END {print bad ? "no" : "yes"}' "$T_OUT")" 'output never wraps past the default width'
before=$(wc -l <"$STUB_API_DIR/requests.log")
run make -s -C "$T_ROOT" status ARGS=--offline
assert_rc 0 'make status invokes the status wrapper'
assert_contains "$T_OUT" 'Status | read-only snapshot' 'make status renders the snapshot'
assert_eq "$before" "$(wc -l <"$STUB_API_DIR/requests.log")" 'make status forwards offline mode'
finish
