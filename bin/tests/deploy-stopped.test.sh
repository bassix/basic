#!/bin/bash
# bin/deploy-host.sh, stopped with the documented command at every step of a deployment that works and of the way back, deploy-admin.sh ... back
# (#2095). The deployment with a listed migration is in deploy-stopped-listed. The table is in fixtures/deploy-stopped.sh.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=TERM DEPLOY_STOP_KINDS='ordinary back'
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
