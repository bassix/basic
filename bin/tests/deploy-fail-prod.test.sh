#!/bin/bash
# bin/deploy-host.sh in production, where every call fails once (#2284, #2095): the first deployment. An ordinary one is in deploy-fail-prod-ordinary,
# one with a listed migration in deploy-fail-prod-listed.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-fail-production.sh"
kind 'first deployment' "$first" verified
finish
