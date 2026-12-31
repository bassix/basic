#!/bin/bash
# bin/deploy-admin.sh ... back, which people start as root (#2095): every call of a tool fails once; and what has to be refused on a closed site stays
# refused. The other commands are in deploy-admin-fail and deploy-admin-fail-adopt.
# The releases come from bin/deploy-root.sh and bin/deploy-host.sh; the stand also copies mcr/tools/ensure-role-accounts.mjs and mcr/server.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-admin-fail.sh"

kept=running wanted=$second
back() { admin '1\ndevelop\n' dev acme-dev back; }
fail_table 'back' again back finished "$ancestry|^git -C [^ ]*/mirror.git show"
stays() {
  ! ran || echo 'IT DEPLOYS'
  [ "$(runs)" = "$third" ] || echo 'the link changed'
  [ "$T_RC" != 0 ] || echo 'success'
  [ -s "$T_ERR" ] || grep -q '^Stopped, nothing was changed' "$T_OUT" || echo 'no message'
}
kept=closed
repeat() { admin 'develop\n' dev acme-dev again; }
export FAIL_REFUSED=1
fail_table 'back on a closed site is refused' again back stays
fail_table 'again on a closed site with the version only is refused' again repeat stays
finish
