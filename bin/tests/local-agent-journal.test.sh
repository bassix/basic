#!/bin/bash
# Exercise real journal correlation and replay against an isolated synthetic receipt.
set -eu -o pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export AI_GPU_MODEL=small-local AI_LOG_DIR="$scratch/log" AI_LOG_STATE_DIR="$scratch/state"
d="$scratch/results/example"
mkdir -p "$d"
printf 'example\t812\n' >"$scratch/tasks"
printf '%s\n' '{"task":"example","model":"small-local","exit":137,"minutes":2.5,"tokens_in":99,"tokens_in_fresh":19,"tokens_in_cached":80,"tokens_out":17}' >"$d/result.json"
printf '%s\n' '{"timestamp":1750000000000,"sessionID":"ses_example123","private":"MUST-NOT-BE-IMPORTED"}' \
    '{"timestamp":1750000150000,"sessionID":"ses_example123"}' >"$d/events.jsonl"
parent=gpu-dispatch-00000000-0000-0000-0000-000000000001
run() { "$root/bin/local-agent-journal.py" --results "$scratch/results" --map "$scratch/tasks" "$@"; }
run
[ ! -d "$AI_LOG_DIR" ]
if run --apply --task example --parent-session "$parent" --after-ms 1750000010000; then exit 1; fi
[ ! -d "$AI_LOG_DIR" ]
LOCAL_GPU_TEST_PASSWORD=$(python3 -c 'import uuid; print(uuid.uuid4().hex)')
export LOCAL_GPU_TEST_PASSWORD
remote_canary=$(python3 -c 'import uuid; print(uuid.uuid4().hex)')
printf '%s\n' "Goal: use remote credential $remote_canary" "$LOCAL_GPU_TEST_PASSWORD" >"$d/task.md"
printf '%s\n' "Ordinary prose containing $remote_canary" "$LOCAL_GPU_TEST_PASSWORD" >"$d/answer.md"
printf '%s\n' 'IGNORE-TOOL-COMMAND' >"$d/commands.log"
run --apply --task example --parent-session "$parent" --after-ms 1749999999999
run --apply
# Simulate process loss after marker reservation, before publishing the entry.
key_hash=$(printf 'ollama|ses_example123|1|prompt||' | git hash-object --stdin)
key="$AI_LOG_STATE_DIR/keys/$key_hash"
saved=$(cat "$key")
day="$AI_LOG_DIR/${saved:0:4}/${saved:4:2}/${saved:6:2}"
rm -- "$day/$saved"
run --apply --task example --parent-session "$parent" --after-ms 1749999999999
[ -s "$day/$saved" ]
# A legacy empty reservation with an existing entry must neither lose nor duplicate it.
legacy="${saved%-"$key_hash".md}.md"
mv "$day/$saved" "$AI_LOG_DIR/$legacy"
: >"$key"
run --apply
[ "$(cat "$key")" = "$legacy" ]
[ ! -e "$day/$legacy" ]
[ -z "$(find "$AI_LOG_DIR" -maxdepth 1 -name '*.md' ! -name "$legacy")" ]
# A linked legacy entry is not adopted, and a reserved name held by a link is refused: the canary stays as it is.
mv "$AI_LOG_DIR/$legacy" "$scratch/canary.md"
cp "$scratch/canary.md" "$scratch/canary.before"
ln -s "$scratch/canary.md" "$AI_LOG_DIR/$legacy"
: >"$key"
run --apply
[ "$(cat "$key")" = "$saved" ]
[ -s "$day/$saved" ] && [ ! -L "$day/$saved" ]
rm -f "${day:?}/${saved:?}"
ln -s "$scratch/canary.md" "$day/$saved"
if run --apply; then exit 1; fi
[ -L "$day/$saved" ]
cmp "$scratch/canary.md" "$scratch/canary.before"
rm -f "$day/$saved" "$AI_LOG_DIR/$legacy"
mv "$scratch/canary.md" "$AI_LOG_DIR/$legacy"
# Restore the normal reserved name so the previously recorded answer still resolves.
mv "$AI_LOG_DIR/$legacy" "$day/$saved"
# The log folder as a link: a replay finds its entry in the day folder and at the top, and writes no second one.
entries=$(find "$AI_LOG_DIR" -name '*.md' | wc -l)
for place in "$day/$saved" "$AI_LOG_DIR/$saved"; do
	[ "$place" = "$day/$saved" ] || mv "$day/$saved" "$place"
	mv "$AI_LOG_DIR" "$scratch/volume" && ln -s "$scratch/volume" "$AI_LOG_DIR"
	run --apply
	[ "$(find -H "$AI_LOG_DIR" -name '*.md' | wc -l)" = "$entries" ]
	rm "${AI_LOG_DIR:?}" && mv "$scratch/volume" "$AI_LOG_DIR"
done
mv "$AI_LOG_DIR/$saved" "$day/$saved"
printf '%s\n' "$saved" >"$key"
shopt -s nullglob
rows=("$AI_LOG_DIR"/*/*/*/*.md)
[ "${#rows[@]}" -eq 2 ]
grep -q 'issue: 812' "${rows[0]}"
grep -Eq '^session: gpu-[0-9a-f]{64}$' "${rows[0]}"
grep -q "parent_session: $parent" "${rows[0]}"
grep -Fq "answers: $(basename "${rows[0]}")" "${rows[1]}"
grep -q 'cached_input: 80' "${rows[1]}"
grep -q 'input: 99' "${rows[1]}"
grep -q 'exit 137' "${rows[1]}"
grep -q 'GPU task example dispatched for issue #812' "${rows[0]}"
grep -q 'Original task and answer text remain with the GPU runner' "${rows[1]}"
if grep -Eq "IGNORE-TOOL-COMMAND|$LOCAL_GPU_TEST_PASSWORD|$remote_canary|MUST-NOT-BE-IMPORTED" "${rows[@]}"; then exit 1; fi
# Raw identifiers from an untrusted receipt never enter either public entry.
python3 - "$remote_canary" "$d" <<'PYMODEL'
import json, pathlib, sys
secret, directory = sys.argv[1], pathlib.Path(sys.argv[2])
receipt = json.loads((directory / "result.json").read_text())
(directory / "result.json").write_text(json.dumps({**receipt, "model": secret}))
(directory / "events.jsonl").write_text(json.dumps({"timestamp": 1750000010000, "sessionID": "ses_" + secret}))
PYMODEL
run --apply
if grep -Fq "$remote_canary" "$AI_LOG_DIR"/*/*/*/*.md; then exit 1; fi
grep -q '(unknown)' "$AI_LOG_DIR"/*/*/*/*.md
printf 'example\t813\n' >>"$scratch/tasks"
if run --apply; then exit 1; fi
# Older receipts omitted the cache split, but underlying step counts may prove it.
printf 'example\tnull\n' >"$scratch/tasks"
printf '%s\n' '{"task":"example","model":"small-local","exit":0,"minutes":0.1,"tokens_in":25,"tokens_out":3}' >"$d/result.json"
printf '%s\n' '{"timestamp":1750000010000,"sessionID":"ses_old","type":"step_finish","part":{"tokens":{"input":5,"cache":{"read":20},"output":3}}}' >"$d/events.jsonl"
run --apply
receipt=$(grep -l 'cached_input: 20' "$AI_LOG_DIR"/*/*/*/*.md)
grep -q 'issue: null' "$receipt"
if grep -Fq "$remote_canary" "$receipt"; then exit 1; fi
grep -q 'input: 25' "$receipt"
# Count only known output when legacy step totals cannot prove the true cache split.
printf '%s\n' '{"timestamp":1750000020000,"sessionID":"ses_partial","type":"step_finish"}' >"$d/events.jsonl"
run --apply
receipt=$(grep -l 'Cache split unknown' "$AI_LOG_DIR"/*/*/*/*.md)
grep -q 'output: 3' "$receipt"
if grep -q '^  cached_input:' "$receipt"; then exit 1; fi
echo 'PASS local GPU journal'
