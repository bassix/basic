#!/usr/bin/env bash
# basic · (issue #25) runs a test command in the current directory, shows its output
# and passes its exit code through. A successful run that reports skipped, incomplete, todo or expected-failure tests
# fails. Currently unused helper: phpunit.dist.xml natively fails skipped and incomplete PHPUnit tests;
# the shared check scripts own today's test commands.
# Usage: .gitea/scripts/test-step.sh <command> [<arg>…]
set -uo pipefail
SKIPPED_TESTS_RE='(Skipped|Incomplete): [1-9]|(^|[^0-9])[1-9][0-9]* (skipped|todo|xfailed|xpassed)'
[ $# -gt 0 ] || { echo "usage: test-step.sh <command> [<arg>…]" >&2; exit 2; }
out="$(mktemp)" || exit 2
trap 'rm -f "$out" "$out.hit"' EXIT
"$@" 2>&1 | tee "$out"
rc=${PIPESTATUS[0]}
[ "$rc" -eq 0 ] || exit "$rc"
esc="$(printf '\033')"
if LC_ALL=C sed "s/${esc}\[[0-9;?]*[A-Za-z]//g" "$out" | LC_ALL=C grep -a -E "$SKIPPED_TESTS_RE" > "$out.hit"; then
  echo "FAIL: skipped, incomplete or expected-failure tests reported - not accepted (NFR-QA-008 GQ-03): $(sed -n 1p "$out.hit")"
  exit 1
fi
exit 0
