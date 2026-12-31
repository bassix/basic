#!/bin/bash
# bin/deploy-host.sh on dev, where every call fails once (#2284, #2095): a deployment with a listed migration, and a release that takes such a
# migration back and is refused. The other deployments are in deploy-fail and deploy-fail-ordinary.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-fail-dev.sh"
two_releases
STUB_BREAKING=1 kind 'deployment with a listed migration' "$listed" verified closes
# A release without a listed migration that has run here is refused. No call that fails may let it through: an empty answer is not "nothing was taken back".
back; deploy "$listed"; assert_rc 0 'control: the release with the listed migration runs'
reverted=$(release ''); keep
takes_back() { deploy "$reverted"; }
stays() {
  [ "$T_RC" != 0 ] && ! grep -qE 'migrations:migrate| up -d' "$DEPLOY_CALLS" || printf 'A RELEASE THAT CANNOT SERVE IS LET THROUGH; '
  [ "$(basename "$(readlink "$place/current")")" = "$listed" ] && [ "$(cat "$DEPLOY_CALLS.live")" = "sha-${listed:0:12}" ] || printf 'the running release was touched'
}
FAIL_REFUSED=1 FAIL_LEAST=25 fail_table 'a release that takes a migration back is refused' back takes_back stays
finish
