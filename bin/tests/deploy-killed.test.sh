#!/bin/bash
# bin/deploy-host.sh, killed at every step of an ordinary deployment, then the same deployment again (#2095). The other deployments are in
# deploy-killed-listed and deploy-killed-back. The table is in fixtures/deploy-stopped.sh.
# Stopped as docs/cd.md says; before a change of the database bin/backup.sh runs.
set -u
. "$(dirname "$0")/lib.sh"
DEPLOY_STOP_MODE=KILL DEPLOY_STOP_KINDS=ordinary
. "$T_ROOT/bin/tests/fixtures/deploy-stopped.sh"
