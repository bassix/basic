# shellcheck shell=bash
# Machine-wide lock for heavy local models: .cache/ollama.lock in the main copy (same protocol as bin/lib/ollama_client.py).
# Prerequisite: bin/lib/common.sh is loaded. The caller owns the exit path: `trap ollama_lock_release EXIT`.
#   ollama_lock_acquire <role>   waits AI_OLLAMA_LOCK_WAIT s (default 2400), then exit 2; a lock is never broken
#   ollama_lock_release          removes the lock this shell took; AI_OLLAMA_LOCK_HELD=1: the caller holds it, nothing to do
#   ollama_unload <base> <model> evicts the model with keep_alive 0 (a failure only warns)
OLLAMA_LOCK_DIR=${AI_OLLAMA_LOCK:-$(main_root)/.cache/ollama.lock}
OLLAMA_LOCK_OWNED=0

# kill -0 fails with EPERM for a live process of another user: that process is alive, so ask ps as well (#951).
ollama_lock_alive() {
	kill -0 "$1" 2>/dev/null || ps -p "$1" >/dev/null 2>&1
}

ollama_lock_acquire() {
	local waited=0 wait=${AI_OLLAMA_LOCK_WAIT:-2400} owner pid
	[ "${AI_OLLAMA_LOCK_HELD:-}" = 1 ] && return 0
	mkdir -p "$(dirname "$OLLAMA_LOCK_DIR")"
	until mkdir "$OLLAMA_LOCK_DIR" 2>/dev/null; do
		owner=$(tr '\n' ' ' <"$OLLAMA_LOCK_DIR/owner" 2>/dev/null)
		pid=$(printf '%s' "$owner" | sed -n 's/.*pid=\([0-9][0-9]*\).*/\1/p')
		if [ -n "$pid" ] && ! ollama_lock_alive "$pid"; then
			die_with 2 "Ollama lock $OLLAMA_LOCK_DIR is held by a dead process ($owner); remove it with: rm -rf $OLLAMA_LOCK_DIR"
		fi
		[ "$waited" -lt "$wait" ] || die_with 2 "Ollama lock still held after $wait s (${owner:-unknown}); $1 not started"
		info "Waiting for the Ollama lock, held by: ${owner:-unknown}"
		sleep "${AI_OLLAMA_LOCK_POLL:-5}"
		waited=$((waited + ${AI_OLLAMA_LOCK_POLL:-5}))
	done
	OLLAMA_LOCK_OWNED=1 # set before the owner file, so the caller's trap releases the lock even if this write is cut short
	printf 'pid=%s role=%s started=%s\n' "$$" "$1" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" >"$OLLAMA_LOCK_DIR/owner" || true
}

ollama_lock_release() {
	[ "$OLLAMA_LOCK_OWNED" = 1 ] || return 0
	rm -f "$OLLAMA_LOCK_DIR/owner"
	rmdir "$OLLAMA_LOCK_DIR" 2>/dev/null || true
	OLLAMA_LOCK_OWNED=0
}

ollama_unload() {
	curl -sS --fail --max-time 60 -H 'Content-Type: application/json' -X POST \
		--data-binary "$(jq -n --arg m "$2" '{model: $m, keep_alive: 0, stream: false}')" -o /dev/null "$1/api/generate" 2>/dev/null ||
		info "NOTE: could not unload $2"
}
