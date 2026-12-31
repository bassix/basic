#!/bin/bash
# Job `license-check` (plan/10-foundation/14-pipeline.md R-14-18): production dependencies against the license allowlist.
# Composer (backend/): every dependency must carry at least one licence of the allowlist; an unknown or excluded licence
# fails the job. LGPL and other copyleft licences are not on the list: a runtime library under such a licence needs a
# justified entry in ALLOWED below. Needs the installed dependencies (composer reads vendor/).
# npm (frontend/): tools/license-check.mjs walks the dependency tree in frontend/node_modules (SPDX expressions with
# grouping, unresolved dependencies fail, justified exceptions in tools/license-lib.mjs). A second walk covers the
# test/build tree (devDependencies): a licence outside the allowlist there needs a reviewed DEV_EXCEPTIONS entry
# (package name and exact licence, tools/license-lib.mjs; axe is the product owner decision #185).
# Subject: backend/composer.json or frontend/package.json; without both SKIP.
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/frontend.sh"

ALLOWED='MIT BSD-2-Clause BSD-3-Clause Apache-2.0 ISC 0BSD CC0-1.0 Unlicense'

if [ ! -f "$BASIC_ROOT/backend/composer.json" ] && [ ! -f "$BASIC_ROOT/frontend/package.json" ]; then
	echo "SKIP license-check: neither backend/composer.json nor frontend/package.json"
	exit 0
fi

# composer_licenses checks the Composer dependencies; returns 1 for licences outside the allowlist.
composer_licenses() {
	[ -f "$BASIC_ROOT/backend/vendor/autoload.php" ] || die "backend/vendor is missing, license-check cannot run (cd backend && composer install)"
	require_cmd composer jq
	local report bad count
	report=$(cd "$BASIC_ROOT/backend" && composer licenses --format=json --no-interaction 2>/dev/null) || die "composer licenses failed"
	# A report that is not the expected shape must never pass as "all licences fine".
	printf '%s' "$report" | jq -e '(.dependencies | type == "object") and ([.dependencies[] | .license | type == "array"] | all)' >/dev/null ||
		die "composer licenses returned an unexpected report (missing dependencies or licence list)"
	bad=$(printf '%s' "$report" | jq -r --arg allowed "$ALLOWED" '
		($allowed | split(" ")) as $ok
		| .dependencies | to_entries[]
		| select((.value.license | map(. as $l | $ok | index($l) != null) | any) | not)
		| "\(.key) \(.value.version): \(.value.license | join(", ") | if . == "" then "no licence" else . end)"') ||
		die "licence evaluation failed"
	count=$(printf '%s' "$report" | jq '.dependencies | length') || die "licence evaluation failed"
	if [ -n "$bad" ]; then
		echo "Licences outside the allowlist ($ALLOWED):"
		printf '%s\n' "$bad"
		return 1
	fi
	echo "license-check: $count Composer packages, all under the allowlist"
}

rc=0
if [ -f "$BASIC_ROOT/backend/composer.json" ]; then
	echo "== backend (Composer)"
	composer_licenses || rc=1
fi
if [ -f "$BASIC_ROOT/frontend/package.json" ]; then
	frontend_install || die "yarn install --immutable failed"
	echo "== frontend (npm)"
	yarn_run license:check || rc=1
fi
# Installed trees omit optional packages for other platforms.
node "$(dirname "$0")/license-inventory.mjs" "$BASIC_ROOT" || rc=1
exit "$rc"
