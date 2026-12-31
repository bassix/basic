#!/bin/bash
# The steering session's waker (#1885, runbook "Supervisor"). Start it as a TRACKED background task of the session: it ends,
# and so wakes the session, at the first event line of the supervisor that the session has not seen, or after
# SUPERVISOR_WAIT_MAX seconds (default 5400). While it waits it touches state/waker.alive, which the supervisor reads to know
# that a waker is running. A cursor file remembers the last line shown, so a line that arrives while no waker runs is shown
# by the next one. The state directory is SUPERVISOR_DATA/state (default docker-data/supervisor/state).
set -u
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/supervisor-state.sh"
E=$STATE/events.log K=$STATE/waker.cursor
touch "$E"
lines() { wc -l <"$E" | tr -d ' '; }
n=$(cat "$K" 2>/dev/null || lines)
case "$n" in '' | *[!0-9]*) n=$(lines) ;; esac
[ "$n" -le "$(lines)" ] || n=$(lines)
# A line that only says something cleared does not need the session: it is shown with the next event.
unseen() { tail -n +$((n + 1)) "$E" | grep -vc ' CLEARED '; }
start=$(date +%s)
while :; do
	touch "$STATE/waker.alive"
	[ "$(unseen)" -eq 0 ] || break
	[ $(($(date +%s) - start)) -gt "${SUPERVISOR_WAIT_MAX:-5400}" ] && break
	sleep "${SUPERVISOR_WAIT_POLL:-20}"
done
sleep "${SUPERVISOR_WAIT_SETTLE:-0}"
m=$(lines)
date '+%a %H:%M'
echo "--- new supervisor events ---"
if [ "$m" -gt "$n" ]; then tail -n +$((n + 1)) "$E"; else echo "none (heartbeat after the waiting time)"; fi
echo "$m" >"$K"
[ -n "$(find "$STATE/heartbeat" -mmin -10 2>/dev/null)" ] || echo "WARNING: the supervisor has not run for more than ten minutes (make supervisor ARGS=ps)"
echo "--- state ---"
cat "$STATE/owed.txt" 2>/dev/null
exit 0
