#!/bin/bash
# bin/check/customer-names.sh: no-op without the private list, fails on a tracked match, passes otherwise (#1078).
# The list is a temporary file; no real customer name appears here.
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/check/customer-names.sh"
L="$T_DIR/names"

run env CUSTOMER_NAMES_FILE="$T_DIR/absent" "$SCRIPT"
assert_rc 0 "without a private list the guard is a no-op"
assert_contains "$T_OUT" "SKIP" "the skip is announced"

# The bracket keeps this test file itself from matching the pattern.
printf '# comment\n\nzzfake[c]ustomer\n' >"$L"
run env CUSTOMER_NAMES_FILE="$L" "$SCRIPT"
assert_rc 0 "a name that no tracked file contains passes"

printf 'customer-names\\.sh\n' >"$L"
run env CUSTOMER_NAMES_FILE="$L" "$SCRIPT"
assert_rc 1 "a name found in a tracked file fails"
assert_contains "$T_OUT" "bin/check/secret-scan.sh" "the offending file is listed"

finish
