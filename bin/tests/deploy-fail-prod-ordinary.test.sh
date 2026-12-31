#!/bin/bash
# bin/deploy-host.sh in production, where every call fails once (#2284, #2095): an ordinary deployment.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-fail-production.sh"
one_release
kind 'ordinary deployment' "$ordinary" verified
finish
