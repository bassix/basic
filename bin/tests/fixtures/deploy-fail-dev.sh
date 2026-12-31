# shellcheck shell=bash
# The dev stack of deploy-fail, deploy-fail-ordinary and deploy-fail-listed (#2793): the frame and the judge of the site are in deploy-fail.sh. The three
# suites hold the kinds of a deployment on dev; each runs in one of them. Sourced after lib.sh.
. "$T_ROOT/bin/tests/fixtures/deploy-fail.sh"
place=$base former=''
first=$(release ''); keep

two_releases() { # the first release and one more run, then an ordinary one and one with a listed migration are ready
  export STUB_CONTAINERS_OF=basic-dev # from here on the stack of dev has containers of its own
  back; deploy "$first"; former=$(release ''); deploy "$former"
  assert_rc 0 'two deployments succeed'
  ordinary=$(release ''); listed=$(release Version20270115120000)
  keep
}
