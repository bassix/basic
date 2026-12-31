#!/bin/bash
# Settings shared by the smoke and full E2E jobs (#1171, #1625, docs/ci.md). Fails closed on a bad value.
#   e2e-smoke-settings.sh validate   E2E_SMOKE_SCOPE is empty or `project`; E2E_CONTENT_SET names an existing set.
#   e2e-smoke-settings.sh load       after the native stack runs: bin/demo.sh --set "$E2E_CONTENT_SET" --native --no-accounts --force.
#   --force is the non-interactive confirmation of app:fixtures on the throwaway CI stack (app:seed has already filled the database);
#   the production refusal of bin/demo.sh belongs to --fresh only and is not in play here. No --overwrite: the set loads next to the seeded content.
# Both variables come from the repository variables CI_E2E_SMOKE_SCOPE and CI_E2E_CONTENT_SET.
# A build-out's full run requires its content set; the starter and smoke retain the optional setting.
set -eu -o pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scope=${E2E_SMOKE_SCOPE:-} set_name=${E2E_CONTENT_SET:-}
if [ -f "$root/.starter.lock" ] && [ "${E2E_SMOKE:-}" != 1 ] && [ -z "$set_name" ]; then
  echo 'RED Build-out full E2E requires CI_E2E_CONTENT_SET.' >&2
  exit 1
fi
case "$scope" in
  '' | project) ;;
  *) echo "RED CI_E2E_SMOKE_SCOPE='$scope' is not supported; use 'project' or leave it unset." >&2; exit 1 ;;
esac
if [ -n "$set_name" ]; then
  case "$set_name" in
    *[!a-z0-9-]*) echo "RED CI_E2E_CONTENT_SET='$set_name' is not a set name: lower-case letters, digits and hyphens only." >&2; exit 1 ;;
  esac
  if [ ! -f "$root/fixtures/project/$set_name/set.json" ] && [ ! -f "$root/fixtures/demo/$set_name/set.json" ]; then
    echo "RED CI_E2E_CONTENT_SET='$set_name': no fixtures/project/$set_name/set.json and no fixtures/demo/$set_name/set.json." >&2
    exit 1
  fi
fi
case "${1:-}" in
  validate) ;;
  load) [ -z "$set_name" ] || "$root/bin/demo.sh" --set "$set_name" --native --no-accounts --force ;;
  *) echo 'Usage: e2e-smoke-settings.sh validate|load' >&2; exit 2 ;;
esac
