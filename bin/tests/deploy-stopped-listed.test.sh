#!/bin/bash
# bin/deploy-host.sh, stopped with the documented command at every step of a deployment with a listed migration that works (#2095). The table is in fixtures/deploy-stopped.sh.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=TERM DEPLOY_STOP_KINDS=listed
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
