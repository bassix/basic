#!/bin/bash
# bin/deploy-host.sh on dev, where every call fails once (#2284, #2095): the first deployment and the way back. An ordinary deployment is in
# deploy-fail-ordinary, one with a listed migration in deploy-fail-listed.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-fail-dev.sh"
kind 'first deployment' "$first" verified
two_releases
kind 'way back' "$first" back
finish
