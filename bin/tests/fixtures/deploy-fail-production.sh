# shellcheck shell=bash
# The production stack of deploy-fail-prod, deploy-fail-prod-ordinary and deploy-fail-prod-listed (#2793): the frame and the judge of the site are in
# deploy-fail.sh. Sourced after lib.sh.
. "$T_ROOT/bin/tests/fixtures/deploy-fail.sh"
place=$prod former=''
first=$(release ''); keep

one_release() { # the first release runs, an ordinary one and one with a listed migration are ready
  back; deploy "$first"; former=$first
  assert_rc 0 'the first deployment succeeds'
  ordinary=$(release ''); listed=$(release Version20270115120000); keep
}
