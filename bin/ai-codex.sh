#!/bin/bash
# Wrapper for Codex as an independent reviewer (plan/10-foundation/10-tooling.md, R-10-07, R-10-17; design alignment #2).
# Usage:
#   bin/ai-codex.sh review  <prompt-file>  [paths…]   Review documents (.agents/codex/review.md)
#   bin/ai-codex.sh draft <prompt-file>  [paths…]   Design alignment (.agents/codex/draft.md)
#   bin/ai-codex.sh review-pr <pr>                    Formal Gitea review as codex-bot (.agents/codex/review-pr.md)
#   bin/ai-codex.sh develop <issue> <worktree> <prompt-file>   Codex as developer in a worktree (.agents/codex/develop.md)
# review-pr refuses a PR with Codex-authored commits (see author_hits in lib/review-authors.sh); Claude reviews those with
# bin/ai-claude-review.sh. develop writes only inside the named worktree (sandbox workspace-write, no network, no /tmp), never
# commits, pushes or opens a PR (the driving lead commits as codex-bot and pushes with GITEA_TOKEN_CODEX), and the process
# gets none of the GITEA_* tokens. Development roles (develop, draft) lock their canonical worktree (#1632), under
# AI_CODEX_LOCK_ROOT (default <main copy>/.cache/codex-worktrees). Different worktrees proceed independently, subject only
# to an optional hardware safety ceiling AI_CODEX_LOCK_SLOTS (default 12, 0 disables, positive values override without a cap).
# The resource gate also counts native `codex exec` processes across projects before development starts; shared
# resource thresholds and the 40-worktree warning live in lib/resource-gate.sh (runbook: agent-operations.md).
# The ceiling uses local slots (AI_CODEX_LOCK) plus host-wide pending reservations in /tmp/basic-codex-admission.
# AI_CODEX_HOST_LOCK_ROOT isolates host reservations in tests; repositories share the default host root.
# Reviews keep one separate lane <main copy>/.cache/codex-review.lock (override AI_CODEX_REVIEW_LOCK): formal reviews use
# temporary worktrees, so a worktree lock would not serialize reviews. Dead wrapper/group owners are reclaimed with one log line;
# unknown owners are left alone. Python 3 advisory guards serialize directory acquisition and stale cleanup. Guards persist
# but hold no slot after exit. A busy lock waits AI_CODEX_LOCK_WAIT s (default 2400, poll AI_CODEX_LOCK_POLL s), then aborts.
# Locks outlive the worker group even after wrapper SIGKILL; normal exits stop tools before release.
# AI_CODEX_LOCK_HELD=1: the caller holds all locks.
# Otherwise Codex runs as `codex exec --sandbox read-only --json -o <file> "<prompt>" < /dev/null`: closed stdin,
# otherwise Codex waits forever without a terminal; time limit AI_CODEX_TIMEOUT seconds (default 1800).
# Log: the wrapper is the only writer (Codex hooks under `codex exec` did not fire in the probe, #2).
# It sets AI_LOG_CODEX_WRAPPER=1 for the Codex process; bin/ai-log.sh then writes nothing for Codex. If a hook fires
# without this marker, the key (agent, session, turn, event, seq) prevents duplicates; the wrapper then writes the last
# answer with the review trace under its own key, referencing `supersedes_hook_entry`.
# The JSONL stream is redacted before writing. Delegations come from the rollout file under $CODEX_HOME;
# Codex stores the task for sub-agents encrypted, so it is noted as "not available in plain text" (#3).
# review-pr reviews a checkout of exactly the head SHA (temporary worktree), counts rounds in the work issue
# (`Review round n · PR #p · <sha>`, only comments by codex-bot; old `n/3` counters are still read) and posts
# the review with GITEA_TOKEN_CODEX.
# The assignment carries the commit status of the head (green CI counts as `make check` evidence) and whether the head
# is a merge-only update of the last approved head (#186).
# Round rule (R-10-17, client decision in #2): every formal review posted is one round, for a new head SHA as well
# as for a repeated review of the same SHA (even after an approve). Aborted runs without a posted review never
# count. Rounds are counted per work package in the issue, across all PRs of the issue. There is no fixed round
# limit and no approval of further rounds. H3 (label type:decision, reason in the issue, exit 4) only on
# non-convergence: a blocker with the same finding ID in three consecutive posted rounds. Safety net:
# round 10 without approve is H3, an eleventh round does not run.
# Output file for review/draft: AI_CODEX_OUT (default .cache/ai-codex/<time>-<role>.md); stdout names it.
# Work files (redacted) under AI_CODEX_WORK (default .cache/ai-codex); deleted after success, kept after errors.
# Exit: 0 success or APPROVED, 3 REQUEST_CHANGES, 4 H3 (non-convergence or safety net), 5 guard refusal, 6 unavailable, 1 error.
set -u
set -o pipefail

"$(dirname "$0")/factory-stop.sh" check || exit 7
# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/resource-gate.sh
. "$(dirname "$0")/lib/resource-gate.sh"
# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"
# shellcheck source=lib/review-rounds.sh
. "$(dirname "$0")/lib/review-rounds.sh"
# shellcheck source=lib/review-authors.sh
. "$(dirname "$0")/lib/review-authors.sh"
# shellcheck source=lib/reviewer-availability.sh
. "$(dirname "$0")/lib/reviewer-availability.sh"

CODEX_BIN=${CODEX_BIN:-codex}
CODEX_HOME_DIR=${CODEX_HOME:-$HOME/.codex}
CODEX_LOGIN=${CODEX_LOGIN:-codex-bot}
TIMEOUT=${AI_CODEX_TIMEOUT:-1800}
PEER=$(sanitize_name "${AI_LOG_PEER:-claude-code}")
WORK_BASE=${AI_CODEX_WORK:-$BASIC_ROOT/.cache/ai-codex}
MAX_PROMPT_BYTES=200000
REVIEWER_LOGIN=$CODEX_LOGIN
REVIEWER_TOKEN_VAR=GITEA_TOKEN_CODEX
CODEX_SANDBOX=read-only
LOCK_WAIT=${AI_CODEX_LOCK_WAIT:-2400}
LOCK_POLL=${AI_CODEX_LOCK_POLL:-30}
LOCK_OWNED=0
LOCK_PATH=
WORKTREE_LOCK_PATH=
HOST_LOCK_PATH=
TOOL_ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUN_FINAL_EXTRA=''

# codex_config <file> [ref] prints a file from .agents/codex/, preferring the state of origin/main or ref (review-pr passes
# the PR base, origin/develop for feature PRs): a PR cannot weaken its own review prompt this way. If it is missing there (first PR), the state of this checkout applies.
codex_config() {
	local ref=${2:-origin/main}
	if git -C "$BASIC_ROOT" cat-file -e "$ref:.agents/codex/$1" 2>/dev/null; then
		git -C "$BASIC_ROOT" show "$ref:.agents/codex/$1"
	else
		cat "$TOOL_ROOT/.agents/codex/$1"
	fi
}

usage() {
	sed -n '3,7p' "$0" | sed 's/^# //' >&2
	exit 1
}

# safe_path <path> checks that a path exists and does not look like an option.
safe_path() {
	case "$1" in -*) die "Path '$1' starts with '-'" ;; esac
	[ -e "$1" ] || [ -e "$BASIC_ROOT/$1" ] || die "Path '$1' does not exist"
}

# --- Worktree locks, hardware ceiling and exit handling ------------------------------------------------------------

# main_root prints the main copy (also when the script runs from a worktree): the parent of the common Git directory.
main_root() {
	local dir
	dir=$(git -C "$BASIC_ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) && [ -d "$dir" ] &&
		(cd "$dir/.." && pwd -P) || (cd "$BASIC_ROOT" && pwd -P)
}
MAIN_ROOT=$(main_root)
CODEX_LOCK=${AI_CODEX_LOCK:-$MAIN_ROOT/.cache/codex.lock}
CODEX_REVIEW_LOCK=${AI_CODEX_REVIEW_LOCK:-$MAIN_ROOT/.cache/codex-review.lock}
CODEX_LOCK_ROOT=${AI_CODEX_LOCK_ROOT:-$MAIN_ROOT/.cache/codex-worktrees}
# One root per host, independent of repository and TMPDIR. Python creates it as 0700 and
# refuses symlinks, foreign ownership or broader permissions. Override only for isolated tests.
CODEX_HOST_LOCK=${AI_CODEX_HOST_LOCK_ROOT:-/tmp/basic-codex-admission}/capacity

# codex_lock_try <base> <slots> <role> <worktree> atomically acquires a directory, reclaiming dead PID owners first.
# A persistent advisory guard (released by the OS on death) covers mkdir, owner publication and stale removal, so two
# waiters cannot remove a newly acquired lock. Never unlink the guard: all waiters must lock the same inode.
codex_lock_try() {
	python3 "$TOOL_ROOT/bin/lib/codex-lock.py" acquire "$1" "$2" "$3" "$4" "$$" "${5:-}"
}

# codex_lock_lane <base> <slots> <role> <worktree> waits for a topic, review lane or hardware safety slot.
# Ownership is published in the parent shell before handling signals, including topic and host reservations.
codex_lock_lane() {
	local waited=0 acquired rc interrupted=0
	while :; do
		# Publish ownership before acting on a signal received while Python acquires the lock.
		trap 'interrupted=130' INT
		trap 'interrupted=143' TERM HUP
		acquired=$(codex_lock_try "$@")
		rc=$?
		if [ "$rc" = 0 ]; then
			case "${5:-}" in
			topic) WORKTREE_LOCK_PATH=$acquired ;;
			host) HOST_LOCK_PATH=$acquired ;;
			*) LOCK_PATH=$acquired; LOCK_OWNED=1 ;;
			esac
		fi
		trap 'exit 130' INT
		trap 'exit 143' TERM HUP
		[ "$interrupted" -eq 0 ] || exit "$interrupted"
		[ "$rc" != 0 ] || return 0
		[ "$rc" = 2 ] || die "Cannot acquire Codex lock $1"
		[ "$waited" -lt "$LOCK_WAIT" ] || die "Codex lock $1 still held after $LOCK_WAIT s; $3 not started"
		info "Waiting for the Codex lock $1 ($3, waited $waited of $LOCK_WAIT s)"
		sleep "$LOCK_POLL"
		waited=$((waited + LOCK_POLL))
	done
}

# codex_lock_acquire <role> <workdir> locks the canonical topic before requesting optional hardware capacity.
codex_lock_acquire() {
	local slots key cwd
	[ "${AI_CODEX_LOCK_HELD:-}" = 1 ] && return 0
	cwd=$(cd "$2" && pwd -P) || die "Cannot resolve worktree $2"
	case "$1" in
	review | review-pr) codex_lock_lane "$CODEX_REVIEW_LOCK" 1 "$1" "$cwd" ;;
	*)
		key=$(python3 -c 'import hashlib, os, sys; print(hashlib.sha256(os.fsencode(sys.argv[1])).hexdigest())' "$cwd") ||
			die "Cannot identify worktree $cwd"
		codex_lock_lane "$CODEX_LOCK_ROOT/$key.lock" 1 "$1" "$cwd" topic
		resource_gate_config || die "Invalid resource gate configuration"
		slots=$RESOURCE_GATE_CODEX_MAX
		[ "$slots" -eq 0 ] || codex_lock_lane "$CODEX_LOCK" "$slots" "$1" "$cwd"
		;;
	esac
}

codex_lock_release() {
	if [ -n "$HOST_LOCK_PATH" ]; then
		rm -rf "$HOST_LOCK_PATH"
		HOST_LOCK_PATH=
	fi
	if [ "$LOCK_OWNED" = 1 ]; then
		LOCK_OWNED=0
		rm -rf "$LOCK_PATH"
	fi
	if [ -n "$WORKTREE_LOCK_PATH" ]; then
		rm -rf "$WORKTREE_LOCK_PATH"
		WORKTREE_LOCK_PATH=
	fi
}

# tree_pids <pid> prints the PID and all its descendants (tool processes of Codex stay in the tree while their parent lives).
tree_pids() {
	local child
	printf '%s\n' "$1"
	for child in $(pgrep -P "$1" 2>/dev/null); do tree_pids "$child"; done
}

# kill_tree <pid> <grace> sends SIGTERM to the process, its descendants and its whole process group, waits up to <grace> s
# until none is left, then SIGKILL for the rest, so no tool process of Codex outlives the lock. The group matters after a
# normal exit: the tool processes are then reparented and no longer found as descendants, but codex_run starts Codex with
# job control (set -m), so Codex is a group leader and everything it started stays in the group <pid> unless it detached.
kill_tree() {
	local pids='' p i=0 alive=1
	# only processes that are alive now (after a normal exit the leader is reaped and its PID could be reused)
	for p in $(tree_pids "$1"); do kill -0 "$p" 2>/dev/null && pids="$pids $p"; done
	# shellcheck disable=SC2086
	kill -TERM $pids 2>/dev/null
	kill -TERM -- "-$1" 2>/dev/null
	while [ "$alive" = 1 ] && [ "$i" -lt "$2" ]; do
		alive=0
		for p in $pids; do kill -0 "$p" 2>/dev/null && alive=1; done
		kill -0 -- "-$1" 2>/dev/null && alive=1
		[ "$alive" = 1 ] && sleep 1
		i=$((i + 1))
	done
	# shellcheck disable=SC2086
	kill -KILL $pids 2>/dev/null
	kill -KILL -- "-$1" 2>/dev/null
	return 0
}

# codex_stop ends a still running Codex before the lock is released: SIGTERM, up to AI_CODEX_KILL_GRACE s (default 10)
# of waiting, then SIGKILL; the lock stays until the process is gone.
codex_stop() {
	[ -n "${CODEX_PID:-}" ] || return 0
	kill_tree "$CODEX_PID" "${AI_CODEX_KILL_GRACE:-10}"
	wait "$CODEX_PID" 2>/dev/null
	CODEX_PID=''
}

# on_exit runs on every exit path (also SIGINT/SIGTERM through the traps below): lock, review worktree, package lock.
on_exit() {
	codex_stop
	codex_lock_release
	[ -z "${REVIEW_TREE:-}" ] || git -C "$BASIC_ROOT" worktree remove --force "$REVIEW_TREE" 2>/dev/null
	[ -z "${REVIEW_LOCK_HELD:-}" ] || rm -rf "$REVIEW_LOCK_HELD"
	return 0
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

# --- Codex run and log ---------------------------------------------------------------------------------------------

# codex_run <role> <prompt-file> <workdir> [schema] runs Codex and logs the prompt,
# intermediate messages and delegations. Sets RUN_WORK, RUN_RC, RUN_THREAD, RUN_TURN_KEY, RUN_MODEL, RUN_USAGE,
# RUN_PROMPT_ENTRY, RUN_ANSWER (redacted file of the last answer), RUN_TRACE (file for `## Trace`), RUN_END.
codex_run() {
	local role=$1 prompt_src=$2 cwd=$3 schema=${4:-} fifo cpid wpid rpid prompt i
	codex_lock_acquire "$role" "$cwd"
	case "$role" in
	develop | draft) resource_gate "Codex $role" codex-development || die "Codex not started: resource gate failed" ;;
	*) resource_gate "Codex $role" || die "Codex not started: resource gate failed" ;;
	esac
	if [ "${AI_CODEX_LOCK_HELD:-}" != 1 ] && [ "$role" != review ] && [ "$role" != review-pr ] && [ "$RESOURCE_GATE_CODEX_MAX" -gt 0 ]; then
		codex_lock_lane "$CODEX_HOST_LOCK" "$RESOURCE_GATE_CODEX_MAX" "$role" "$cwd" host
		# Host admission can wait much longer than the resource sample remains current.
		resource_gate "Codex $role after host admission" codex-development || die "Codex not started: resource gate failed"
	fi
	mkdir -p "$WORK_BASE"
	RUN_WORK=$(mktemp -d "$WORK_BASE/run.XXXXXX")
	chmod 700 "$RUN_WORK"
	prompt="$RUN_WORK/prompt.md"
	journal_redact "$prompt_src" "$prompt"
	[ "$JOURNAL_REDACTED" = 1 ] && info "Warning: prompt contained secrets, they were redacted before the call"
	[ "$(wc -c <"$prompt" | tr -d ' ')" -le "$MAX_PROMPT_BYTES" ] ||
		die "Prompt larger than $MAX_PROMPT_BYTES bytes; pass the material as a file"
	RUN_START=$(now_epoch)
	: >"$RUN_WORK/start"
	"$(dirname "$0")/factory-stop.sh" check || exit 7
	fifo="$RUN_WORK/events.fifo"
	mkfifo "$fifo"
	journal_redact_stream <"$fifo" >"$RUN_WORK/events.jsonl" &
	rpid=$!
	set -- exec --sandbox "$CODEX_SANDBOX" --json -C "$cwd" -o "$RUN_WORK/answer.raw"
	[ -n "${AI_CODEX_EFFORT:-}" ] && set -- "$@" -c "model_reasoning_effort=$AI_CODEX_EFFORT"
	# develop: network off and no /tmp or $TMPDIR as extra writable roots, so the worktree is the only place Codex can write.
	[ "$CODEX_SANDBOX" = workspace-write ] && set -- "$@" -c sandbox_workspace_write.network_access=false \
		-c 'sandbox_workspace_write.writable_roots=[]' \
		-c sandbox_workspace_write.exclude_slash_tmp=true -c sandbox_workspace_write.exclude_tmpdir_env_var=true
	[ -n "$schema" ] && set -- "$@" --output-schema "$schema"
	scrub=()
	while IFS= read -r i; do scrub+=(-u "$i"); done < <(env | sed -n -E 's/^((MCR_)?GITEA_[A-Za-z0-9_]*|[A-Za-z0-9_]*(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY)[A-Za-z0-9_]*)=.*/\1/p')
	set -m # Codex becomes the leader of its own process group (see kill_tree)
	env ${scrub[@]+"${scrub[@]}"} AI_LOG_PEER=$PEER AI_LOG_CODEX_WRAPPER=1 \
		python3 "$TOOL_ROOT/bin/lib/codex-lock.py" activate "$$" "$WORKTREE_LOCK_PATH" "$LOCK_PATH" "$HOST_LOCK_PATH" -- \
		"$CODEX_BIN" "$@" "$(cat "$prompt")" </dev/null >"$fifo" 2>"$RUN_WORK/stderr.raw" &
	cpid=$!
	CODEX_PID=$cpid
	set +m
	(
		i=0
		while [ "$i" -lt "$TIMEOUT" ]; do
			sleep 1
			kill -0 "$cpid" 2>/dev/null || exit 0
			i=$((i + 1))
		done
		: >"$RUN_WORK/timeout"
		kill -TERM "$rpid" 2>/dev/null
		kill_tree "$cpid" "${AI_CODEX_KILL_GRACE:-10}"
	) &
	wpid=$!
	wait "$cpid"
	RUN_RC=$?
	# Tool processes that outlived a normal exit are ended before the lock is released.
	kill_tree "$cpid" "${AI_CODEX_KILL_GRACE:-10}"
	CODEX_PID=''
	# Child processes of Codex can keep the FIFO open; the reader gets at most 5 s of grace time.
	i=0
	while kill -0 "$rpid" 2>/dev/null && [ "$i" -lt 5 ]; do
		sleep 1
		i=$((i + 1))
	done
	kill -TERM "$rpid" 2>/dev/null
	wait "$rpid" 2>/dev/null
	# After a time-limit abort the watchdog is still ending the tool processes; the lock waits for it.
	[ -f "$RUN_WORK/timeout" ] || kill -TERM "$wpid" 2>/dev/null
	wait "$wpid" 2>/dev/null
	codex_lock_release
	[ -f "$RUN_WORK/timeout" ] && info "Time limit of $TIMEOUT s exceeded, Codex aborted"
	RUN_END=$(now_epoch)
	[ -f "$RUN_WORK/stderr.raw" ] && journal_redact "$RUN_WORK/stderr.raw" "$RUN_WORK/stderr.log"
	RUN_ANSWER="$RUN_WORK/answer.md"
	# A structured answer (with schema) is redacted after decoding so that JSON-escaped values in the kept
	# work file are not in plain text either; if it is not valid JSON, text redaction applies.
	if [ ! -f "$RUN_WORK/answer.raw" ]; then
		: >"$RUN_ANSWER"
	elif [ -z "$schema" ] || ! journal_redact_json "$RUN_WORK/answer.raw" "$RUN_ANSWER" 2>/dev/null; then
		journal_redact "$RUN_WORK/answer.raw" "$RUN_ANSWER"
	fi
	rm -f "$RUN_WORK/stderr.raw" "$RUN_WORK/answer.raw" "$fifo"
	run_metadata
	log_prompt "$role" "$prompt"
	log_trace
	log_delegations
}

# run_metadata reads thread, turn, model and usage from the stream and the rollout file.
run_metadata() {
	local events="$RUN_WORK/events.jsonl"
	RUN_THREAD=$(jq -r 'select(.type == "thread.started") | .thread_id // empty' "$events" 2>/dev/null | head -n 1)
	RUN_THREAD=$(sanitize_id "$RUN_THREAD")
	RUN_USAGE=$(jq -c 'select(.type == "turn.completed") | .usage' "$events" 2>/dev/null | tail -n 1)
	RUN_ROLLOUT=''
	if [ -n "$RUN_THREAD" ] && [ -d "$CODEX_HOME_DIR/sessions" ]; then
		RUN_ROLLOUT=$(find "$CODEX_HOME_DIR/sessions" -name "rollout-*-$RUN_THREAD.jsonl" 2>/dev/null | head -n 1)
	fi
	RUN_TURN_KEY='' RUN_MODEL=''
	if [ -n "$RUN_ROLLOUT" ]; then
		RUN_TURN_KEY=$(jq -r 'select(.type == "turn_context") | .payload.turn_id // empty' "$RUN_ROLLOUT" | head -n 1)
		RUN_MODEL=$(jq -r 'select(.type == "turn_context") | .payload.model // empty' "$RUN_ROLLOUT" | head -n 1)
	fi
	RUN_TURN_KEY=$(sanitize_id "${RUN_TURN_KEY:-1}")
	RUN_MODEL=$(sanitize_id "${RUN_MODEL:-unknown}")
	RUN_SESSION=${RUN_THREAD:-"codex-$RUN_START-$$"}
}

journal_base() {
	journal_reset
	J_AGENT=codex J_SESSION=$RUN_SESSION J_TURN=1 J_KEY_TURN=$RUN_TURN_KEY J_MODEL=$RUN_MODEL
}

log_prompt() {
	journal_base
	J_SENDER=$PEER J_RECIPIENT=codex J_EVENT=prompt J_EPOCH=$RUN_START J_EXTRA="role: $1"
	journal_write "$2" || die "Log entry for the prompt failed"
	RUN_PROMPT_ENTRY=${JOURNAL_FILE#ai-log/}
}

# log_trace writes every agent message except the last as its own file and builds the trace
# (tool name and sanitized target, no command output).
log_trace() {
	local events="$RUN_WORK/events.jsonl" items="$RUN_WORK/items.jsonl" total seq=0 line kind text msg
	RUN_TRACE="$RUN_WORK/trace.md"
	: >"$RUN_TRACE"
	jq -c 'select(.type == "item.completed") | .item |
		if .type == "agent_message" then {kind: "message", text: (.text // "")}
		elif .type == "command_execution" then {kind: "tool", text: ("Command: `" + ((.command // "") | tostring | gsub("[\r\n`]"; " ") | if length > 160 then .[0:160] + " …(truncated)" else . end) + "`")}
		elif .type == "file_change" then {kind: "tool", text: ("File change: " + ([.changes[]?.path] | join(", ")))}
		elif .type == "mcp_tool_call" then {kind: "tool", text: ("MCP: \(.server // "")/\(.tool // "")")}
		elif .type == "web_search" then {kind: "tool", text: ("Web search:  \(.query // "" | if length > 160 then .[0:160] + " …(truncated)" else . end)")}
		elif .type == "collab_tool_call" then {kind: "tool", text: ("Collaboration:  \(.tool // "") \(.receiver_thread_ids // [] | join(", "))")}
		elif .type == "error" then {kind: "tool", text: ("Note:  \(.message // "" | if length > 200 then .[0:200] + " …(truncated)" else . end)")}
		elif .type == "reasoning" or .type == "todo_list" then empty
		else {kind: "tool", text: ("Event:  \(.type)")} end' "$events" >"$items" 2>/dev/null
	total=$(jq -s '[.[] | select(.kind == "message")] | length' "$items")
	msg="$RUN_WORK/message.md"
	while IFS= read -r line; do
		kind=$(printf '%s' "$line" | jq -r .kind)
		text=$(printf '%s' "$line" | jq -r .text)
		if [ "$kind" = message ]; then
			seq=$((seq + 1))
			if [ "$seq" -lt "$total" ]; then
				printf '%s\n' "$text" >"$msg"
				journal_base
				J_SENDER=codex J_RECIPIENT=$PEER J_EVENT=answer J_SEQ=$seq J_EPOCH=$RUN_END
				J_ANSWERS=$RUN_PROMPT_ENTRY J_EXTRA="partial: true"
				journal_write "$msg" || die "Log entry for an intermediate message failed"
				printf -- '- Message %s → `%s`\n' "$seq" "$JOURNAL_FILE" >>"$RUN_TRACE"
			else
				printf '%s\n' "$text" >"$RUN_WORK/last-message.md"
				printf -- '- Message %s: last answer (this file)\n' "$seq" >>"$RUN_TRACE"
			fi
		else
			printf -- '- %s\n' "$text" >>"$RUN_TRACE"
		fi
	done <"$items"
}

# log_delegations logs delegations from the rollout file: task, child thread and result.
log_delegations() {
	local spawns="$RUN_WORK/spawns.txt" results="$RUN_WORK/results.jsonl" task name child seq=0 body prompt_entry
	[ -n "$RUN_ROLLOUT" ] || return 0
	jq -r 'select(.type == "response_item" and .payload.type == "function_call" and .payload.name == "spawn_agent")
		| .payload.arguments | (try fromjson catch {}) | .task_name // empty' "$RUN_ROLLOUT" 2>/dev/null |
		journal_redact_stream >"$spawns"
	jq -c 'select(.type == "response_item" and .payload.type == "agent_message" and (.payload.author // "/root") != "/root")
		| {author: .payload.author, text: ([.payload.content[]?.text // empty] | join(""))}' "$RUN_ROLLOUT" \
		2>/dev/null | journal_redact_stream >"$results"
	body="$RUN_WORK/delegation.md"
	while IFS= read -r task; do
		[ -n "$task" ] || continue
		seq=$((seq + 1))
		name=$(sanitize_name "$task" | cut -c1-40)
		name=${name:-x}
		child=$(child_thread "/root/$task")
		{
			printf 'Delegation to sub-agent `%s`' "$name"
			[ -n "$child" ] && printf ' (child thread `%s`)' "$child"
			printf '.\n\nThe task is not available: Codex CLI %s stores it encrypted in the rollout file ' "$CODEX_VERSION"
			printf 'and does not emit it in the JSONL stream (exception to R-10-01, R-10-02, R-10-07 per #3, point 3a).\n'
		} >"$body"
		journal_base
		J_SENDER=codex J_RECIPIENT="subagent-$name" J_EVENT=subagent-prompt J_SEQ=$seq J_EPOCH=$RUN_END
		J_KEY_SUFFIX=$name J_EXTRA="task: $(printf '%s' "$task" | jq -R . )"$'\n'"child_thread: ${child:-null}"$'\n'"prompt_available: false"$'\n'"prompt_missing_reason: \"encrypted rollout\""$'\n'"codex_version: \"$CODEX_VERSION\""
		journal_write "$body" || die "Log entry for a delegation failed"
		prompt_entry=${JOURNAL_FILE#ai-log/}
		printf -- '- Delegation %s to `subagent-%s` → `%s`\n' "$seq" "$name" "$JOURNAL_FILE" >>"$RUN_TRACE"
		jq -r --arg a "/root/$task" 'select(.author == $a) | .text
			| if test("Payload:\n") then sub("(?s)^.*?Payload:\n"; "") else . end' "$results" >"$body"
		[ -s "$body" ] || printf '(no result found in the rollout)\n' >"$body"
		journal_base
		J_SENDER="subagent-$name" J_RECIPIENT=codex J_EVENT=subagent-answer J_SEQ=$seq J_EPOCH=$RUN_END
		J_KEY_SUFFIX=$name J_ANSWERS=$prompt_entry J_EXTRA="child_thread: ${child:-null}"
		journal_write "$body" || die "Log entry for a delegation result failed"
		printf -- '- Result %s from `subagent-%s` → `%s`\n' "$seq" "$name" "$JOURNAL_FILE" >>"$RUN_TRACE"
	done <"$spawns"
}

# child_thread <agent-path> finds the child rollout file of this run and prints its thread ID.
child_thread() {
	local path=$1 file
	find "$CODEX_HOME_DIR/sessions" -name 'rollout-*.jsonl' -newer "$RUN_WORK/start" 2>/dev/null | while IFS= read -r file; do
		jq -r --arg p "$path" --arg t "$RUN_THREAD" 'select(.type == "session_meta")
			| select(.payload.source.subagent.thread_spawn.parent_thread_id == $t
				and .payload.source.subagent.thread_spawn.agent_path == $p) | .payload.id' "$file" 2>/dev/null
	done | head -n 1 | tr -c 'A-Za-z0-9._:\n-' '_'
}

# log_final <role> <text-file> writes the last answer with usage and trace; sets RUN_ANSWER_ENTRY.
log_final() {
	local role=$1 text=$2 final="$RUN_WORK/final.md" tokens=''
	# If the answer file is missing (abort), the last agent message of the stream serves as the answer so it is not lost.
	if [ ! -s "$text" ] && [ -s "$RUN_WORK/last-message.md" ]; then
		text="$RUN_WORK/last-message.md"
	fi
	{
		cat "$text"
		[ -n "$(tail -c 1 "$text")" ] && printf '\n'
		[ -s "$RUN_TRACE" ] && printf '\n## Trace\n\n' && cat "$RUN_TRACE"
		[ "$RUN_RC" -ne 0 ] && printf '\n(Codex exited with code %s; error output redacted under .cache)\n' "$RUN_RC"
	} >"$final"
	if [ -n "$RUN_USAGE" ]; then
		tokens=$(printf '%s' "$RUN_USAGE" | jq -r '"tokens:\n  input: \(.input_tokens // 0)\n  cached_input: \(.cached_input_tokens // 0)\n  output: \(.output_tokens // 0)\n  reasoning_output: \(.reasoning_output_tokens // 0)"')
	fi
	journal_base
	J_SENDER=codex J_RECIPIENT=$PEER J_EVENT=review J_EPOCH=$RUN_END J_ANSWERS=$RUN_PROMPT_ENTRY
	J_EXTRA="role: $role"$'\n'"thread: ${RUN_THREAD:-null}"${RUN_FINAL_EXTRA:+$'\n'"$RUN_FINAL_EXTRA"}${tokens:+$'\n'"$tokens"}
	journal_write "$final" || die "Log entry for the answer failed"
	if [ "$JOURNAL_DUP" = 1 ]; then
		# A hook without the wrapper marker has already written the last answer. The complete answer with trace
		# (R-10-17, #3 point 2a) is still created, under its own key and referencing the hook entry.
		J_KEY_SUFFIX=wrapper J_EXTRA="$J_EXTRA"$'\n'"supersedes_hook_entry: ${JOURNAL_FILE#ai-log/}"
		journal_write "$final" || die "Log entry for the answer failed"
	fi
	RUN_ANSWER_ENTRY=$JOURNAL_FILE
}

# --- Roles review and draft ----------------------------------------------------------------------------------------

run_document_role() {
	local role=$1 prompt_file=${2:-} out request path
	shift 2 || usage
	[ -n "$prompt_file" ] || usage
	safe_path "$prompt_file"
	[ -f "$prompt_file" ] || prompt_file="$BASIC_ROOT/$prompt_file"
	request=$(mktemp "${TMPDIR:-/tmp}/basic-codex.XXXXXX")
	{
		codex_config "$role.md"
		printf '\n## Assignment\n\n'
		cat "$prompt_file"
		if [ $# -gt 0 ]; then
			printf '\n\n## Paths to review\n\n'
			for path in "$@"; do
				safe_path "$path"
				printf -- '- `%s`\n' "$path"
			done
		fi
	} >"$request"
	codex_run "$role" "$request" "$BASIC_ROOT"
	rm -f "$request"
	log_final "$role" "$RUN_ANSWER"
	out=${AI_CODEX_OUT:-$WORK_BASE/$(fmt_epoch "$RUN_END" '%Y%m%d-%H%M%S')-$role.md}
	# As in the log: if the answer file is missing (abort), the last message from the stream applies.
	if [ ! -s "$RUN_ANSWER" ] && [ -s "$RUN_WORK/last-message.md" ]; then
		cp "$RUN_WORK/last-message.md" "$out"
	else
		cp "$RUN_ANSWER" "$out"
	fi
	info "Log: ai-log/$RUN_PROMPT_ENTRY, $RUN_ANSWER_ENTRY"
	printf '%s\n' "$out"
	[ "$RUN_RC" -eq 0 ] || die "Codex exited with code $RUN_RC (error output: $RUN_WORK/stderr.log)"
	rm -rf "$RUN_WORK"
}

# --- Role review-pr ------------------------------------------------------------------------------------------------

codex_api() {
	GITEA_TOKEN_VAR=GITEA_TOKEN_CODEX gitea_api "$@"
}

codex_list() {
	GITEA_TOKEN_VAR=GITEA_TOKEN_CODEX gitea_list "$@"
}

# FINDING_ID_DEF normalizes the reviewer's finding ID to `<identifier>@<path>` (R-10-17): identifier without whitespace, path without
# leading `./`, line number and suffix after whitespace, comma, semicolon or parenthesis; lowercase. If the ID
# or its path is missing, the identifier and location of the finding apply.
FINDING_ID_DEF='def fid:
	(.finding_id // "" | tostring) as $f
	| (if ($f | contains("@")) then $f
		else (if $f == "" then (.reference // "" | tostring) else $f end) + "@" + (.location // "" | tostring) end) as $raw
	| ($raw | index("@")) as $i
	| ($raw[:$i] | gsub("\\s+"; "")) as $ref
	| ($raw[$i + 1:] | sub("^\\s+"; "") | sub("[\\s,;(].*$"; "") | sub(":[0-9].*$"; "") | sub("^\\./"; "")) as $path
	| ($ref + "@" + $path) | ascii_downcase;'

# blocker_ids <json> prints the normalized finding IDs of all blockers as a JSON array (sorted, without duplicates).
blocker_ids() {
	jq -c "$FINDING_ID_DEF"' [.findings[] | select(.severity == "blocker") | fid] | unique' "$1"
}

# render_review <json> <round> <sha> <pr> writes the review text as Markdown (trace per #3, point 2a). The line
# `Blocker IDs:` is the published copy of the finding IDs from the answer file; review_round reads it for the
# comparison of rounds.
render_review() {
	jq -r --arg round "$2" --arg sha "$3" --arg pr "$4" --arg thread "${RUN_THREAD:-unknown}" "$FINDING_ID_DEF"'
		def cell: tostring | gsub("[\r\n]+"; " ") | gsub("\\|"; "\\|");
		([.findings[] | select(.severity == "blocker") | fid] | unique) as $ids
		| "**Codex review · round \($round) · \(.verdict)**\n\n\(.summary)\n"
		+ (if (.findings | length) > 0 then
			"\n| Severity | Identifier | Location | Finding ID | Finding |\n|---|---|---|---|---|\n"
			+ ([.findings[] | "| \(.severity | cell) | \(.reference | cell) | \(.location | cell) | \(fid | cell) | \(.finding | cell) |"] | join("\n"))
			+ "\n"
		else "\nNo findings.\n" end)
		+ "\nPR: #\($pr)\nHead-SHA: `\($sha)`\nCodex thread: `\($thread)`\n"
		+ "Blocker IDs: \(if ($ids | length) > 0 then $ids | join(", ") else "none" end)\n"' "$1"
}

# ci_facts <sha> <base> writes the commit status of the reviewed head as Markdown (contexts with states, aggregated verdict).
# The status is read with the reviewer token from all pages (gitea_commit_status). Contexts and states are filtered to a safe
# character set and a fixed state list before they reach the prompt. "green" needs every expected context of
# .agents/codex/ci-contexts.txt (pinned to origin/<base>; lines starting with `main: ` count only for PRs to main, because
# a PR to develop skips the MariaDB and PostgreSQL legs; Licenses runs for both bases) with state success and no other context
# red; a missing expected context makes the verdict "pending"; skipped contexts that are not expected and `optional: ` contexts (advisory jobs such as the audit) are ignored.
# A context that is not in the list at all counts when it ran: Build-out · Profile and the E2E report run on some pull requests only, and a
# red one makes the verdict "failed" (#2317). If the status is not readable, CI counts as no evidence.
ci_facts() {
	local json expected optional list base=$2
	git -C "$BASIC_ROOT" fetch -q origin "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null || :
	json=$(GITEA_TOKEN_VAR=GITEA_TOKEN_CODEX gitea_commit_status "$1") || {
		printf 'CI status of the head: not readable (no evidence from CI).\n'
		return 0
	}
	list=$(codex_config ci-contexts.txt "origin/$base" 2>/dev/null) || list=''
	expected=$(printf '%s\n' "$list" | grep -v '^optional: ' | if [ "$base" = main ]; then sed 's/^main: //'; else grep -v '^main: '; fi |
		jq -R -s -c 'split("\n") | map(select(length > 0))') || expected='[]'
	optional=$(printf '%s\n' "$list" | sed -n 's/^optional: //p' | jq -R -s -c 'split("\n") | map(select(length > 0))') || optional='[]'
	printf '%s' "$json" | jq -r --argjson exp "$expected" --argjson opt "$optional" '
		def clean: tostring | gsub("[^A-Za-z0-9 ._/:@+()-]"; "?") | .[:80];
		def st: if . == "success" or . == "pending" or . == "failure" or . == "error" or . == "warning" then . else "unknown" end;
		# A skipped context that is not expected (the jobs a PR to develop does not run) does not count at all.
		[.statuses[] | select(((.status // .state | tostring) == "skipped" and ((.context | tostring) as $c | $exp | index($c) == null)) | not)
			| select((.context | tostring) as $c | $opt | index($c) == null)
			| {raw: (.context | tostring), c: (.context | clean), s: (.status // .state | tostring | st)}] as $l
		| ($l | length) as $n
		| ([$l[] | select(.s == "success")] | length) as $ok
		| ([$l[] | select(.s == "failure" or .s == "error")] | length) as $bad
		| ([$exp[] | select(. as $e | all($l[]; .raw != $e))]) as $missing
		| (if $bad > 0 then "failed" elif $n > 0 and $ok == $n and ($exp | length) > 0 and ($missing | length) == 0 then "green" else "pending" end) as $v
		| "CI verdict of the head: \($v) (\($ok) of \($n) contexts success, \($bad) failed"
		+ (if ($exp | length) == 0 then "; expected contexts unknown" elif ($missing | length) > 0 then "; \($missing | length) of \($exp | length) expected missing: \($missing | map(clean) | join(", "))" else "" end) + ").\n"
		+ ([$l[] | "- \(.c): \(.s)"] | join("\n"))' || printf 'CI status of the head: not evaluable (no evidence from CI).\n'
}

# merge_only_facts <sha> <base> <reviews-json> states whether the head differs from the last approved head of codex-bot
# only by merge commits of the base branch without conflicts (merge tree identical to the automatic merge).
merge_only_facts() {
	local sha=$1 base=$2 prev c p1 p2 n=0 merges=0 clean=0 tree_auto
	prev=$(printf '%s' "$3" | jq -r --arg u "$CODEX_LOGIN" --arg s "$sha" '
		[.[] | select(.user.login == $u and .state == "APPROVED" and (.dismissed | not) and .commit_id != $s)]
		| sort_by(.submitted_at // "") | (.[-1].commit_id // "")')
	printf '%s' "$prev" | grep -qE '^[0-9a-f]{40}$' || {
		printf 'Last approved head: none (full review).\n'
		return 0
	}
	if ! git -C "$BASIC_ROOT" merge-base --is-ancestor "$prev" "$sha" 2>/dev/null; then
		printf 'Last approved head: %s, not an ancestor of the head (rebased or replaced; full review).\n' "$prev"
		return 0
	fi
	git -C "$BASIC_ROOT" fetch -q origin "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null || :
	for c in $(git -C "$BASIC_ROOT" rev-list --first-parent "$prev..$sha"); do
		n=$((n + 1))
		set -- $(git -C "$BASIC_ROOT" rev-list --parents -n 1 "$c")
		[ $# -eq 3 ] || continue
		p1=$2 p2=$3
		git -C "$BASIC_ROOT" merge-base --is-ancestor "$p2" "refs/remotes/origin/$base" 2>/dev/null || continue
		merges=$((merges + 1))
		tree_auto=$(git -C "$BASIC_ROOT" merge-tree --write-tree "$p1" "$p2" 2>/dev/null) || tree_auto=''
		[ -n "$tree_auto" ] && [ "$tree_auto" = "$(git -C "$BASIC_ROOT" rev-parse "$c^{tree}")" ] && clean=$((clean + 1))
	done
	if [ "$n" -gt 0 ] && [ "$merges" -eq "$n" ] && [ "$clean" -eq "$n" ]; then
		printf 'Last approved head: %s. Since then only %s conflict-free merge(s) of `%s` (merge result equals the automatic merge): merge-only update.\n' \
			"$prev" "$n" "$base"
	else
		printf 'Last approved head: %s. Since then %s commit(s), %s merge(s) of `%s`, %s conflict-free: not a merge-only update (full review of the delta).\n' \
			"$prev" "$n" "$merges" "$base" "$clean"
	fi
}

review_pr() {
	local diff_base pr=${1:-} pr_json sha issue issue_json state base tree result verdict blockers ids repeated review_file body head_now current_json reviews valid unavailable
	case "$pr" in '' | *[!0-9]*) die "PR number missing or not a number" ;; esac
	[ -n "$(env_value GITEA_TOKEN_CODEX)" ] || die "GITEA_TOKEN_CODEX is empty (.env, R-14-15)"
	[ "$(env_value GITEA_TOKEN_CODEX)" != "$(env_value GITEA_TOKEN)" ] ||
		die "GITEA_TOKEN_CODEX and GITEA_TOKEN have the same value; the review must be posted as codex-bot"
	verify_review_identity
	mkdir -p "$WORK_BASE"
	RUN_WORK_PR=$(mktemp -d "$WORK_BASE/pr-$pr.XXXXXX")
	chmod 700 "$RUN_WORK_PR"
	pr_json=$(codex_api GET "$(gitea_repo_path)/pulls/$pr") || die "PR #$pr not readable"
	state=$(printf '%s' "$pr_json" | jq -r .state)
	[ "$state" = open ] || die "PR #$pr is not open ($state)"
	sha=$(printf '%s' "$pr_json" | jq -r .head.sha)
	base=$(printf '%s' "$pr_json" | jq -r .base.ref)
	printf '%s' "$sha" | grep -qE '^[0-9a-f]{40}$' || die "Head SHA of PR #$pr invalid"
	printf '%s' "$pr_json" | jq -r '.body // ""' >"$RUN_WORK_PR/beschreibung.md"
	issue=$(grep -oE '(Closes|Refs|Fixes) #[0-9]+' "$RUN_WORK_PR/beschreibung.md" | head -n 1 | grep -oE '[0-9]+$')
	[ -n "$issue" ] || die "PR #$pr names no issue (footer Refs #<n> or Closes #<n>)"
	reviews=$(codex_list "$(gitea_repo_path)/pulls/$pr/reviews") || die "Reviews of PR #$pr not readable"
	refuse_authored "$pr" "$pr_json" "$CODEX_LOGIN" codex "bin/ai-claude-review.sh" "$RUN_WORK_PR/backmerge"
	printf '%s' "$reviews" | jq -e --arg u "$CODEX_LOGIN" --arg s "$sha" '
		any(.[]; .user.login == $u and .commit_id == $s and .state == "APPROVED" and (.dismissed | not))' >/dev/null &&
		info "PR #$pr and $sha already have an approve; the repeated check counts as a new round"
	issue_json=$(codex_api GET "$(gitea_repo_path)/issues/$issue") || die "Issue #$issue not readable"
	export AI_ISSUE="$issue"
	printf '%s' "$issue_json" | jq -e --argjson n "$issue" '.number == $n and (.body | type == "string")' >/dev/null ||
		die "Issue #$issue: response is not an issue with text"
	printf '%s' "$issue_json" | jq -r .body >"$RUN_WORK_PR/issue.md" || die "Issue #$issue not evaluable"
	diff_base=$base
	if [ -f "$RUN_WORK_PR/backmerge/cut" ]; then
		diff_base=$(cat "$RUN_WORK_PR/backmerge/cut") || die_with 5 'Release cut unavailable'
		cp "$RUN_WORK_PR/backmerge/release.diff" "$RUN_WORK_PR/pr.diff" || die_with 5 'Release diff unavailable'
	else
		GITEA_ACCEPT=text/plain codex_api GET "$(gitea_repo_path)/pulls/$pr.diff" >"$RUN_WORK_PR/pr.diff" ||
			die "Diff of PR #$pr not readable"
	fi
	# The whole run holds the lock of the work package (R-10-17): a second run during the check is rejected
	# instead of treating the counter of the running run as aborted. The EXIT trap releases lock and worktree.
	REVIEW_LOCK="$WORK_BASE/review-$issue.lock"
	acquire_review_lock "$issue"
	REVIEW_LOCK_HELD=$REVIEW_LOCK REVIEW_TREE="$RUN_WORK_PR/tree"
	review_round "$issue" "$pr" "$sha"

	verify_review_head "$pr" "$sha" || die "Cannot fetch refs/pull/$pr/head matching $sha"
	tree="$RUN_WORK_PR/tree"
	git -C "$BASIC_ROOT" worktree add -q --detach "$tree" "$sha" || die "Worktree for $sha not created"
	# reviewers query a current graph of exactly this head, built by this trusted wrapper (#517)
	graphify_ensure "$tree"

	# the review rules come from the current base branch, never from the PR head
	git -C "$BASIC_ROOT" fetch -q origin "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null || :
	{
		codex_config review-pr.md "origin/$base"
		printf '\n## Assignment\n\nReview PR #%s (“%s”) against `%s`, head SHA `%s`, work issue #%s, review round %s.\n\n' \
			"$pr" "$(printf '%s' "$pr_json" | jq -r .title)" "$base" "$sha" "$issue" "$ROUND"
		printf -- '- PR description: `%s`\n- Issue text: `%s`\n- Diff against %s: `%s`\n' \
			"$RUN_WORK_PR/beschreibung.md" "$RUN_WORK_PR/issue.md" "$diff_base" "$RUN_WORK_PR/pr.diff"
		if [ -f "$RUN_WORK_PR/backmerge/cut" ]; then
			cat "$RUN_WORK_PR/backmerge/assignment" || die_with 5 'Release assignment unavailable'
		fi
		backmerge_assignment "$RUN_WORK_PR/backmerge" || die 'Merge resolution assignment unavailable'
		# Facts for the rule "CI evidence" of the review task; repeated here because the task comes from the base branch.
		printf '\n## CI evidence (facts from the wrapper)\n\n'
		printf 'Rule: green CI status contexts on exactly this head are evidence for `make check` (the pull request workflow runs the same\n'
		printf 'bin/check jobs; the expected contexts depend on the base branch). Local evidence stays required only for what CI does not run (Docker stack, full local e2e\n'
		printf 'when the issue demands it). Pending, failed or unreadable CI is no evidence; if only CI is pending, you may approve the diff and\n'
		printf 'state that the merge waits for CI. If the head is a merge-only update, review the merge result and do not demand new local evidence.\n\n'
		ci_facts "$sha" "$base"
		printf '\n'
		merge_only_facts "$sha" "$base" "$reviews"
	} >"$RUN_WORK_PR/request.md"
	codex_config review-pr.schema.json "origin/$base" >"$RUN_WORK_PR/schema.json"
	codex_run review-pr "$RUN_WORK_PR/request.md" "$tree" "$RUN_WORK_PR/schema.json"
	# The structured answer is redacted after decoding before it is read, rendered or published.
	result="$RUN_WORK_PR/answer.json"
	journal_redact_json "$RUN_ANSWER" "$result" || : >"$result"
	valid=0; unavailable=0
	jq -e '.verdict and (.findings | type == "array")' "$result" >/dev/null 2>&1 && valid=1
	if [ "$valid" = 1 ] && jq -e '.verdict == "REQUEST_CHANGES" or any(.findings[]; .severity == "blocker")' "$result" >/dev/null; then
		# A genuine rejection is never provider unavailability, even if the CLI
		# subsequently reports a quota error or times out while shutting down.
		unavailable=0
	elif [ -f "$RUN_WORK/timeout" ] || [ "$RUN_RC" = 127 ]; then
		unavailable=1
	elif [ "$RUN_RC" -ne 0 ] || [ "$valid" = 0 ]; then
		# Tool output and successful findings may quote provider markers as code.
		jq -r 'select(.type == "error" or .type == "turn.failed") | .message // .error.message // empty' "$RUN_WORK/events.jsonl" >"$RUN_WORK/provider-errors.jsonl" || :
		if flow_unavailable "$RUN_WORK/stderr.log" "$RUN_WORK/provider-errors.jsonl"; then unavailable=1; fi
	fi
	if [ "$unavailable" = 1 ]; then
		log_final review-pr "$result"
		die_with 6 'REVIEWER_UNAVAILABLE: Codex provider unavailable or timed out; no review posted'
	fi
	if [ "$RUN_RC" -ne 0 ] || [ -f "$RUN_WORK/timeout" ]; then
		log_final review-pr "$result"
		die "Codex exited with code $RUN_RC (time limit: $([ -f "$RUN_WORK/timeout" ] && echo yes || echo no)); no review posted"
	fi
	[ "$valid" = 1 ] ||
		{
			log_final review-pr "$result"
			die "Codex returned no valid verdict (exit $RUN_RC); no review posted"
		}
	blockers=$(jq '[.findings[] | select(.severity == "blocker")] | length' "$result") || die "Verdict not evaluable"
	verdict=$(jq -r .verdict "$result") || die "Verdict not evaluable"
	case "$blockers" in '' | *[!0-9]*) die "Verdict not evaluable (blockers)" ;; esac
	[ "$blockers" -gt 0 ] && verdict=REQUEST_CHANGES
	jq --arg v "$verdict" '.verdict = $v' "$result" >"$RUN_WORK_PR/verdict.json"
	ids=$(blocker_ids "$RUN_WORK_PR/verdict.json") || die "Finding IDs not evaluable"
	review_file="$RUN_WORK_PR/review.md"
	render_review "$RUN_WORK_PR/verdict.json" "$ROUND" "$sha" "$pr" >"$review_file"
	if [ -n "${AI_REVIEW_FALLBACK_FROM:-}" ]; then
		printf '\nfallback reviewer: codex because %s unavailable\n' "$AI_REVIEW_FALLBACK_FROM" >>"$review_file"
	fi
	RUN_FINAL_EXTRA="pr: $pr"$'\n'"head_sha: $sha"$'\n'"round: $ROUND"$'\n'"verdict: $verdict"$'\n'"blocker_ids: $ids"
	RUN_FINAL_EXTRA="$RUN_FINAL_EXTRA"$'\n'"finding_ids: $(jq -c "$FINDING_ID_DEF"' [.findings[] | fid]' "$RUN_WORK_PR/verdict.json")"
	RUN_FINAL_EXTRA="$RUN_FINAL_EXTRA"$'\n'"reviewed_at: $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
	log_final review-pr "$review_file"
	printf 'AI-Log: %s\n' "$RUN_ANSWER_ENTRY" >>"$review_file"

	current_json=$(codex_api GET "$(gitea_repo_path)/pulls/$pr") || die 'PR no longer readable'
	head_now=$(printf '%s' "$current_json" | jq -r .head.sha)
	[ "$head_now" = "$sha" ] || die "Head of PR #$pr changed during the review ($head_now); no review posted"
	if [ -f "$RUN_WORK_PR/backmerge/authored.json" ]; then
		printf '%s' "$current_json" | jq -e --arg base "$base" --arg branch "$(printf '%s' "$pr_json" | jq -r .head.ref)" \
			'.base.ref == $base and .head.ref == $branch' >/dev/null || die_with 5 'Merge target or branch changed'
		refuse_authored "$pr" "$current_json" "$CODEX_LOGIN" codex "bin/ai-claude-review.sh" "$RUN_WORK_PR/backmerge"
	fi
	body=$(review_payload "$review_file" "$verdict" "$sha") || {
		review_cleanup "$tree"
		die "Review text could not be masked or is empty; no review posted"
	}
	"$(dirname "$0")/factory-stop.sh" check || exit 7
	codex_api POST "$(gitea_repo_path)/pulls/$pr/reviews" "$body" >/dev/null || die "Review for PR #$pr not posted"
	printf '%s PR #%s %s (round %s, %s)\n' "$verdict" "$pr" "$sha" "$ROUND" "$RUN_ANSWER_ENTRY"
	if [ "$verdict" != APPROVED ]; then
		repeated=$(non_converged "$ids") || die "Finding IDs not comparable"
		if [ -n "$repeated" ]; then
			escalate "$issue" "Non-convergence: blocker $repeated in rounds $((ROUND - 2)) to $ROUND (PR #$pr, $sha)"
			review_cleanup "$tree"
			die_with 4 "Non-convergence for #$issue: blocker $repeated in three consecutive rounds (H3, label type:decision)"
		fi
		if [ "$ROUND" -ge "$REVIEW_SAFETY_ROUNDS" ]; then
			escalate "$issue" "Safety net: round $ROUND without approve (PR #$pr, $sha)"
			review_cleanup "$tree"
			die_with 4 "Safety net: round $ROUND without approve for #$issue (H3, label type:decision)"
		fi
	fi
	review_cleanup "$tree"
	[ "$verdict" = APPROVED ] && return 0
	exit 3
}

# review_cleanup <worktree> removes worktree and work files only after all Gitea calls of the run.
review_cleanup() {
	git -C "$BASIC_ROOT" worktree remove --force "$1" 2>/dev/null
	rm -rf "$RUN_WORK" "$RUN_WORK_PR"
}

# --- Role develop -----------------------------------------------------------------------------------------------------

# develop <issue> <worktree> <prompt-file> lets Codex change files in one linked worktree of the main copy under
# .cache/worktrees/<name> (branch `*/<issue>-*`). Codex neither commits nor pushes: the driving lead reviews `git diff`,
# commits as codex-bot and pushes. Prints the changed paths; exit code of Codex.
develop() {
	local issue=${1:-} wt=${2:-} prompt_file=${3:-} root real branch head_before main_before request
	[ $# -eq 3 ] || usage
	[[ "$issue" =~ ^[1-9][0-9]*$ ]] || die "A positive issue number is required"
	safe_path "$prompt_file"
	[ -f "$prompt_file" ] || prompt_file="$BASIC_ROOT/$prompt_file"
	[ -f "$prompt_file" ] || die "Prompt file '$3' is not a file"
	root=$(cd "$MAIN_ROOT/.cache/worktrees" 2>/dev/null && pwd -P) || die "No worktrees under $MAIN_ROOT/.cache/worktrees"
	[ -d "$wt" ] || die "Worktree '$wt' does not exist"
	real=$(cd "$wt" && pwd -P)
	[ "$(dirname "$real")" = "$root" ] || die "Worktree '$wt' is not a direct subdirectory of $root (the main copy and other paths are refused)"
	[ -f "$real/.git" ] || die "'$wt' is not a linked Git worktree"
	branch=$(git -C "$real" symbolic-ref --short HEAD 2>/dev/null) || die "Worktree '$wt' has no branch checked out"
	case "$branch" in */"$issue"-*) ;; *) die "Branch '$branch' of the worktree does not belong to issue #$issue (<type>/$issue-<name>)" ;; esac
	export AI_ISSUE="$issue"
	graphify_ensure "$real"
	head_before=$(git -C "$real" rev-parse HEAD)
	main_before=$(git -C "$MAIN_ROOT" status --porcelain 2>/dev/null | cksum)
	request=$(mktemp "${TMPDIR:-/tmp}/basic-codex.XXXXXX")
	{
		codex_config develop.md
		printf '\nFirst step for issue #%s: if the issue body and comments lack an estimate, provide a line `Story points: N` (1, 2, 3, 5, 8 or 13) and a one-line reason for the lead to post on the issue.\n' "$issue"
		printf '\n## Assignment (issue #%s, worktree %s)\n\n' "$issue" "$real"
		cat "$prompt_file"
	} >"$request"
	JOURNAL_CWD=$real CODEX_SANDBOX=workspace-write TIMEOUT=${AI_CODEX_DEVELOP_TIMEOUT:-3600}
	codex_run develop "$request" "$real"
	rm -f "$request"
	log_final develop "$RUN_ANSWER"
	info "Log: ai-log/$RUN_PROMPT_ENTRY, $RUN_ANSWER_ENTRY"
	[ "$(git -C "$real" rev-parse HEAD)" = "$head_before" ] || info "WARNING: HEAD of the worktree moved; Codex must not commit"
	[ "$(git -C "$MAIN_ROOT" status --porcelain 2>/dev/null | cksum)" = "$main_before" ] ||
		info "WARNING: the status of the main copy changed during the run; check it"
	git -C "$real" status --short
	[ "$RUN_RC" -eq 0 ] || die "Codex exited with code $RUN_RC (error output: $RUN_WORK/stderr.log)"
	rm -rf "$RUN_WORK"
}

# --- Entry point ----------------------------------------------------------------------------------------------------

resource_gate "Codex startup" || die "Codex not started: resource gate failed"
"$(dirname "$0")/factory-stop.sh" check || exit 7
if git -C "$MAIN_ROOT" rev-parse --git-dir >/dev/null 2>&1; then
	resource_warn_worktrees "$MAIN_ROOT" || die "Cannot check worktree emergency threshold"
fi
require_cmd jq git python3
if ! command -v "$CODEX_BIN" >/dev/null 2>&1; then
	[ "${1:-}" != review-pr ] || die_with 6 'REVIEWER_UNAVAILABLE: Codex executable missing'
	die "$CODEX_BIN missing (see docs/versions.md)"
fi
CODEX_VERSION=$("$CODEX_BIN" --version 2>/dev/null </dev/null | awk 'NR == 1 { print $NF }' | tr -dc 'A-Za-z0-9._-')
CODEX_VERSION=${CODEX_VERSION:-unknown}
ROLE=${1:-}
[ $# -gt 0 ] && shift
case "$ROLE" in
develop) develop "$@" ;;
review | draft) run_document_role "$ROLE" "$@" ;;
review-pr)
	[ $# -le 1 ] || die "review-pr expects exactly one PR number (--extra-round no longer exists, R-10-17)"
	review_pr "${1:-}"
	;;
*) usage ;;
esac
