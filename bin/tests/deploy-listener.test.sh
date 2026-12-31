#!/bin/bash
# Nobody listens any more (#2095): the job is cancelled, the network goes away or the other side stops reading while bin/deploy-host.sh works. The
# connection ends at every step of a deployment that succeeds, and each time the site must end up exactly as with a listener who stays, with the whole
# output in the log on the host (bin/lib/deploy-log.sh). The deployments that fail are in deploy-listener-fail.
# The releases carry backend/migrations/needs-maintenance.txt and a file in backend/migrations/mariadb/core.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-listener.sh"
every_step 'ordinary deployment' "$ordinary" 0
assert_eq "$ordinary" "$(basename "$(readlink "$base/current")")" 'which ends with the new release'
every_step 'deployment with a listed migration' "$listed" 0
[ ! -e "$DEPLOY_CALLS.mark" ] && pass 'which ends with an open site' || fail 'the page stays after a success'

# ---- a listener who is there but does not read any more: a full pipe must not hold the deployment, nor its locks afterwards ----
back; : > "$LOST/stalled"; : > "$LOST/noise"
mkfifo "$LOST/lock"
(cat "$LOST/lock" > /dev/null; echo free > "$LOST/lock-free") & disown $!
exec 9> "$LOST/lock"
started=$SECONDS
deploy "$listed" 0
exec 9>&-
assert_rc 0 'a listener who does not read holds nothing up'
[ $((SECONDS - started)) -lt 60 ] && pass 'the script waits for him for seconds only' || fail 'the script waits too long' "$((SECONDS - started)) s"
assert_eq "result 0, current $listed, page off" "$(site | head -n 1 | cut -d, -f1-3)" 'and the site is open on the new release'
assert_eq 6000 "$(grep -c '^a line of the build output' "$(ls -t "$base"/logs/*.log | head -n 1)")" 'the log on the host has every line'
tries=30; until [ -e "$LOST/lock-free" ] || [ "$tries" = 0 ]; do tries=$((tries - 1)); command -p sleep 0.1; done
[ -e "$LOST/lock-free" ] && pass 'the lock of the deployment is free although he still hangs there' || fail 'the copy for the listener keeps the lock'
kill -9 "$(cat "$LOST/reader")"; rm -f "$LOST/stalled" "$LOST/noise"

# ---- the log itself ----
back
for number in $(seq 10 40); do echo old > "$base/logs/202601${number:0:1}${number:1:1}T000000Z-aaaaaaaaaaaa.log"; done
echo mine > "$base/logs/notes.txt"
deploy "$ordinary" 0
assert_eq 20 "$(ls "$base/logs" | grep -c '\.log$')" 'the newest twenty logs stay'
assert_file "$base/logs/notes.txt" 'a file of somebody else stays'
back; rm -rf "$base/logs"; echo x > "$base/logs"
deploy "$ordinary" 0
assert_rc 1 'without a log no deployment starts'
assert_contains "$T_OUT" 'nothing was changed' 'and it says so'
assert_eq '' "$(cat "$DEPLOY_CALLS")" 'before the first command'
assert_eq on "$(set -e; . "$T_ROOT/bin/lib/deploy-log.sh"; echo lost >&-; printf on)" 'a message that cannot be written stops nothing'
finish
