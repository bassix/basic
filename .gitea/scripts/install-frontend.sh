#!/usr/bin/env bash
# basic · (issue #25) clean install of the frontend dependencies from
# frontend/yarn.lock with Yarn 4 through Corepack: corepack enable replaces the Yarn 1.22
# links of the node image with the Corepack shims (for the later steps as well), the version comes from
# "packageManager" in frontend/package.json; --immutable fails when yarn.lock would change. Cache location is supplied by the workflow.
set -euo pipefail
cd "$(dirname "$0")/../../frontend"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
corepack enable
PIPELINE_NET_STEP_TIMEOUT=900 ../.gitea/scripts/net-retry.sh corepack yarn install --immutable
corepack yarn --version
