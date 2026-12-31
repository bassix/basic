#!/bin/bash
# Dispatch one GPU queue attempt and record its actual lifecycle in the shared AI journal.
# Usage: local-agent-dispatch.sh <runner> <results-dir> <trusted-task-map.tsv> <task-id> [runner arguments...]
set -u
"$(dirname "$0")/factory-stop.sh" check || exit 7
umask 077
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib/common.sh"
. "$here/lib/journal.sh"

[ "$#" -ge 4 ] || die 'Expected runner, results directory, task map and task ID'
runner=$1 results=$2 task_map=$3 task=$4
shift 4
[[ "$task" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$ ]] || die 'Invalid task ID'
[ -f "$runner" ] && [ -f "$task_map" ] || die 'Missing runner or task map'
issue=$(awk -F '\t' -v task="$task" '$1 == task {if (n++ && issue != $2) exit 2; issue=$2} END {print issue}' "$task_map") || die 'Ambiguous task mapping'
[[ "$issue" =~ ^[1-9][0-9]{0,8}$ ]] || die 'Missing issue mapping'
# Only an explicitly supplied canonical prompt can identify the originating assignment.
origin_request=${AI_PARENT_REQUEST:-}
unset AI_PARENT_REQUEST
if [ -n "$origin_request" ]; then
	[[ "$origin_request" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,249}\.md$ ]] || die 'Invalid originating journal basename'
	origin_entry=$(journal_path "$origin_request")
	[ -f "$origin_entry" ] && [ ! -L "$origin_entry" ] || die 'Originating journal request unavailable'
	awk 'NR > 40 { exit } /^```yaml$/ && !seen { seen=1; next } seen && /^```$/ { closed=1; exit } seen && /^event: (prompt|subagent-prompt)$/ { ok=1 } END { exit !(ok && closed) }' \
		"$origin_entry" || die 'Originating entry is not a recorded request'
fi
export AI_ISSUE=$issue
session=$(python3 -c 'import uuid; print("gpu-dispatch-" + str(uuid.uuid4()))') || exit 1
scratch=$(mktemp -d "${TMPDIR:-/tmp}/gpu-dispatch.XXXXXXXX") || exit 1
trap 'rm -rf "$scratch"' EXIT

record() {
	local event=$1 sender=$2 recipient=$3 message=$4 responds=${5:-}
	journal_reset
	J_AGENT=gpu-runner J_SESSION=$session J_TURN=1 J_EVENT=$event
	J_SENDER=$sender J_RECIPIENT=$recipient J_MODEL=unknown J_ANSWERS=$responds
	J_EXTRA="role: gpu-dispatch"
	if [ "$event" = prompt ] && [ -n "$origin_request" ]; then J_EXTRA+=$'\n'"parent_request: $origin_request"; fi
	printf '%s\n' "$message" > "$scratch/summary"
	journal_write "$scratch/summary" && [ -n "$JOURNAL_FILE" ]
}

# The transport may leave an older receipt in place on busy or failed attempts.
# Compare the first native session event as well as the transport's final fetch acknowledgement.
fingerprint() {
	if [ -f "$results/$task/events.jsonl" ] && [ ! -L "$results/$task/events.jsonl" ] && [ ! -L "$results/$task" ]; then
		head -c 8192 "$results/$task/events.jsonl" | git hash-object --stdin
	fi
}
previous=$(fingerprint)
start_ms=$(python3 -c 'import time; print(time.time_ns() // 1_000_000)') || exit 1
record prompt local-queue gpu-runner "Dispatch requested for task $task (issue #$issue)." || die 'Dispatch journal unavailable'
prompt=${JOURNAL_FILE#ai-log/}
# Keep the runner exit status, including 3 for busy. Its diagnostic output stays with the calling queue.
"$(dirname "$0")/factory-stop.sh" check || exit 7
bash "$runner" "$task" "$@" > "$scratch/transport.log" 2>&1
rc=$?
cat "$scratch/transport.log"
current=$(fingerprint)
note="No new fetched GPU receipt."
if [ -n "$current" ] && [ "$current" != "$previous" ] && [ "$(tail -n 1 "$scratch/transport.log")" = "results: $results/$task/" ]; then
	if python3 "$here/local-agent-journal.py" --results "$results" --map "$task_map" --task "$task" --parent-session "$session" --after-ms "$start_ms" --apply; then
		note="Fetched GPU session recorded."
	else
		note="Fetched GPU session awaits reconciliation."
		info "GPU receipt import requires reconciliation for task $task (issue #$issue)"
	fi
fi
record answer gpu-runner local-queue "Dispatch returned exit $rc for task $task. $note" "$prompt" || info 'Failed to journal the transport result'
exit "$rc"
