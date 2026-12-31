#!/bin/bash
# A stand-in for backend/bin/erasure-list-check.php (#2626), called by the php and docker of a test with the name of the list, the list on standard input.
# The rules are the ones of the application and need its PHP, which the tooling may not have: ErasureListCheckTest has them. Here a list is damaged when its
# last line is cut or a line is an empty object. LIST_CHECK_REAL names a real PHP: then the real program answers, if this PHP is new enough.
# STUB_LIST_CHECK=fails, or a list that says so: nobody can look; odd: it says something that nobody knows.
PATH=${FAIL_PLAIN:-$PATH} # its own calls are none of the script (fail-once.sh)
root=$(cd "$(dirname "$0")/../../.." && pwd)
[ -f "$root/backend/bin/erasure-list-check.php" ] || { echo 'there is no such program' >&2; exit 1; }
case "$1" in deletions|newsletter-erasures|newsletter-withdrawals|account-erasures) ;; *) exit 2 ;; esac
case "${STUB_LIST_CHECK:-}" in fails) echo 'Fatal error' >&2; exit 255 ;; odd) echo 'something else'; exit 0 ;; esac
if [ -n "${LIST_CHECK_REAL:-}" ] && "$LIST_CHECK_REAL" -r 'exit(PHP_VERSION_ID >= 80300 ? 0 : 1);' < /dev/null; then exec "$LIST_CHECK_REAL" "$root/backend/bin/erasure-list-check.php" "$1"; fi
text=$(cat; echo .)
case "$text" in 'nobody can look.') exit 255 ;; *[!$'\n'].) echo 'damaged: the last line is cut' ;; *'{}'*) echo 'damaged: an empty object' ;; *) echo whole ;; esac
