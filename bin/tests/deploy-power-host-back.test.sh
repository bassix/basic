#!/bin/bash
# bin/deploy-host.sh with a power failure at every step of the way back, deploy-admin.sh ... back (#2095): bin/backup.sh does not start on a disk that
# takes nothing. The table is in fixtures/deploy-stopped.sh.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=power DEPLOY_STOP_KINDS=back
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
