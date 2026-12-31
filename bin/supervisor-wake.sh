#!/bin/bash
# The wake from outside (#1885, runbook "Supervisor"): step 2 of the escalation. A Claude session can be woken only on the
# machine it runs on, so this script runs on that machine, not in the container. It reads the supervisor's event log from
# a cursor, and for every new ESCALATE-WAKE line it starts a small headless run that can only list sessions and send one
# message to the session named in SUPERVISOR_SESSION_NAME. Only keys and minutes are passed on, never text somebody else
# wrote. The result is appended to the event log as WAKE-RESULT.
#   bin/supervisor-wake.sh          handle the new lines once
#   bin/supervisor-wake.sh --watch  handle them every 30 seconds until stopped (run it in a terminal or tmux)
set -u
"$(dirname "$0")/factory-stop.sh" check || exit 7
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/supervisor-state.sh"
E=$STATE/events.log K=$STATE/wake.cursor
name=$(env_value SUPERVISOR_SESSION_NAME)
[ -n "$name" ] || die "SUPERVISOR_SESSION_NAME is empty (name of the session as ListAgents shows it)"
handle() {
	"$(dirname "$0")/factory-stop.sh" check || exit 7
	touch "$E"
	local n m keys msg out
	n=$(cat "$K" 2>/dev/null || wc -l <"$E" | tr -d ' ')
	case "$n" in '' | *[!0-9]*) n=0 ;; esac
	m=$(wc -l <"$E" | tr -d ' ')
	[ "$n" -le "$m" ] || n=0
	keys=$(tail -n +$((n + 1)) "$E" | grep ' ESCALATE-WAKE ' | sed -E 's/^.* ESCALATE-WAKE ([^ ]+) \| (.*)$/\1 (\2)/' | tr -cd 'A-Za-z0-9:,.() \n-' | head -10 | paste -sd';' -)
	"$(dirname "$0")/factory-stop.sh" check || exit 7
	[ -n "$keys" ] || { echo "$m" >"$K"; return 0; }
	msg="Supervisor: work is owed and this session has not reacted: $keys. Read the supervisor's owed.txt and act."
	out=$(cd "$STATE" && claude -p "You are a relay with one job. Call ListAgents. If a session named \"$name\" is listed, call SendMessage once with to \"$name\" and this exact message: \"$msg\" Then answer in one line: SENT, or NOT SENT with the reason. Do nothing else." --model haiku --allowedTools "ListAgents,SendMessage" --no-session-persistence 2>&1 | tail -1 | tr -cd 'A-Za-z0-9:,.() -' | cut -c1-160)
	echo "$(date -u '+%Y-%m-%d %H:%MZ') WAKE-RESULT ${out:-no answer of the relay run}" >>"$E"
	echo "$m" >"$K"
}
if [ "${1:-}" = --watch ]; then
	while :; do handle; sleep 30; done
fi
handle
