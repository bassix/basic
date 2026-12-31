#!/bin/bash
# bin/deploy-host.sh, stopped with the documented command at every step of a deployment with a listed migration whose release does not pass
# its check (#2095): so also while the script closes the site. The table is in fixtures/deploy-stopped.sh.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=ill DEPLOY_STOP_KINDS=listed
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
