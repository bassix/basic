#!/bin/bash
# Guard (#1078): the starter carries no customer names. Forbidden names, one regex per line, live in the
# ignored private file .customer-names.local (override: CUSTOMER_NAMES_FILE). Without the file this is a no-op.
set -u
. "$(dirname "$0")/../lib/common.sh"
list="${CUSTOMER_NAMES_FILE:-$BASIC_ROOT/.customer-names.local}"
if [ ! -f "$list" ]; then
	echo "SKIP customer-names: no private list ($(basename "$list"))"
	exit 0
fi
patterns=$(grep -vE '^[[:space:]]*(#|$)' "$list")
[ -n "$patterns" ] || { echo "SKIP customer-names: private list is empty"; exit 0; }
cd "$BASIC_ROOT" || exit 1
hits=$(git grep -nIiE -f <(printf '%s\n' "$patterns") -- . ':(exclude).customer-names.local' | cut -d: -f1,2)
if [ -n "$hits" ]; then
	printf 'customer name in %s\n' $hits
	echo "FAIL customer-names: remove the names above (use neutral names such as acme-shop)" >&2
	exit 1
fi
echo "customer-names: ok"
