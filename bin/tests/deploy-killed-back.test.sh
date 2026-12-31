#!/bin/bash
# bin/deploy-host.sh, killed at every step of the way back (deploy-admin.sh ... back), then the same again (#2095). The table is in fixtures/deploy-stopped.sh.
# Stopped as docs/cd.md says; before a change of the database bin/backup.sh runs.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=KILL DEPLOY_STOP_KINDS=back
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
