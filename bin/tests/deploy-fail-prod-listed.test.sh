#!/bin/bash
# bin/deploy-host.sh in production, where every call fails once (#2284, #2095): a deployment with a listed migration.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-fail-production.sh"
one_release
STUB_BREAKING=1 kind 'deployment with a listed migration' "$listed" verified closes
finish
