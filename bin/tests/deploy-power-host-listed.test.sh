#!/bin/bash
# bin/deploy-host.sh with a power failure at every step of a deployment with a listed migration (#2095): bin/backup.sh and the note of the closed
# site as in deploy-power-host. The table is in fixtures/deploy-stopped.sh.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=power DEPLOY_STOP_KINDS=listed
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
