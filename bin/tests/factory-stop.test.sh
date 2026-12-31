#!/bin/bash
# Real wrappers, fixture-owned model, relay and publication markers.
. "$(dirname "$0")/flow-fixture.sh"
setup_flow
bin=$BASIC_ROOT/bin
stop=$bin/factory-stop.sh
decoy=$T_DIR/decoy
git init -q "$decoy" || exit 1
cp "$T_ROOT/bin/"{ai-agy-review.sh,ai-codex.sh,ai-crew.py,ai-images,ai-ollama.sh,local-agent-dispatch.sh,supervisor-wake.sh} "$bin/"
cp "$T_ROOT/bin/lib/"{codex-lock.py,resource-gate.sh,ollama_client.py,local-pr-review.py,local-review-transport.py,supervisor-state.sh} "$bin/lib/"
mkdir -p "$BASIC_ROOT/.agents/codex" "$BASIC_ROOT/.agents/ollama"
echo review >"$BASIC_ROOT/.agents/codex/review.md"
echo draft >"$BASIC_ROOT/.agents/codex/draft.md"
echo review >"$BASIC_ROOT/.agents/ollama/review-doc.md"
export HOME=$T_DIR AI_LOG_DIR=$T_DIR/log AI_LOG_STATE_DIR=$T_DIR/journal AI_ISSUE=2294
export SUPERVISOR_DATA=$T_DIR/data SUPERVISOR_SESSION_NAME=fixture
export AI_CODEX_REVIEW_LOCK=$T_DIR/lane AI_CODEX_LOCK_WAIT=10 AI_CODEX_LOCK_POLL=1
export AI_OLLAMA_LOCK=$T_DIR/ollama AI_OLLAMA_LOCK_WAIT=5 PYTHONDONTWRITEBYTECODE=1
export EFFECT=$T_DIR/effect PYTHONPATH=$bin/lib CODEX_BIN=$BASIC_ROOT/fakes/model AI_MFLUX_BIN=$BASIC_ROOT/fakes/model
unset AI_CODEX_LOCK_HELD AI_OLLAMA_LOCK_HELD
for tool in model curl ssh; do
	printf '%s\n' '#!/bin/bash' '[ "$1" != --version ] || exit 0' 'touch "$EFFECT"' 'exit 1' >"$BASIC_ROOT/fakes/$tool"
	chmod +x "$BASIC_ROOT/fakes/$tool"
done
printf 'job\t2294\n' >"$T_DIR/map"
echo prompt >"$T_DIR/task"
printf 'APPROVED\nBlocker IDs: none\n' >"$T_DIR/verdict"
state=$SUPERVISOR_DATA/state
mkdir -p "$state"
echo 0 >"$state/wake.cursor"
echo idle >"$state/events.log"
cd "$decoy" || exit 1
run "$stop" check
assert_rc 0 'clear checkout starts enabled'
run "$stop" on
assert_rc 1 'reason required'
"$stop" on "$(printf '%0200d' 0)hidden" || exit 1
run "$stop" check
assert_rc 7 'long reason still stops'
assert_not_contains "$T_ERR" hidden 'reason limited to 200 printable characters'
"$stop" on $'freeze\nsecond' || exit 1
run "$stop" status
assert_contains "$T_OUT" freeze 'status explains the stop'
run "$stop" check
assert_rc 7 'check refuses'
assert_eq 1 "$(wc -l <"$T_ERR" | tr -d ' ')" 'one diagnostic'
assert_not_contains "$T_ERR" second 'only first line'

refused() {
	local entry=$1 mode
	shift
	for mode in normal broken diverted; do
		case "$mode" in
		normal) run "$@" ;;
		broken) run env AI_REVIEW_FALLBACK=bad AI_IMAGES_STEPS=bad OLLAMA_BASE_URL=bad AI_CODEX_LOCK_WAIT=bad \
			SUPERVISOR_SESSION_NAME= AI_REVIEW_LOCAL_BASE_URL=bad AI_PARENT_REQUEST=/bad CODEX_HOME=/missing "$@" ;;
		diverted) run env GIT_DIR="$decoy/.git" GIT_COMMON_DIR="$decoy/.git" GIT_WORK_TREE="$decoy" \
			BASIC_ROOT="$decoy" CDPATH="$decoy" HOME="$decoy" "$@" ;;
		esac
		assert_rc 7 "$entry ($mode)"
		if [ -e "$EFFECT" ] || [ -s "$BASIC_ROOT/model.calls" ] || grep -q '^POST ' "$BASIC_ROOT/api.calls" ||
			[ -d "$AI_LOG_DIR" ] || [ -e "$AI_CODEX_REVIEW_LOCK" ]; then fail "$entry started work"; fi
	done
	echo "bin/$entry" >>"$T_DIR/executed"
}
refused ai-codex.sh "$bin/ai-codex.sh" review "$T_DIR/task"
mkdir "$T_DIR/work"
echo '{"authors":[]}' >"$T_DIR/authors"
echo prompt >"$T_DIR/work/prompt.md"
refused lib/independent-review.py python3 "$bin/lib/independent-review.py" "$T_DIR/work" "$CODEX_HOME" "$T_DIR/authors"
[ ! -e "$T_DIR/work/home" ] || fail 'created reviewer state'
refused review-independent.sh "$bin/review-independent.sh" 5 fallback claude-unavailable
refused ai-claude-review.sh "$bin/ai-claude-review.sh" review-pr 5 "$SHA" APPROVED "$T_DIR/verdict"
refused ai-agy-review.sh "$bin/ai-agy-review.sh" review-pr 5 "$SHA" APPROVED "$T_DIR/verdict"
refused local-agent-dispatch.sh "$bin/local-agent-dispatch.sh" "$CODEX_BIN" "$T_DIR/results" "$T_DIR/map" job
printf '{"issue":2294,"head":"%s"}' "$SHA" >"$T_DIR/local-input.json"
export AI_REVIEW_LOCAL_MODEL=fixture AI_REVIEW_LOCAL_SSH=fixture AI_REVIEW_LOCAL_BASE_URL=https://localhost:9000/v1
refused lib/local-pr-review.py python3 "$bin/lib/local-pr-review.py" "$T_DIR" "$T_DIR/authors" 2294 5
refused ai-ollama.sh "$bin/ai-ollama.sh" review-doc "$T_DIR/task"
refused ai-crew.py python3 "$bin/ai-crew.py" 2294 "$T_DIR/task"
refused ai-images python3 "$bin/ai-images" --list
refused supervisor-wake.sh "$bin/supervisor-wake.sh"
assert_eq 0 "$(cat "$state/wake.cursor")" 'idle cursor unchanged'
echo 'now ESCALATE-WAKE key | 1' >>"$state/events.log"
run "$bin/supervisor-wake.sh"
assert_rc 7 'pending wake refused'
assert_eq 0 "$(cat "$state/wake.cursor")" 'pending cursor unchanged'

# No sockets even if a guard regresses.
cat >"$T_DIR/client.py" <<'PY'
import json, os, sys, urllib.request
from pathlib import Path
from unittest.mock import patch
import ollama_client as client

with patch.object(urllib.request.OpenerDirector, "open") as send:
    send.return_value.__enter__.return_value.read.return_value = b"{}"
    try:
        if sys.argv[1] == "unload":
            client.unload("fixture")
            send.assert_called_once()
            req = send.call_args.args[0]
            assert req.full_url == "http://localhost:11434/api/generate" and req.get_method() == "POST"
            assert json.loads(req.data) == {"model": "fixture", "keep_alive": 0, "stream": False}
        else:
            client.call("/api/ps" if sys.argv[1] == "read" else "/api/chat", None if sys.argv[1] == "read" else {})
    finally:
        if send.called and sys.argv[1] != "unload":
            Path(os.environ["EFFECT"]).touch()
PY
export OLLAMA_BASE_URL=http://localhost:11434
refused lib/ollama_client.py python3 "$T_DIR/client.py" read
run python3 "$T_DIR/client.py" write
assert_rc 7 'empty POST also refused'
run python3 "$T_DIR/client.py" unload
assert_rc 0 'fixed unload while stopped'

# The observer needs its fake API even when project variables point to a decoy.
cp -R "$bin" "$decoy/bin"
cp "$BASIC_ROOT"/{api,*.json} "$decoy/"
refused review-dispatch.sh "$bin/review-dispatch.sh" once
assert_eq '' "$(cat "$decoy/model.calls" 2>/dev/null)" 'no diverted reviewer'
assert_not_contains "$decoy/api.calls" 'POST ' 'no diverted publication'
assert_eq 13 "$(sort -u "$T_DIR/executed" | wc -l | tr -d ' ')" 'thirteen distinct entry points'
assert_eq "$(sort "$T_DIR/executed")" "$(sort "$T_ROOT/bin/lib/factory-stop-entry-points.txt")" 'manifest matches executions'

git -C "$BASIC_ROOT" worktree add -q --orphan "$T_DIR/linked" || exit 1
mkdir "$T_DIR/linked/bin" "$T_DIR/missing"
cp "$stop" "$T_DIR/linked/bin/"
cp "$stop" "$T_DIR/missing/"
run "$T_DIR/linked/bin/factory-stop.sh" check
assert_rc 7 'linked worktree shares freeze'
run "$T_DIR/missing/factory-stop.sh" check
assert_rc 7 'no metadata refuses even inside another checkout'
"$stop" off || exit 1
run "$T_DIR/linked/bin/factory-stop.sh" check
assert_rc 0 'linked worktree sees off'
run "$bin/supervisor-wake.sh"
assert_rc 0 'wake replay'
assert_eq 'claude ' "$(cat "$BASIC_ROOT/model.calls")" 'one relay after off'

# Resume a sleeping watch with a new event and an active stop.
cat >"$BASIC_ROOT/fakes/sleep" <<'WATCH'
#!/bin/bash
echo 'now ESCALATE-WAKE late | 1' >>"$SUPERVISOR_DATA/state/events.log"
"$BASIC_ROOT/bin/factory-stop.sh" on watching
if [ -f "$HOME/slept" ]; then kill -TERM "$PPID"; fi
touch "$HOME/slept"
WATCH
chmod +x "$BASIC_ROOT/fakes/sleep"
run "$bin/supervisor-wake.sh" --watch
assert_file "$HOME/slept" 'watch reached its sleep'
assert_rc 7 'watch stops after sleep'
assert_eq 3 "$(cat "$state/wake.cursor")" 'wake during sleep remains pending'
assert_eq 'claude ' "$(cat "$BASIC_ROOT/model.calls")" 'watch sent no new relay'
rm -f "$BASIC_ROOT/fakes/sleep"
"$stop" off || exit 1

# Freeze at the last API read of a Claude publication, after round bookkeeping.
commit_model codex-bot
rm -f "$BASIC_ROOT/read-head"
cat >>"$bin/lib/common.sh" <<'API'
gitea_api() {
	if [ "$1 $2" = "GET /repos/test/basic/pulls/5" ] && [ -f "$BASIC_ROOT/read-head" ]; then
		"$BASIC_ROOT/bin/factory-stop.sh" on publishing
	fi
	"$BASIC_ROOT/api" "$@"
}
API
run "$bin/ai-claude-review.sh" review-pr 5 "$SHA" APPROVED "$T_DIR/verdict"
assert_rc 7 'stop during Claude preparation'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' 'no formal verdict'
"$stop" off || exit 1

# Pause after the dispatch journal has acknowledged its prompt.
cat >>"$bin/lib/journal.sh" <<'JOURNAL'
journal_write() {
	JOURNAL_FILE=ai-log/fixture.md
	"$BASIC_ROOT/bin/factory-stop.sh" on journal
}
JOURNAL
run "$bin/local-agent-dispatch.sh" "$CODEX_BIN" "$T_DIR/results" "$T_DIR/map" job
assert_rc 7 'stop after prompt journal'
[ ! -e "$EFFECT" ] || fail 'runner started after journalling'
"$stop" off || exit 1

# The lock holder is released only after the actual waiter reports contention.
wait_stop() {
	local pattern=$1 lock=$2 pid i
	shift 2
	mkdir -m 700 "$lock"
	printf 'pid=%s\n' "$$" >"$lock/owner"
	"$@" >"$T_OUT" 2>"$T_ERR" &
	pid=$!
	for ((i=0; i<150; i++)); do
		grep -q "$pattern" "$T_ERR" && break
		kill -0 "$pid" 2>/dev/null || break
		sleep 0.1
	done
	assert_contains "$T_ERR" "$pattern" 'wait acknowledged'
	"$stop" on waiting || exit 1
	rm -f "$lock/owner"
	rmdir "$lock"
	wait "$pid"
	T_RC=$?
	assert_rc 7 "refusal after $pattern"
	[ ! -e "$EFFECT" ] || fail 'launched after wait'
	"$stop" off || exit 1
}
wait_stop 'Waiting for the Codex lock' "$AI_CODEX_REVIEW_LOCK" "$bin/ai-codex.sh" review "$T_DIR/task"
echo '[{"name":"fixture"}]' >"$BASIC_ROOT/plan.json"
printf '## STYLE SUFFIX\n```\nfixture\n```\n' >"$BASIC_ROOT/brief.md"
wait_stop 'Waiting for the Ollama lock' "$AI_OLLAMA_LOCK" python3 "$bin/ai-images" --keep-models \
	--plan "$BASIC_ROOT/plan.json" --brief "$BASIC_ROOT/brief.md" --out "$BASIC_ROOT/out"
# A deterministic overload is lifted only after the gate starts polling.
cp "$BASH_ENV" "$T_DIR/probes"
cat >>"$T_DIR/probes" <<'PROBES'
resource_probe_cpu() {
	if [ "$step" = "$BOUNDARY" ] && [ ! -e "$HOME/admitted" ]; then echo '100 1'; else echo '0 16'; fi
}
resource_gate_sleep() {
	[ "$1" = "$RESOURCE_GATE_POLL" ] || return 0
	touch "$HOME/admitted"
	"$BASIC_ROOT/bin/factory-stop.sh" on admission
}
PROBES
for gate in 'Codex startup' 'Codex review' 'Codex draft after host admission'; do
	rm -f "$HOME/admitted"
	role=review
	if [ "$gate" = 'Codex draft after host admission' ]; then role=draft; fi
	BASH_ENV=$T_DIR/probes BOUNDARY=$gate RESOURCE_GATE_SWAP_SAMPLE=1 RESOURCE_GATE_POLL=10 AI_CODEX_LOCK_SLOTS=3 \
		run "$bin/ai-codex.sh" "$role" "$T_DIR/task"
	assert_contains "$T_ERR" 'waiting for resources:' "acknowledged $gate"
	assert_rc 7 "stop at $gate"
	[ ! -e "$EFFECT" ] || fail 'model after resource wait'
	"$stop" off || exit 1
done

# The GPU transport acknowledges the endpoint before releasing the waiting reader.
cat >"$BASIC_ROOT/fakes/ssh" <<'SSH'
#!/bin/bash
read -r endpoint || exit 1
echo "$endpoint" >"$HOME/endpoint"
"$BASIC_ROOT/bin/factory-stop.sh" on ready
echo ready
if read -r request; then echo "$request" >"$EFFECT"; fi
SSH
run python3 "$bin/lib/local-pr-review.py" "$T_DIR" "$T_DIR/authors" 2294 5
assert_file "$T_DIR/endpoint" 'GPU transport received endpoint'
assert_rc 7 'stop while waiting for transport'
[ ! -e "$EFFECT" ] || fail 'sent model request after GPU wait'
"$stop" off || exit 1

# Stop between preparing a native execution and starting the model.
mkdir "$T_DIR/native"
echo prompt >"$T_DIR/native/prompt.md"
cat >"$bin/lib/sitecustomize.py" <<'PY'
import os, shutil, subprocess
from pathlib import Path
copy = shutil.copyfile
def prepare(source, target, **kwargs):
    result = copy(source, target, **kwargs)
    subprocess.run([Path(os.environ["BASIC_ROOT"]) / "bin/factory-stop.sh", "on", "prepared"], check=True)
    return result
shutil.copyfile = prepare
PY
CODEX_BIN=$BASIC_ROOT/fakes/native-codex run python3 "$bin/lib/independent-review.py" "$T_DIR/native" "$CODEX_HOME" "$T_DIR/authors"
assert_rc 7 'stop after native preparation'
assert_file "$T_DIR/native/events.jsonl" 'reached native launch preparation'
[ ! -e "$BASIC_ROOT/native-invoked" ] || fail 'native model started'
rm -f "$bin/lib/sitecustomize.py"
"$stop" off || exit 1

# Replace only the optional framework and the worktree creation in this fixture.
mkdir "$bin/lib/crewai"
cat >"$bin/lib/crewai/__init__.py" <<'PY'
import __main__, os
from pathlib import Path
from unittest.mock import Mock
__main__.git = Mock(return_value=Mock(returncode=0))
def unexpected(*args):
    Path(os.environ["EFFECT"]).touch()
__main__.make_coder = unexpected
PY
printf '# sample\nSP: 1\n## Goal\na\n## Acceptance\nb\n## Files\n- a.txt\n## Gate\n```\ntrue\n```\n' >"$T_DIR/crew.md"
wait_stop 'Waiting for the Ollama lock' "$AI_OLLAMA_LOCK" python3 "$bin/ai-crew.py" 2294 "$T_DIR/crew.md"
finish
