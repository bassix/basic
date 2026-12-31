#!/bin/bash
# Test of .gitea/scripts/backend-tests-scope.sh (#1057): the tier of the backend SQLite tests on a pull request.
# Real local repositories (an origin with `develop` and a clone with a feature branch) stand in for the checkout of a job.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/.gitea/scripts/backend-tests-scope.sh"
# A full CI run must still test the ordinary PR tier.
unset CI_SCOPE_FULL

g() {
	git -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null -c commit.gpgsign=false -C "$WORK" "$@"
}
ORIGIN="$T_DIR/origin.git"
WORK="$T_DIR/work"
git -c init.templateDir= init -q --bare -b develop "$ORIGIN"
git -c init.templateDir= clone -q "$ORIGIN" "$WORK" 2>/dev/null
for d in Mail Identity Site Demo Shared Blog; do mkdir -p "$WORK/backend/tests/Unit/$d"; done
mkdir -p "$WORK/backend/tests/Integration/Mail" "$WORK/backend/tests/Functional/Identity" "$WORK/backend/tests/Integration/Demo"
mkdir -p "$WORK/backend/src/Core/Mail" "$WORK/backend/src/Core/News" "$WORK/backend/src/Core/Shared" "$WORK/backend/src/Project/Demo"
printf 'x\n' >"$WORK/README.md"
g add -A 2>/dev/null
touch "$WORK/backend/tests/Unit/Mail/.keep" "$WORK/backend/tests/Integration/Mail/.keep" "$WORK/backend/tests/Functional/Identity/.keep" \
	"$WORK/backend/tests/Unit/Identity/.keep" "$WORK/backend/tests/Unit/Site/.keep" "$WORK/backend/tests/Unit/Shared/.keep" "$WORK/backend/tests/Unit/Blog/.keep" "$WORK/backend/tests/Unit/Demo/.keep" "$WORK/backend/tests/Integration/Demo/.keep"
g add -A
g commit -qm base
g push -q origin HEAD:develop 2>/dev/null
g fetch -q origin

# scope <event> <base> <file…>: the feature branch changes the files (appending a line), then the script decides.
scope() {
	local event=$1 base=$2 f
	shift 2
	g checkout -q -B feat origin/develop 2>/dev/null
	for f in "$@"; do
		mkdir -p "$WORK/$(dirname "$f")"
		printf 'change\n' >>"$WORK/$f"
	done
	g add -A
	g commit -qm change --allow-empty
	: >"$T_DIR/output"
	# Local-diff cases own every pipeline input; only the label cases opt into the full tier.
	(cd "$WORK" && env -u GITHUB_BASE_REF -u GITHUB_EVENT_NAME -u CI_HEAD_SHA -u CI_PR_NUMBER \
		-u GITHUB_TOKEN -u GITHUB_REPOSITORY -u GITHUB_API_URL -u GITHUB_SERVER_URL \
		-u FETCH_BASE_DEPTH -u FETCH_BASE_ROUNDS CI_SCOPE_API=false CI_SCOPE_FULL="${CI_SCOPE_FULL:-false}" \
		GITHUB_OUTPUT="$T_DIR/output" CI_SCOPE_EVENT=$event CI_SCOPE_BASE=$base "$SCRIPT") >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}
tier_of() { sed -n 's/^tier=//p' "$T_DIR/output"; }
modules_of() { sed -n 's/^modules=//p' "$T_DIR/output"; }

echo "# events that run everything"
CI_SCOPE_FULL=true scope pull_request develop backend/src/Core/Mail/A.php
assert_rc 0 "ci:full tier exits successfully"
assert_eq full "$(tier_of)" "ci:full runs every backend test for a module-only change"
assert_eq '' "$(modules_of)" "ci:full does not leave a narrowed module selection"
CI_SCOPE_FULL=false scope pull_request develop backend/src/Core/Mail/A.php
assert_eq critical "$(tier_of)" "removing ci:full restores the critical backend tier"
scope schedule develop backend/src/Core/Mail/A.php
assert_eq full "$(tier_of)" "the nightly run is full"
scope workflow_dispatch develop backend/src/Core/Mail/A.php
assert_eq full "$(tier_of)" "a manual run is full"
scope pull_request main backend/src/Core/Mail/A.php
assert_eq full "$(tier_of)" "a pull request to main is full"
scope pull_request develop
assert_eq full "$(tier_of)" "an empty diff fails open to full"

echo "# module selection on a pull request to develop"
scope pull_request develop backend/src/Core/Mail/A.php
assert_rc 0 "script exits 0"
assert_eq critical "$(tier_of)" "a module change is critical plus its module"
assert_eq Mail "$(modules_of)" "the module is named"
scope pull_request develop backend/src/Core/Mail/A.php backend/tests/Functional/Identity/B.php backend/src/Core/Mail/Deep/C.php
assert_eq 'Mail Identity' "$(modules_of)" "several modules, each once, in change order of the sorted diff"
scope pull_request develop backend/tests/Integration/Mail/DispatcherTest.php
assert_eq Mail "$(modules_of)" "a changed test selects its module"
scope pull_request develop backend/src/Project/Demo/Seed.php
assert_eq Demo "$(modules_of)" "a project module selects its tests"
scope pull_request develop backend/src/Core/News/N.php
assert_eq critical "$(tier_of)" "a module without tests stays critical"
assert_eq '' "$(modules_of)" "and selects no module"

echo "# paths that widen to the full suite"
for f in backend/src/Core/Shared/S.php backend/src/Kernel.php backend/config/services.yaml backend/migrations/sqlite/core/V1.php \
	backend/composer.lock backend/composer.json backend/phpunit.dist.xml backend/tests/bootstrap.php backend/tests/Support/Helper.php \
	backend/tests/Architecture/DeptracGateTest.php backend/templates/core/mail.twig backend/src/Other.php backend/unknown.txt backend/deptrac.yaml \
	fixtures/demo.json content/legal/terms.md docs/api/openapi.json docs/permissions.md Makefile frontend/libs/project/site.ts; do
	scope pull_request develop backend/src/Core/Mail/A.php "$f"
	assert_eq full "$(tier_of)" "$f runs the full suite"
done

echo "# paths that do not widen"
for f in .gitea/workflows/ci.yml bin/check/scripts.sh frontend/src/app.ts docs/ci.md README.md plan/README.md design/tokens.json backend/phpstan.dist.neon backend/src/Project/README.md \
	.env.dist docker-compose.yaml docker/nginx/conf.d/site.conf frontend/libs/core/i18n/de/core.json; do
	scope pull_request develop "$f"
	assert_eq critical "$(tier_of)" "$f keeps the critical tier"
	assert_eq '' "$(modules_of)" "$f selects no module"
done

echo "# files outside backend/ that backend tests read (#2317)"
scope pull_request develop frontend/libs/core/i18n/pl/admin.json
assert_eq critical "$(tier_of)" "a text file a backend test reads keeps the critical tier"
assert_eq Shared "$(modules_of)" "and selects the module of that test"
scope pull_request develop frontend/libs/core/testing/markdown-tables.json design/tokens.email.json
assert_eq 'Mail Blog Site' "$(modules_of)" "every module that reads a changed file, in the order of the diff"

# The list against the real tests: every path outside backend/ that a test names must select the module of that test. A path that ends
# in a slash is completed by a variable in the test, so an entry below it is enough.
. "$T_ROOT/.gitea/scripts/backend-test-sources.sh"
grep -rnoE "'(/?\.\.)*/(frontend|design|docs|bin/build-out-conformance|bin/check|docker)/[^']+'" "$T_ROOT"/backend/tests/{Unit,Integration,Functional} --include='*.php' |
	sed -E "s#^$T_ROOT/backend/tests/##; s#^([A-Za-z]+)/([A-Za-z]+)/[^:]*:[0-9]+:'(/?\.\.)*/#\2 #; s#'\$##" | sort -u >"$T_DIR/reads"
[ "$(wc -l <"$T_DIR/reads" | tr -d ' ')" -ge 20 ] && pass "the paths are read out of the tests" || fail "the paths are read out of the tests" "$(cat "$T_DIR/reads")"
missing=''
while read -r module path; do
	case "$path" in docs/api/* | docs/permissions.md | frontend/libs/project/site.ts) continue ;; esac
	case "$path" in
	*/) grep -qF "	$path" "$T_ROOT/.gitea/scripts/backend-test-sources.sh" && continue ;;
	bin/build-out-conformance) path=$path/x ;;
	esac
	backend_source_modules "$path"
	case " $BACKEND_SOURCE_MODULES " in *" $module "*) ;; *) missing="$missing $module:$path" ;; esac
done <"$T_DIR/reads"
assert_eq '' "$missing" "every file outside backend/ that a test reads selects the module of that test (backend-test-sources.sh)"
# The Compose files and .env.dist select no module. A pull request that changes one still runs the critical tier, so only a critical class
# may read them; any other reader needs an entry in backend-tests-scope.sh.
grep -rlE "'(/?\.\.)*/(docker-compose[^/']*|\.env\.dist)'" "$T_ROOT"/backend/tests/{Unit,Integration,Functional} --include='*.php' >"$T_DIR/root-readers"
assert_contains "$T_DIR/root-readers" 'MediaIsolationTest.php' "the readers of the Compose files are found"
missing=''
while read -r f; do
	grep -qF "#[Group('critical')]" "$f" || missing="$missing ${f#"$T_ROOT/backend/tests/"}"
done <"$T_DIR/root-readers"
assert_eq '' "$missing" "every class that reads a Compose file or .env.dist is critical"
finish
