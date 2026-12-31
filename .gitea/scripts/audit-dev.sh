#!/usr/bin/env bash
# basic · (issue #25) informational audit of all frontend dependencies including dev
# prints the result and a notice, never fails the job. Production auditing stays in the shared check scripts'
# audit mode; this helper is retained for future audit consumers and is not an additional CI check.
# Runs in frontend/.
set -uo pipefail
rc=0
corepack yarn npm audit --recursive --severity high || rc=$?
if [ "$rc" -ne 0 ]; then
  echo "::notice::yarn npm audit (dev) reports findings or could not run (exit $rc) - informational, see the output above"
fi
exit 0
