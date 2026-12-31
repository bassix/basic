#!/bin/bash
# bin/deploy-host.sh with a power failure at every step of an ordinary deployment (#2095): the stack has only what was written to the disk, or the
# names with empty files; bin/backup.sh does not start on a disk that takes nothing. The other deployments are in deploy-power-host-listed and
# deploy-power-host-back. The table is in fixtures/deploy-stopped.sh.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=power DEPLOY_STOP_KINDS=ordinary
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
