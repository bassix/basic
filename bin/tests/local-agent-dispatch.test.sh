#!/bin/bash
# Verify dispatched, fetched and busy work against the existing journal on synthetic data.
set -eu
bin=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export BASIC_ROOT="$tmp" AI_LOG_DIR="$tmp/journal" AI_LOG_STATE_DIR="$tmp/state"
mkdir -p "$tmp/results/p-sample" "$AI_LOG_DIR"
cat > "$tmp/runner" <<'RUNNER'
#!/bin/bash
set -eu
if [ "$2" = busy ]; then exit 3; fi
if [ "$2" = stale ]; then printf 'results: %s/%s/\n' "$RESULTS" "$1"; exit 1; fi
python3 - "$RESULTS/$1" <<'PY'
import json, pathlib, sys, time
directory = pathlib.Path(sys.argv[1])
(directory / "result.json").write_text(json.dumps({
    "task": "p-sample", "model": "qwen4-fixture", "tokens_in": 9,
    "tokens_in_fresh": 2, "tokens_in_cached": 7, "tokens_out": 4,
    "exit": 137, "minutes": 0.1}))
(directory / "events.jsonl").write_text(json.dumps({
    "timestamp": time.time_ns() // 1_000_000, "sessionID": "ses_localFixture"}))
PY
printf 'results: %s/%s/\n' "$RESULTS" "$1"
exit 137
RUNNER
export RESULTS="$tmp/results"
attempt() {
	local expected=$1 mode=$2 rc=0
	bash "$bin/local-agent-dispatch.sh" "$tmp/runner" "$RESULTS" "$tmp/tasks" p-sample "$mode" > "$tmp/run.log" || rc=$?
	[ "$rc" -eq "$expected" ] || { cat "$tmp/run.log"; exit 1; }
}
for invalid in '' null 0 09 1000000000; do
	printf 'p-sample\t%s\n' "$invalid" > "$tmp/tasks"
	attempt 1 fetched
	[ ! -e "$RESULTS/p-sample/result.json" ]
done
printf 'p-sample\t2209\n' > "$tmp/tasks"
attempt 137 fetched
attempt 3 busy
attempt 1 stale
python3 - "$AI_LOG_DIR" <<'PY'
import pathlib, re, sys
files = list(pathlib.Path(sys.argv[1]).glob("*/*/*/*.md"))
texts = {f.name: f.read_text() for f in files}
assert len(texts) == 8, f"expected six transport events and two GPU events, found {len(texts)}"
parents = {re.search(r"^session: (.+)$", text, re.M)[1] for text in texts.values()
           if "role: gpu-dispatch" in text and "event: prompt" in text}
assert len(parents) == 3
gpu = [text for text in texts.values() if re.search(r"^session: gpu-[0-9a-f]{64}$", text, re.M)]
assert len(gpu) == 2 and any(f"parent_session: {parent}" in text for text in gpu for parent in parents)
assert sum("tokens:" in text for text in texts.values()) == 1
for text in texts.values():
    assert "issue: 2209" in text
    if "event: answer" in text:
        assert re.search(r"^answers: (.+)$", text, re.M)[1] in texts
PY
origin=$(awk '/^event: prompt$/{print FILENAME;exit}' "$AI_LOG_DIR"/*/*/*/*.md)
AI_PARENT_REQUEST=${origin##*/} attempt 3 busy
grep -q -F "parent_request: ${origin##*/}" "$AI_LOG_DIR"/*/*/*/*.md
# An originating request that still lies at the top is found as well.
cp "$origin" "$AI_LOG_DIR/20240101-000000-local-queue-gpu-runner.md"
AI_PARENT_REQUEST=20240101-000000-local-queue-gpu-runner.md attempt 3 busy
grep -q -F "parent_request: 20240101-000000-local-queue-gpu-runner.md" "$AI_LOG_DIR"/*/*/*/*.md
# A link to a request outside is refused in both places.
cp "$origin" "$tmp/canary.md"
linked=20240102-000000-local-queue-gpu-runner.md
mkdir -p "$AI_LOG_DIR/2024/01/02"
for place in "$AI_LOG_DIR" "$AI_LOG_DIR/2024/01/02"; do
	ln -s "$tmp/canary.md" "$place/$linked"
	AI_PARENT_REQUEST=$linked attempt 1 busy
	rm -f "${place:?}/${linked:?}"
done
AI_PARENT_REQUEST=../outside.md attempt 1 busy
AI_PARENT_REQUEST=missing.md attempt 1 busy
# The saved plan must be the exact result for the named successful wrapper invocation.
printf 'Synthetic plan\n' > "$tmp/plan"
printf '# Handshake\n\n```yaml\nevent: review\nanswers: %s\n```\n\nSynthetic plan\n\n## Trace\n\n- Completed\n' "${origin##*/}" > "$AI_LOG_DIR/verified-plan.md"
printf 'Log: ai-log/%s, ai-log/verified-plan.md\n%s\n' "${origin##*/}" "$tmp/plan" > "$tmp/planner.log"
source_for_plan() {
	python3 "$bin/local-agent-plan-origin.py" "$tmp/plan" "$tmp/planner.log" "$AI_LOG_DIR" < "$tmp/plan"
}
[ "$(source_for_plan)" = "${origin##*/}" ]
# The same answer behind a link proves nothing, at the top and in a day folder.
mv "$AI_LOG_DIR/verified-plan.md" "$tmp/answer-canary.md"
ln -s "$tmp/answer-canary.md" "$AI_LOG_DIR/verified-plan.md"
[ -z "$(source_for_plan)" ]
rm -f "$AI_LOG_DIR/verified-plan.md"
ln -s "$tmp/answer-canary.md" "$AI_LOG_DIR/2024/01/02/20240102-000000-codex-claude-code.md"
printf 'Log: ai-log/%s, ai-log/20240102-000000-codex-claude-code.md\n%s\n' "${origin##*/}" "$tmp/plan" > "$tmp/planner.log"
[ -z "$(source_for_plan)" ]
mv "$tmp/answer-canary.md" "$AI_LOG_DIR/verified-plan.md"
printf 'Log: ai-log/%s, ai-log/verified-plan.md\n%s\n' "${origin##*/}" "$tmp/plan" > "$tmp/planner.log"
# The log folder as a link: a request and an answer are found, in the day folder and at the top.
mv "$AI_LOG_DIR" "$tmp/volume" && ln -s "$tmp/volume" "$AI_LOG_DIR"
[ "$(source_for_plan)" = "${origin##*/}" ]
AI_PARENT_REQUEST=${origin##*/} attempt 3 busy
AI_PARENT_REQUEST=20240101-000000-local-queue-gpu-runner.md attempt 3 busy
rm "${AI_LOG_DIR:?}" && mv "$tmp/volume" "$AI_LOG_DIR"
printf 'Changed plan\n' > "$tmp/plan"
[ -z "$(source_for_plan)" ]
printf 'Synthetic plan\n' > "$tmp/plan"
printf 'ERROR: planner failed\n' >> "$tmp/planner.log"
[ -z "$(source_for_plan)" ]
printf '%s\n' 'Dispatch return codes, busy/stale receipts, journal pairs and issue/parent links passed.'
