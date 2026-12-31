#!/bin/bash
# Test tier of the backend SQLite job on a pull request (#1057, docs/ci.md "Backend test tiers").
# Usage: .gitea/scripts/backend-tests-scope.sh
# Environment: GITHUB_EVENT_NAME, CI_SCOPE_BASE (github.base_ref), CI_SCOPE_FULL (ci:full label), GITHUB_OUTPUT.
#
# It writes `tier=full|critical` and `modules=<names>` to $GITHUB_OUTPUT; bin/check/backend-test.sh reads them through
# BACKEND_TEST_TIER and BACKEND_TEST_MODULES.
#   full      every test (all of backend/tests, the multi-process ones included).
#   critical  the PHPUnit group `critical` (security, contact and mail, publication, data safety, public contracts,
#             all unit tests) plus, in `modules`, the remaining tests of every module whose files changed.
# Full runs when
#   - the event is not a pull request (nightly schedule, workflow_dispatch) or the pull request targets anything but
#     `develop` (a PR to `main` is the release gate), or the PR has the `ci:full` label,
#   - the diff `origin/<base>...HEAD` cannot be computed or is empty (fail open),
#   - a shared path changed: backend/src/Core/Shared/, backend/src/Kernel.php, anything else directly below backend/src/
#     that is not a module, backend/config/, backend/migrations/, backend/templates/, backend/composer.*,
#     backend/phpunit.dist.xml, backend/tests/bootstrap.php, backend/tests/Support/, backend/tests/Architecture/, or a
#     backend path this script does not know.
# Otherwise a changed backend/src/Core/<Module>/ (or backend/src/Project/<Module>/) and a changed
# backend/tests/{Unit,Integration,Functional}/<Module>/ select the module; a module without a tests directory selects
# nothing beyond `critical`. A file outside backend/ that a test reads selects the module of that test (backend-test-sources.sh,
# #2317). Other pipeline files (.gitea/, bin/), .env.dist, the Compose files, docker/, the frontend, design/, mcr/, plan/, other docs, Markdown files and
# the PHPStan, Rector and CS-Fixer configuration do not widen the selection: the critical group always runs.
# Bash 3.2 compatible (bin/check/scripts.sh checks the syntax).
set -u

out=${GITHUB_OUTPUT:-}
event=${CI_SCOPE_EVENT:-${GITHUB_EVENT_NAME:-}}
base=${CI_SCOPE_BASE:-${GITHUB_BASE_REF:-}}

# emit <tier> <modules> <reason> reports the decision and ends the script.
emit() {
	echo "backend-tests-scope: tier=$1${2:+ modules=$2} ($3)"
	if [ -n "$out" ]; then
		{
			echo "tier=$1"
			echo "modules=$2"
		} >>"$out"
	fi
	exit 0
}

[ "$event" = pull_request ] || emit full '' "event '${event:-unknown}' runs everything"
[ "$base" = develop ] || emit full '' "pull request to '${base:-unknown}' runs everything"
[ "${CI_SCOPE_FULL:-false}" != true ] || emit full '' 'pull request labeled ci:full runs everything'

root=$(git rev-parse --show-toplevel 2>/dev/null) || emit full '' 'not a git work tree; fail open'
cd "$root" || emit full '' 'repository root not enterable; fail open'
here=$(cd "$(dirname "$0")" && pwd)
list=$(mktemp "${TMPDIR:-/tmp}/backend-tests-scope.XXXXXX") || emit full '' 'no temporary file; fail open'
trap 'rm -f "$list"' EXIT
# The changed paths come from changed-files.sh as in ci-scope.sh (#1883, #2317): no fetch of the base branch. Otherwise the local diff
# below runs as before.
if apilog=$("$here/changed-files.sh" 2>&1 >"$list"); then
	echo "backend-tests-scope: $apilog"
else
	echo "backend-tests-scope: changed paths from a fetch of $base and the local diff: $apilog" >&2
	: >"$list"
	# a shallow checkout (#1741) gets the base branch and the history of the merge base here. The diff is trusted only in the plain
	# case: the helper succeeded (and, in a shallow repository, confirmed a merge base) and exactly one merge base exists. Anything
	# else could let an older commit stand in for the merge base and hide changes, so everything runs and no diff is computed.
	fetched=$(sh "$here/fetch-base.sh" "$base" 2>&1) || {
		printf '%s\n' "$fetched" >&2
		emit full '' 'merge base not proven complete (fetch-base.sh failed); fail open'
	}
	if [ -s "$(git rev-parse --git-path shallow)" ]; then
		case "$fetched" in *'share a merge base'*) ;; *) emit full '' 'merge base not proven complete (no confirmation of fetch-base.sh); fail open' ;; esac
	fi
	mbs=$(git merge-base --all "origin/$base" HEAD 2>/dev/null) || emit full '' "merge base not proven complete (no merge base with origin/$base); fail open"
	[ "$(printf '%s\n' "$mbs" | grep -c .)" = 1 ] || emit full '' 'merge base not proven complete (more than one merge base); fail open'
	git diff --name-only --no-renames -z "$mbs" HEAD >"$list" 2>/dev/null || emit full '' "diff $mbs..HEAD not computable; fail open"
fi
[ -s "$list" ] || emit full '' "diff origin/$base...HEAD is empty; fail open"

. "$here/backend-test-sources.sh" || emit full '' 'backend-test-sources.sh is not readable; fail open'

modules=' '
count=0
add_module() {
	[ -d "backend/tests/Unit/$1" ] || [ -d "backend/tests/Integration/$1" ] || [ -d "backend/tests/Functional/$1" ] || return 0
	case "$modules" in *" $1 "*) ;; *) modules="$modules$1 " ;; esac
}
while IFS= read -r -d '' f; do
	count=$((count + 1))
	backend_source_modules "$f"
	for module in $BACKEND_SOURCE_MODULES; do add_module "$module"; done
	case "$f" in
	backend/src/Core/Shared/* | backend/src/Kernel.php | backend/config/* | backend/migrations/* | backend/templates/*) emit full '' "shared path $f changed" ;;
	backend/composer.json | backend/composer.lock | backend/symfony.lock | backend/phpunit.dist.xml | backend/deptrac.yaml) emit full '' "$f changed" ;;
	backend/tests/bootstrap.php | backend/tests/Support/* | backend/tests/Architecture/* | backend/tests/object-manager.php) emit full '' "shared test code $f changed" ;;
	backend/tests/Fixtures/*) emit full '' "test fixtures changed" ;;
	backend/src/Core/*/* | backend/src/Project/*/*)
		module=${f#backend/src/*/}
		add_module "${module%%/*}"
		;;
	backend/tests/Unit/*/* | backend/tests/Integration/*/* | backend/tests/Functional/*/*)
		module=${f#backend/tests/*/}
		add_module "${module%%/*}"
		;;
	backend/phpstan.dist.neon | backend/rector.php | backend/.php-cs-fixer* | backend/.gitignore | backend/*.md | backend/src/Project/README.md) ;;
	backend/*) emit full '' "unmapped backend path $f changed" ;;
	# Paths that cannot change what a backend test sees, apart from the files of backend-test-sources.sh. Anything else outside backend/
	# (fixtures/, content/, docs/api/, docs/permissions.md, the other root files) is read by backend tests, so it runs the full suite.
	# No backend test reads .env.dist; the Compose files and docker/ are read by MediaIsolationTest only, which is critical (#2317).
	frontend/libs/project/site.ts) emit full '' "$f is read by SiteLanguagesConfigTest" ;;
	fixtures/* | content/* | docs/api/* | docs/permissions.md) emit full '' "$f is read by backend tests" ;;
	.gitea/* | bin/* | frontend/* | design/* | mcr/* | .agents/* | plan/* | *.md) ;;
	.env.dist | docker-compose* | docker/*) ;;
	docs/*) ;;
	*) emit full '' "unmapped path $f may be read by backend tests" ;;
	esac
done <"$list"
modules=$(echo $modules)
emit critical "$modules" "$count changed file(s)${modules:+; module tests selected by the changed files}"
