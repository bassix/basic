#!/bin/bash
# bin/deploy-host.sh, stopped with the documented command at every step of a deployment whose release does not pass its check, and of the way
# back, deploy-admin.sh ... back (#2095): so also while the script goes back to the former release. The deployment with a listed migration is in
# deploy-stopped-ill-listed. The table is in fixtures/deploy-stopped.sh.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=ill DEPLOY_STOP_KINDS='ordinary back'
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
