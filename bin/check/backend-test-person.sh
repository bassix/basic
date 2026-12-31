#!/bin/bash
# Second configuration of the identity tests (plan/30-features/31-identity.md R-31-106, AK-31-32): every test class
# that boots the probe kernel and does not choose its customer model itself runs once more with the customer area
# available (TEST_CUSTOMER_MODEL=person, read by tests/Support/ProbeKernel.php). A class that names PersonKernel or
# TodayKernel runs the same in both configurations and is left out; so is the default kernel, which never has the area.
# The classes are found by their source, so a new test of the probe kernel joins without a list to keep.
# Usage: bin/check/backend-test-person.sh [phpunit option…]     for example --stop-on-failure
#        bin/check/backend-test-person.sh --list                 prints the classes and runs nothing
# SQLite unless DB and DATABASE_URL select a server database, as for bin/check/backend-test.sh, which runs this script
# after its own tests on SQLite. BACKEND_TEST_SUITES=<suite>[,<suite>…] keeps the classes of these suites (tests/<Suite>/),
# so that the two jobs of the pipeline share this run as they share the first one.
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/resource-gate.sh"

[ -f "$BASIC_ROOT/backend/composer.json" ] || {
	echo "SKIP backend-test-person: backend/composer.json is missing"
	exit 0
}
[ -f "$BASIC_ROOT/backend/vendor/autoload.php" ] || die "backend/vendor is missing, backend-test-person cannot run (cd backend && composer install)"
require_cmd php
cd "$BASIC_ROOT/backend" || exit 1

# Fails closed: an empty selection would turn the second configuration green without a test.
classes=$(grep -rlE 'ProbeKernel' tests --include='*Test.php' | LC_ALL=C sort | while IFS= read -r file; do
	grep -qE 'PersonKernel|TodayKernel' "$file" || printf '%s\n' "$file"
done)
[ -n "$classes" ] || die "no test class boots the probe kernel; the second configuration would test nothing"
case "${BACKEND_TEST_SUITES:-}" in
'') ;;
*[!A-Za-z,]*) die "BACKEND_TEST_SUITES holds characters outside suite names" ;;
*)
	classes=$(printf '%s\n' "$classes" | grep -E "^tests/($(printf '%s' "$BACKEND_TEST_SUITES" | tr ',' '|'))/") || {
		echo "backend-test-person: the suites $BACKEND_TEST_SUITES hold no class of the probe kernel"
		exit 0
	}
	;;
esac

if [ "${1:-}" = --list ]; then
	printf '%s\n' "$classes"
	exit 0
fi

case "${DB:-sqlite}" in
sqlite) ;;
mariadb | postgres) [ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is required for server database tests" ;;
*) die "Unknown DB, expected sqlite, mariadb or postgres" ;;
esac
resource_gate "PHPUnit person model" || exit 1
# The class paths hold no blanks (the selection above is file names under tests/).
# shellcheck disable=SC2086
DB=${DB:-sqlite} TEST_CUSTOMER_MODEL=person php vendor/bin/phpunit "$@" $classes
