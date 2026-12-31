#!/bin/bash
# Tests for `bin/ai-codex.sh develop`, topic locks and the hardware ceiling; no model is called.
. "$(dirname "$0")/lib.sh"

# A child can receive a signal before resetting its inherited EXIT trap. $$ still
# names the suite in a subshell; ask a fresh shell for its actual parent PID.
cleanup_suite() {
	[ "$(exec /bin/sh -c 'printf "%s" "$PPID"')" != "$$" ] || rm -rf "$T_DIR"
}
trap cleanup_suite EXIT

SCRIPT="$T_ROOT/bin/ai-codex.sh"
export AI_LOG_DIR="$T_DIR/log" AI_LOG_STATE_DIR="$T_DIR/state" CODEX_HOME="$T_DIR/codex-home" AI_ISSUE=463
export STUB_CODEX_DIR="$T_DIR/codex" AI_CODEX_TIMEOUT=30 AI_CODEX_WORK="$T_DIR/work" AI_CODEX_LOCK_POLL=1 AI_CODEX_LOCK_WAIT=3 AI_CODEX_LOCK_SLOTS=1
mkdir -p "$STUB_CODEX_DIR" "$CODEX_HOME"
printf '{"type":"thread.started","thread_id":"t1"}\n{"type":"item.completed","item":{"type":"agent_message","text":"done"}}\n' >"$STUB_CODEX_DIR/events.jsonl"
printf 'Changed README.md.\n' >"$STUB_CODEX_DIR/answer.txt"

MAIN="$(cd "$T_DIR" && pwd -P)/main"
git init -q "$MAIN"
git -C "$MAIN" config user.name test
git -C "$MAIN" config user.email test@example.invalid
printf '# Test\n' >"$MAIN/README.md"
printf '.cache/\n' >"$MAIN/.gitignore"
git -C "$MAIN" add -A
git -C "$MAIN" commit -q -m init
mkdir -p "$MAIN/.cache/worktrees"
git -C "$MAIN" worktree add -q -b feature/9-demo "$MAIN/.cache/worktrees/9"
WT="$MAIN/.cache/worktrees/9"
export BASIC_ROOT="$MAIN" AI_CODEX_LOCK_ROOT="$T_DIR/locks/topics" AI_CODEX_LOCK="$T_DIR/locks/codex.lock" AI_CODEX_REVIEW_LOCK="$T_DIR/locks/codex-review.lock"
unset AI_CODEX_LOCK_HELD
mkdir -p "$AI_CODEX_LOCK_ROOT"
topic_lock() { printf '%s/%s.lock\n' "$AI_CODEX_LOCK_ROOT" "$(printf '%s' "$1" | shasum -a 256 | cut -d ' ' -f 1)"; }
# Release only after the wrapper reaches the lock, independently of startup speed on CI.
release_after_wait() {
	local lock=$1 i=0
	while ! grep -qF -- "Waiting for the Codex lock $lock (" "$T_ERR"; do
		[ "$i" -lt 100 ] || return 1
		sleep 0.1
		i=$((i + 1))
	done
	rm -rf "$lock"
}
export STUB_LOCK
STUB_LOCK=$(topic_lock "$WT")
export GITEA_SERVER_TOKEN=tea-canary-0004 SOME_API_KEY=key-canary-0005 GITEA_ADMIN_TOKEN=admin-canary-0001 GITEA_TOKEN=claude-canary-0002 GITEA_TOKEN_CODEX=codex-canary-0003 GITEA_BOT_TOKEN=project-canary-0006
printf 'Append a line to README.md.\n' >"$T_DIR/task.md"

echo "== child cleanup cannot remove the suite fixtures"
# Reinstall the inherited handler explicitly so this regression needs no signal race.
cleanup_target="$T_DIR/cleanup"
mkdir "$cleanup_target"
printf 'fixture\n' >"$cleanup_target/fixture"
(T_DIR=$cleanup_target; trap cleanup_suite EXIT; exit 0)
assert_file "$cleanup_target/fixture" "a child EXIT trap preserves the suite fixtures"
T_DIR=$cleanup_target cleanup_suite
if [ -d "$cleanup_target" ]; then fail "the owning suite still cleans its fixtures"; else pass "the owning suite still cleans its fixtures"; fi

echo "== argument checks and the worktree guard"
run "$SCRIPT" develop
assert_rc 1 "develop without arguments prints the usage"
for issue in 0 09; do
	run "$SCRIPT" develop "$issue" "$WT" "$T_DIR/task.md"
	assert_rc 1 "develop rejects issue $issue"
	assert_contains "$T_ERR" 'positive issue number' 'invalid issue rejected before worktree lookup'
done
run "$SCRIPT" develop abc "$WT" "$T_DIR/task.md"
assert_rc 1 "a non-numeric issue is rejected"
run "$SCRIPT" develop 9 "$WT" "$T_DIR/missing.md"
assert_rc 1 "a missing prompt file is rejected"
run "$SCRIPT" develop 9 "$MAIN" "$T_DIR/task.md"
assert_rc 1 "the main copy itself is refused"
assert_contains "$T_ERR" "not a direct subdirectory" "the refusal names the rule"
mkdir -p "$T_DIR/elsewhere"
run "$SCRIPT" develop 9 "$T_DIR/elsewhere" "$T_DIR/task.md"
assert_rc 1 "a path outside .cache/worktrees is refused"
run "$SCRIPT" develop 9 "$WT/.." "$T_DIR/task.md"
assert_rc 1 "the worktrees folder itself (via ..) is refused"
mkdir -p "$WT/sub"
run "$SCRIPT" develop 9 "$WT/sub" "$T_DIR/task.md"
assert_rc 1 "a subfolder of a worktree is refused"
ln -s "$MAIN" "$MAIN/.cache/worktrees/link"
run "$SCRIPT" develop 9 "$MAIN/.cache/worktrees/link" "$T_DIR/task.md"
assert_rc 1 "a symlink under .cache/worktrees that leads to the main copy is refused"
rm "$MAIN/.cache/worktrees/link"
mkdir "$MAIN/.cache/worktrees/plain"
run "$SCRIPT" develop 9 "$MAIN/.cache/worktrees/plain" "$T_DIR/task.md"
assert_rc 1 "a plain folder that is no linked worktree is refused"
assert_contains "$T_ERR" "not a linked Git worktree" "the refusal says so"
run "$SCRIPT" develop 10 "$WT" "$T_DIR/task.md"
assert_rc 1 "a worktree whose branch belongs to another issue is refused"
assert_eq 0 "$(count_files "$STUB_CODEX_DIR" 'argv.log')" "no refusal started Codex"
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "no refusal took the lock"

echo "== develop: sandbox, environment, lock, journal"
printf 'README.md' >"$STUB_CODEX_DIR/write"
run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 "develop exits with 0"
assert_contains "$STUB_CODEX_DIR/argv.log" "--sandbox workspace-write" "write access is the workspace sandbox"
assert_contains "$STUB_CODEX_DIR/argv.log" "-C $WT" "Codex starts inside the worktree"
assert_contains "$STUB_CODEX_DIR/argv.log" "sandbox_workspace_write.network_access=false" "network is off"
assert_contains "$STUB_CODEX_DIR/argv.log" "writable_roots=[]" "configured extra writable roots are cleared"
assert_contains "$STUB_CODEX_DIR/argv.log" "exclude_slash_tmp=true" "/tmp is not an extra writable root"
assert_eq "" "$(cat "$STUB_CODEX_DIR/env.txt")" "Codex gets none of the GITEA_* tokens (including the project and legacy admin tokens)"
assert_contains "$STUB_CODEX_DIR/prompt.txt" "Do not run \`git commit\`" "the developer rules reach Codex"
assert_contains "$STUB_CODEX_DIR/prompt.txt" "Append a line to README.md." "the assignment reaches Codex"
assert_contains "$T_OUT" " M README.md" "the changed files of the worktree are listed"
assert_contains "$STUB_CODEX_DIR/lock-owner.txt" "role=develop" "the lock was held while Codex ran, with its role"
assert_contains "$STUB_CODEX_DIR/lock-owner.txt" "started=" "the lock owner file has the start time"
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "the topic lock is released after the run"
assert_eq 0 "$(count_files "${AI_CODEX_LOCK%/*}" 'codex.lock')" "the hardware slot is released after the run"
assert_eq "" "$(git -C "$MAIN" status --porcelain)" "the main copy stays untouched"
assert_eq 1 "$(grep -l 'role: develop' "$AI_LOG_DIR"/*/*/*/*.md | xargs grep -l 'event: prompt' | wc -l | tr -d ' ')" "the prompt is journaled with the role develop"
rm -f "$STUB_CODEX_DIR/write"
git -C "$WT" checkout -q -- README.md

echo "== the review lane uses its isolated root, also when invoked from a worktree"
rm -f "$STUB_CODEX_DIR/lock-owner.txt"
(
	STUB_LOCK="$AI_CODEX_REVIEW_LOCK" BASIC_ROOT="$WT" "$SCRIPT" review "$T_DIR/task.md" >"$T_OUT" 2>"$T_ERR"
)
assert_contains "$STUB_CODEX_DIR/lock-owner.txt" "role=review" "a run from the worktree held the review lane"
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and released it"
assert_eq 0 "$(count_files "$WT/.cache" 'codex-review.lock')" "no lock was created inside the worktree"

echo "== a second run waits and times out; it never breaks the lock"
sleep 60 &
HOLDER=$!
mkdir "$AI_CODEX_REVIEW_LOCK"
printf 'pid=%s\nstarted=2026-11-04T10:00:00Z\nrole=review\n' "$HOLDER" >"$AI_CODEX_REVIEW_LOCK/owner"
rm -f "$STUB_CODEX_DIR/argv.log"
run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 1 "a run against a held lock gives up after the time limit"
assert_contains "$T_ERR" "Waiting for the Codex lock" "it says that it waits and who holds the lock"
assert_contains "$T_ERR" "$AI_CODEX_REVIEW_LOCK" "the message names the lock"
assert_contains "$T_ERR" "not started" "it reports that Codex did not start"
assert_eq 0 "$(count_files "$STUB_CODEX_DIR" 'argv.log')" "Codex did not run"
assert_file "$AI_CODEX_REVIEW_LOCK/owner" "the foreign lock is untouched"

echo "== the wait ends when the holder lets go"
: >"$T_ERR"
release_after_wait "$AI_CODEX_REVIEW_LOCK" &
RELEASER=$!
STUB_CODEX_VERSION_DELAY=3 AI_CODEX_LOCK_WAIT=20 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 0 "the waiting run proceeds once the lock is gone"
assert_contains "$T_ERR" "Waiting for the Codex lock" "it waited visibly"
wait "$RELEASER"
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and released the lock afterwards"

echo "== dead owners self-heal, while manual locks stay intact"
kill "$HOLDER" 2>/dev/null
wait "$HOLDER" 2>/dev/null
mkdir "$AI_CODEX_REVIEW_LOCK"
printf 'pid=%s\nstarted=2026-11-04T10:00:00Z\nrole=review\n' "$HOLDER" >"$AI_CODEX_REVIEW_LOCK/owner"
run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 0 "a dead review owner is reclaimed and the run proceeds"
assert_contains "$T_ERR" "Reclaimed Codex lock $AI_CODEX_REVIEW_LOCK: owner PID $HOLDER" "one line names the reclaimed lock and dead owner"
assert_eq 1 "$(grep -c 'Reclaimed Codex lock' "$T_ERR")" "reclamation is logged once"
mkdir "$AI_CODEX_REVIEW_LOCK"
printf '463\n' >"$AI_CODEX_REVIEW_LOCK/owner"
run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 1 "a hand-made lock without PID is never broken"
AI_CODEX_LOCK_HELD=1 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 0 "AI_CODEX_LOCK_HELD=1 runs under a lock the caller holds"
assert_file "$AI_CODEX_REVIEW_LOCK/owner" "and leaves that lock in place"
rm -rf "$AI_CODEX_REVIEW_LOCK"

echo "== two different worktrees run in parallel; the same worktree waits"
git -C "$MAIN" worktree add -q -b feature/10-demo "$MAIN/.cache/worktrees/10"
WT2="$MAIN/.cache/worktrees/10"
unset AI_CODEX_LOCK_SLOTS
printf '30' >"$STUB_CODEX_DIR/sleep"
"$SCRIPT" develop 9 "$WT" "$T_DIR/task.md" >"$T_DIR/first.out" 2>"$T_DIR/first.err" &
DEV1=$!
i=0
while [ ! -f "$AI_CODEX_LOCK/owner" ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
"$SCRIPT" develop 10 "$WT2" "$T_DIR/task.md" >"$T_DIR/second.out" 2>"$T_DIR/second.err" &
DEV2=$!
i=0
while [ ! -f "$AI_CODEX_LOCK.2/owner" ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
assert_contains "$(topic_lock "$WT")/owner" "worktree=$WT" "the first topic holds its own lock"
assert_contains "$(topic_lock "$WT2")/owner" "worktree=$WT2" "the second topic holds a different lock concurrently"
assert_file "$AI_CODEX_LOCK.2/owner" "different topics share the optional hardware capacity"
AI_CODEX_LOCK_WAIT=2 run "$SCRIPT" develop 9 "$WT/." "$T_DIR/task.md"
assert_rc 1 "a second run in the canonical same worktree waits and times out"
assert_contains "$T_ERR" "Waiting for the Codex lock $(topic_lock "$WT")" "it waits for the topic"
assert_eq 0 "$(count_files "${AI_CODEX_LOCK%/*}" 'codex.lock.3')" "a waiting topic consumes no hardware slot"

echo "== a review proceeds independently; a second review waits"
"$SCRIPT" review "$T_DIR/task.md" >/dev/null 2>&1 &
REV1=$!
i=0
while [ ! -f "$AI_CODEX_REVIEW_LOCK/owner" ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
assert_contains "$AI_CODEX_REVIEW_LOCK/owner" "role=review" "a review proceeds alongside development"
AI_CODEX_LOCK_WAIT=2 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 1 "a second review waits and gives up"
assert_contains "$T_ERR" "Waiting for the Codex lock" "the review waits visibly"
kill -TERM "$REV1" "$DEV1" "$DEV2" 2>/dev/null
wait "$REV1" 2>/dev/null
wait "$DEV1" 2>/dev/null
wait "$DEV2" 2>/dev/null
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "both topic locks are released"
assert_eq 0 "$(count_files "${AI_CODEX_LOCK%/*}" 'codex.lock.2')" "the second hardware slot is released"
rm -f "$STUB_CODEX_DIR/sleep"

echo "== a same-worktree waiter proceeds after release, also for draft"
mkdir "$(topic_lock "$WT")"
printf 'pid=%s\nrole=develop\n' "$$" >"$(topic_lock "$WT")/owner"
: >"$T_ERR"
release_after_wait "$(topic_lock "$WT")" &
RELEASER=$!
BASIC_ROOT="$WT" STUB_CODEX_VERSION_DELAY=3 AI_CODEX_LOCK_WAIT=20 run "$SCRIPT" draft "$T_DIR/task.md"
assert_rc 0 "draft proceeds after the worktree holder releases its lock"
assert_contains "$T_ERR" "Waiting for the Codex lock $(topic_lock "$WT")" "draft uses the same topic identity as develop"
wait "$RELEASER"
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "the topic is released afterwards"

echo "== dead topic and hardware owners self-heal"
(trap - EXIT; exec sleep 60) &
HOLDER=$!
kill "$HOLDER" 2>/dev/null
wait "$HOLDER" 2>/dev/null
for lock in "$(topic_lock "$WT")" "$AI_CODEX_LOCK"; do
    mkdir "$lock"
    printf 'pid=%s\nrole=develop\n' "$HOLDER" >"$lock/owner"
done
run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 "development proceeds through dead topic and hardware owners"
assert_contains "$T_ERR" "Reclaimed Codex lock $(topic_lock "$WT")" "the dead topic is named"
assert_contains "$T_ERR" "Reclaimed Codex lock $AI_CODEX_LOCK:" "the dead hardware slot is named"
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "the healed topic is released"

echo "== the hardware ceiling defaults to 12, is overridable, and can be disabled"
lock_n() { if [ "$1" = 1 ]; then printf '%s\n' "$AI_CODEX_LOCK"; else printf '%s.%s\n' "$AI_CODEX_LOCK" "$1"; fi; }
for n in $(seq 1 16); do
    mkdir "$(lock_n "$n")"
    printf 'pid=%s\nrole=develop\n' "$$" >"$(lock_n "$n")/owner"
done
AI_CODEX_LOCK_WAIT=2 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 1 "the default hardware ceiling of 12 waits with 16 live holders"
assert_contains "$T_ERR" "Waiting for the Codex lock $AI_CODEX_LOCK" "the wait identifies hardware capacity"
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "ceiling timeout releases the topic"
AI_CODEX_LOCK_SLOTS=17 STUB_LOCK="$AI_CODEX_LOCK.17" run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 "a hardware ceiling above 16 is accepted"
assert_contains "$STUB_CODEX_DIR/lock-owner.txt" "role=develop" "the override acquires slot 17"
AI_CODEX_LOCK_SLOTS=0 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 "zero disables the hardware ceiling"
BASIC_ROOT="$WT" AI_CODEX_LOCK_SLOTS=0 run "$SCRIPT" draft "$T_DIR/task.md"
assert_rc 0 "draft also supports a disabled ceiling"
for n in $(seq 1 16); do rm -rf "$(lock_n "$n")"; done

echo "== a reduced hardware ceiling and malformed PID remain safe"
mkdir "$AI_CODEX_LOCK"
printf 'pid=%s\nrole=develop\n' "$$" >"$AI_CODEX_LOCK/owner"
AI_CODEX_LOCK_SLOTS=1 AI_CODEX_LOCK_WAIT=2 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 1 "a configured one-slot hardware ceiling waits"
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "the topic is released after a hardware wait timeout"
rm -rf "$AI_CODEX_LOCK"
mkdir "$(topic_lock "$WT")"
printf 'pid=invalid\n' >"$(topic_lock "$WT")/owner"
run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 1 "an invalid owner PID is not treated as dead"
assert_file "$(topic_lock "$WT")/owner" "the unknown owner remains intact"
RESOURCE_GATE_DISABLED=1 AI_CODEX_LOCK_WAIT=0 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 1 'the resource brake retains worktree exclusivity'
AI_CODEX_LOCK_HELD=1 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 "the caller may explicitly hold all locks"
assert_file "$(topic_lock "$WT")/owner" "caller-owned locks remain intact"
rm -rf "$(topic_lock "$WT")"

echo '== the resource brake bypasses optional capacity and resource admission'
mkdir "$AI_CODEX_LOCK"
printf 'pid=%s\nrole=develop\n' "$$" >"$AI_CODEX_LOCK/owner"
RESOURCE_GATE_DISABLED=1 RESOURCE_GATE_POLL=invalid AI_CODEX_LOCK_SLOTS=invalid TEST_RESOURCE_CPU='30 16' TEST_RESOURCE_CODEX=99 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 'the emergency switch launches Codex despite overload and occupied capacity'
assert_file "$AI_CODEX_LOCK/owner" 'the brake leaves another run capacity reservation intact'
assert_not_contains "$T_ERR" 'resource gate' 'disabled admission never probes or validates thresholds'
rm -rf "$AI_CODEX_LOCK"

echo "== machine-wide processes include other projects and cannot start a thirteenth run"
rm -f "$STUB_CODEX_DIR/argv.log"
TEST_RESOURCE_CODEX=12 RESOURCE_GATE_MAX_WAIT=0 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 1 "the cross-project process ceiling blocks development"
assert_contains "$T_ERR" "codex exec processes 12/12" "the reason identifies the machine-wide ceiling"
assert_eq 0 "$(count_files "$STUB_CODEX_DIR" 'argv.log')" "the ceiling never starts Codex"
assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" "the process ceiling releases the topic lock"
TEST_RESOURCE_CODEX=12 AI_CODEX_LOCK_SLOTS=13 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 "an explicit emergency override admits another project"
TEST_RESOURCE_CODEX=12 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 0 "the development process ceiling does not consume the review lane"
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 1 "reviews still observe machine resource pressure"

echo "== unavailable host process probes warn and preserve reservations"
probe_capacity="$T_DIR/probe-capacity"
for problem in missing failed empty malformed group truncated; do
	probe_status=0
	probe_output='900000 /other/codex /other/codex exec task'
	case "$problem" in
	missing) probe_status=127 ;;
	failed) probe_status=1 ;;
	empty) probe_output='' ;;
	malformed) probe_output='unexpected process output' ;;
	group) probe_output='invalid /other/codex /other/codex exec task' ;;
	truncated) probe_output='900000 codex' ;;
	esac
	TEST_HOST_PS_OUTPUT="$probe_output" TEST_HOST_PS_STATUS=$probe_status run python3 "$T_ROOT/bin/lib/codex-lock.py" acquire "$probe_capacity" 1 develop "$WT" "$$" host
	assert_rc 0 "a $problem host process probe still reserves capacity"
	assert_file "$probe_capacity/owner" 'admitted work retains its host reservation'
	assert_contains "$T_ERR" 'WARNING: resource gate codex host process probe unavailable or invalid' 'the unavailable probe is visible'
	assert_eq 1 "$(wc -l <"$T_ERR" | tr -d ' ')" 'the probe emits one warning line without process arguments'
	TEST_HOST_PS_OUTPUT="$probe_output" TEST_HOST_PS_STATUS=$probe_status run python3 "$T_ROOT/bin/lib/codex-lock.py" acquire "$probe_capacity" 1 develop "$WT2" "$$" host
	assert_rc 2 'an unavailable probe cannot bypass a live host reservation'
	rm -rf "$probe_capacity"
done

echo "== SIGKILL of the wrapper cannot release a surviving worker or its tools"
printf '60' >"$STUB_CODEX_DIR/sleep"
: >"$STUB_CODEX_DIR/child"
rm -f "$STUB_CODEX_DIR/pid.txt" "$STUB_CODEX_DIR/child.txt"
"$SCRIPT" develop 9 "$WT" "$T_DIR/task.md" >"$T_DIR/killed.out" 2>"$T_DIR/killed.err" &
RUNNER=$!
i=0
while [ ! -s "$STUB_CODEX_DIR/child.txt" ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
WORKER=$(cat "$STUB_CODEX_DIR/pid.txt")
kill -KILL "$RUNNER"
wait "$RUNNER" 2>/dev/null
if kill -0 "$WORKER" 2>/dev/null; then pass 'the worker survives wrapper SIGKILL'; else fail 'the worker survives wrapper SIGKILL'; fi
AI_CODEX_LOCK_WAIT=1 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 1 'a replacement cannot overlap the surviving worker'
assert_contains "$(topic_lock "$WT")/owner" "worker_pgid=$WORKER" 'worker identity was published before model startup'
kill -KILL "$WORKER"
AI_CODEX_LOCK_WAIT=1 run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 1 'a replacement cannot overlap tools left after worker death'
kill -KILL -- "-$WORKER" 2>/dev/null
i=0
while kill -0 -- "-$WORKER" 2>/dev/null && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
rm -f "$STUB_CODEX_DIR/sleep" "$STUB_CODEX_DIR/child"
run "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 'a replacement reclaims the lock after the complete worker group exits'

echo "== independent repository roots share host admission and pending reservations"
mkdir -p "$T_DIR/host-probe" "$T_DIR/worker-one" "$T_DIR/worker-two"
cat >"$T_DIR/host-probe/ps" <<'SH'
#!/bin/bash
if [ "$*" = '-axo pgid=,comm=,args=' ]; then
	for n in {1..11}; do printf '%s /other/codex /other/codex exec task\n' "$((900000 + n))"; done
else
	exec /bin/ps "$@"
fi
SH
chmod +x "$T_DIR/host-probe/ps"
for worker in worker-one worker-two; do
	cp "$STUB_CODEX_DIR/events.jsonl" "$STUB_CODEX_DIR/answer.txt" "$T_DIR/$worker/"
	printf '30' >"$T_DIR/$worker/sleep"
done
PATH="$T_DIR/host-probe:$PATH" BASIC_ROOT="$WT" STUB_CODEX_DIR="$T_DIR/worker-one" AI_CODEX_LOCK_ROOT="$T_DIR/repo-one/topics" AI_CODEX_LOCK="$T_DIR/repo-one/capacity" AI_CODEX_WORK="$T_DIR/work-one" AI_CODEX_LOCK_WAIT=2 TEST_RESOURCE_CODEX=11 \
	"$SCRIPT" draft "$T_DIR/task.md" >"$T_DIR/host-one.out" 2>"$T_DIR/host-one.err" &
FIRST=$!
PATH="$T_DIR/host-probe:$PATH" BASIC_ROOT="$WT2" STUB_CODEX_DIR="$T_DIR/worker-two" AI_CODEX_LOCK_ROOT="$T_DIR/repo-two/topics" AI_CODEX_LOCK="$T_DIR/repo-two/capacity" AI_CODEX_WORK="$T_DIR/work-two" AI_CODEX_LOCK_WAIT=2 TEST_RESOURCE_CODEX=11 \
	"$SCRIPT" draft "$T_DIR/task.md" >"$T_DIR/host-two.out" 2>"$T_DIR/host-two.err" &
SECOND=$!
i=0
while ! grep -q 'still held after 2 s' "$T_DIR"/host-{one,two}.err && [ "$i" -lt 150 ]; do sleep 0.1; i=$((i + 1)); done
starts=$(($(count_files "$T_DIR/worker-one" argv.log) + $(count_files "$T_DIR/worker-two" argv.log)))
assert_eq 1 "$starts" 'eleven existing executions and concurrent independent starters admit only one worker'
cat "$T_DIR/host-one.err" "$T_DIR/host-two.err" >"$T_DIR/host-waits"
assert_contains "$T_DIR/host-waits" "Waiting for the Codex lock $AI_CODEX_HOST_LOCK_ROOT/capacity" 'the second repository waits on the shared host reservation'
kill -TERM "$FIRST" "$SECOND" 2>/dev/null
wait "$FIRST" 2>/dev/null
wait "$SECOND" 2>/dev/null
assert_eq 0 "$(count_files "$AI_CODEX_HOST_LOCK_ROOT" 'capacity')" 'normal cleanup releases the host reservation'

echo "== the lock is released on every exit path"
STUB_CODEX_EXIT=1 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 1 "a failing Codex run ends with an error"
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and releases the lock"
printf '30' >"$STUB_CODEX_DIR/sleep"
AI_CODEX_TIMEOUT=2 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 1 "a run beyond the time limit ends with an error"
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and releases the lock"
"$SCRIPT" review "$T_DIR/task.md" >/dev/null 2>&1 &
RUNNER=$!
i=0
while [ ! -f "$AI_CODEX_REVIEW_LOCK/owner" ] && [ "$i" -lt 100 ]; do
	sleep 0.1
	i=$((i + 1))
done
assert_file "$AI_CODEX_REVIEW_LOCK/owner" "a running Codex holds the lock"
kill -TERM "$RUNNER"
wait "$RUNNER" 2>/dev/null
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "SIGTERM of the wrapper releases the lock"

echo "== SIGTERM during acquisition releases every already published lock"
mkdir -p "$T_DIR/acquire-probe"
export LOCK_TEST_PYTHON LOCK_TEST_TARGET LOCK_TEST_PUBLISHED="$T_DIR/acquired" LOCK_TEST_RELEASE="$T_DIR/release"
LOCK_TEST_PYTHON=$(python3 -c 'import sys; print(sys.executable)')
cat >"$T_DIR/acquire-probe/python3" <<'SH'
#!/bin/bash
if [ "${2:-}" = acquire ] && [ "${3:-}" = "$LOCK_TEST_TARGET" ]; then
	"$LOCK_TEST_PYTHON" "$@"
	rc=$?
	[ "$rc" = 0 ] || exit "$rc"
	: >"$LOCK_TEST_PUBLISHED"
	for ((i = 0; i < 100; i++)); do
		[ ! -f "$LOCK_TEST_RELEASE" ] || exit 0
		sleep 0.1
	done
	exit 1
fi
exec "$LOCK_TEST_PYTHON" "$@"
SH
chmod +x "$T_DIR/acquire-probe/python3"
for lane in review topic capacity host; do
	case "$lane" in
	review) LOCK_TEST_TARGET=$AI_CODEX_REVIEW_LOCK ;;
	topic) LOCK_TEST_TARGET=$(topic_lock "$WT") ;;
	capacity) LOCK_TEST_TARGET=$AI_CODEX_LOCK ;;
	host) LOCK_TEST_TARGET=$AI_CODEX_HOST_LOCK_ROOT/capacity ;;
	esac
	rm -f "$LOCK_TEST_PUBLISHED" "$LOCK_TEST_RELEASE" "$STUB_CODEX_DIR/argv.log"
	if [ "$lane" = review ]; then
		PATH="$T_DIR/acquire-probe:$PATH" "$SCRIPT" review "$T_DIR/task.md" >"$T_OUT" 2>"$T_ERR" &
	else
		PATH="$T_DIR/acquire-probe:$PATH" "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md" >"$T_OUT" 2>"$T_ERR" &
	fi
	RUNNER=$!
	i=0
	while [ ! -f "$LOCK_TEST_PUBLISHED" ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
	assert_file "$LOCK_TEST_PUBLISHED" "$lane acquisition reached the publication window"
	kill -TERM "$RUNNER"
	: >"$LOCK_TEST_RELEASE"
	wait "$RUNNER"
	assert_eq 143 "$?" "$lane acquisition preserves the termination status"
	assert_eq 0 "$(count_files "$STUB_CODEX_DIR" argv.log)" 'interrupted acquisition starts no worker'
	assert_eq 0 "$(count_files "$AI_CODEX_LOCK_ROOT" '*.lock')" 'the topic lock is released'
	assert_eq 0 "$(count_files "${AI_CODEX_LOCK%/*}" codex.lock)" 'the hardware slot is released'
	assert_eq 0 "$(count_files "$AI_CODEX_HOST_LOCK_ROOT" capacity)" 'the host reservation is released'
	assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" codex-review.lock)" 'the review lock is released'
done

echo "== the lock outlives a Codex that ignores SIGTERM"
: >"$STUB_CODEX_DIR/ignore-term"
rm -f "$STUB_CODEX_DIR/pid.txt"
AI_CODEX_KILL_GRACE=2 "$SCRIPT" review "$T_DIR/task.md" >/dev/null 2>&1 &
RUNNER=$!
i=0
while [ ! -s "$STUB_CODEX_DIR/pid.txt" ] && [ "$i" -lt 100 ]; do
	sleep 0.1
	i=$((i + 1))
done
kill -TERM "$RUNNER"
wait "$RUNNER" 2>/dev/null
if kill -0 "$(cat "$STUB_CODEX_DIR/pid.txt")" 2>/dev/null; then fail "Codex is gone when the lock is released"; else pass "Codex is gone when the lock is released"; fi
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and the lock is released"
rm -f "$STUB_CODEX_DIR/sleep" "$STUB_CODEX_DIR/ignore-term"

echo "== a Codex that ignores SIGTERM is killed at the time limit"
: >"$STUB_CODEX_DIR/ignore-term"
printf '60' >"$STUB_CODEX_DIR/sleep"
start=$(date +%s)
AI_CODEX_TIMEOUT=2 AI_CODEX_KILL_GRACE=2 run "$SCRIPT" review "$T_DIR/task.md"
elapsed=$(($(date +%s) - start))
assert_rc 1 "the run ends with an error"
if [ "$elapsed" -lt 30 ]; then pass "bounded (${elapsed}s)"; else fail "bounded" "${elapsed}s"; fi
if kill -0 "$(cat "$STUB_CODEX_DIR/pid.txt")" 2>/dev/null; then fail "the process is gone"; else pass "the process is gone"; fi
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and the lock is released"
rm -f "$STUB_CODEX_DIR/sleep" "$STUB_CODEX_DIR/ignore-term"

echo "== tool processes of Codex do not outlive the run"
: >"$STUB_CODEX_DIR/ignore-term"
: >"$STUB_CODEX_DIR/child"
printf '60' >"$STUB_CODEX_DIR/sleep"
rm -f "$STUB_CODEX_DIR/child.txt"
AI_CODEX_TIMEOUT=2 AI_CODEX_KILL_GRACE=2 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 1 "the time limit ends the run"
if kill -0 "$(cat "$STUB_CODEX_DIR/child.txt")" 2>/dev/null; then fail "the child of Codex is gone after the time limit"; else pass "the child of Codex is gone after the time limit"; fi
rm -f "$STUB_CODEX_DIR/child.txt"
"$SCRIPT" review "$T_DIR/task.md" >/dev/null 2>&1 &
RUNNER=$!
i=0
while [ ! -s "$STUB_CODEX_DIR/child.txt" ] && [ "$i" -lt 100 ]; do
	sleep 0.1
	i=$((i + 1))
done
AI_CODEX_KILL_GRACE=2 kill -TERM "$RUNNER"
wait "$RUNNER" 2>/dev/null
if kill -0 "$(cat "$STUB_CODEX_DIR/child.txt")" 2>/dev/null; then fail "the child of Codex is gone after SIGTERM of the wrapper"; else pass "the child of Codex is gone after SIGTERM of the wrapper"; fi
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and the lock is released"
rm -f "$STUB_CODEX_DIR/sleep" "$STUB_CODEX_DIR/ignore-term" "$STUB_CODEX_DIR/child"

echo "== a tool process left behind by a normally exiting Codex is ended before the lock is released"
: >"$STUB_CODEX_DIR/child"
rm -f "$STUB_CODEX_DIR/child.txt"
AI_CODEX_KILL_GRACE=2 run "$SCRIPT" review "$T_DIR/task.md"
assert_rc 0 "the run itself ends normally"
if kill -0 "$(cat "$STUB_CODEX_DIR/child.txt")" 2>/dev/null; then fail "the grandchild is gone after a normal exit"; else pass "the grandchild is gone after a normal exit"; fi
assert_eq 0 "$(count_files "${AI_CODEX_REVIEW_LOCK%/*}" 'codex-review.lock')" "and the lock is released"
rm -f "$STUB_CODEX_DIR/child"

echo "== develop from the main copy without AI_ISSUE journals the issue of the worktree"
rm -rf "$AI_LOG_DIR" "$AI_LOG_STATE_DIR"
(cd "$MAIN" && unset AI_ISSUE && "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md" >/dev/null 2>&1)
assert_eq 2 "$(grep -l 'issue: 9' "$AI_LOG_DIR"/*/*/*/*.md 2>/dev/null | wc -l | tr -d ' ')" "prompt and answer entries carry issue 9"

rm -rf "$AI_LOG_DIR" "$AI_LOG_STATE_DIR"
(cd "$MAIN" && AI_ISSUE=463 "$SCRIPT" develop 9 "$WT" "$T_DIR/task.md" >/dev/null 2>&1)
assert_eq 2 "$(grep -l '^issue: 9$' "$AI_LOG_DIR"/*/*/*/*.md 2>/dev/null | wc -l | tr -d ' ')" "a parent issue never overrides the development assignment"

echo "== develop first ensures the Graphify index of the worktree with the wrapper of the script copy (#517)"
COPY="$T_DIR/copy"
git init -q "$COPY"
mkdir -p "$COPY/.agents"
cp -R "$T_ROOT/bin" "$COPY/bin"
cp -R "$T_ROOT/.agents/codex" "$COPY/.agents/codex"
printf '#!/bin/bash\nprintf "%%s\\n" "$*" >>"%s"\n' "$T_DIR/graphify-calls" >"$COPY/bin/graphify.sh"
mkdir -p "$WT/bin/lib"
: >"$WT/bin/lib/graphify.py"
run "$COPY/bin/ai-codex.sh" develop 9 "$WT" "$T_DIR/task.md"
assert_rc 0 "develop runs with the index step"
assert_eq "$(cat "$T_DIR/graphify-calls" 2>/dev/null)" "ensure --root $WT" "the index of the worktree is ensured once"
run env BASIC_GRAPHIFY=0 "$COPY/bin/ai-codex.sh" develop 9 "$WT" "$T_DIR/task.md"
assert_eq "$(wc -l <"$T_DIR/graphify-calls" | tr -d ' ')" 1 "BASIC_GRAPHIFY=0 skips it"
rm -rf "$WT/bin"

finish
