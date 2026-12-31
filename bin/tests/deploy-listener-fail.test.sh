#!/bin/bash
# Nobody listens any more while bin/deploy-host.sh goes back to the former release or closes the site (#2095): the connection ends at every step of a
# deployment that fails, and each time the site must end up exactly as with a listener who stays (bin/lib/deploy-log.sh). See deploy-listener.
# The releases carry backend/migrations/needs-maintenance.txt and a file in backend/migrations/mariadb/core.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-listener.sh"
export STUB_HEALTH_FAIL=1
every_step 'rollback after a failed check' "$ordinary" 1
assert_eq "$one" "$(basename "$(readlink "$base/current")")" 'which ends with the former release'
every_step 'failure after a listed migration' "$listed" 1
[ -e "$DEPLOY_CALLS.mark" ] && pass 'which ends with a closed site' || fail 'the site is open on a schema that nobody can work with'
assert_contains "$(ls -t "$base"/logs/*.log | head -n 1)" 'Way 1, first choice: repeat' 'and the way out can be read on the host'
finish
