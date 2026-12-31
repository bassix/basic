#!/bin/bash
# Change-based job selection of the pull request pipeline (#1056, docs/ci.md "What runs when").
# Usage: .gitea/scripts/ci-scope.sh <backend|frontend|e2e|visual|conformance|docs|deps|tooling>
#        .gitea/scripts/ci-scope.sh complete   exit 0 when this run tests everything, whatever changed, otherwise 1; one line says why
# Environment: GITHUB_EVENT_NAME, CI_SCOPE_BASE (github.base_ref), CI_SCOPE_FULL (ci:full label), GITHUB_HEAD_REF, CI_PR_BODY (the
# description of a release or hotfix pull request), GITHUB_OUTPUT.
#
# It runs as the first step after the checkout of a job and writes `run=true|false` to $GITHUB_OUTPUT. Every later step of
# the job carries `if: steps.scope.outputs.run != 'false'`, so a job whose area is untouched ends green within seconds and
# still reports its required context. The area `tooling` also writes `tests=all|<names>`: the shell self-tests of
# bin/tests/ to run (the job always runs the critical ones); bin/check/scripts.sh reads the list through CI_SCRIPT_TESTS.
#
# Everything runs (`run=true`, `tests=all`) when
#   - the event is not a pull request (nightly schedule, workflow_dispatch) or the pull request targets anything but
#     `develop` (a PR to `main` is the release gate), or the PR has the `ci:full` label. One exception (#2611, #3068): a pull request
#     from release/vX.Y.Z or hotfix/* into main that names a full run which has tested its code already (release-cover.sh). It runs `docs` and `tooling`, the areas
#     that a release file can break, and `deps`, because an advisory can be newer than that run; the other areas end green and name it,
#   - the diff `origin/<base>...HEAD` cannot be computed or is empty (fail open),
#   - a pipeline-defining path changed: .gitea/, bin/check/, bin/lib/, docker/, docker-compose*, .env.dist, lockfiles
#     and package manifests (this decides `run` of the jobs; the self-tests are chosen as described below).
# Otherwise a path maps to areas: backend/ to backend; frontend/ and design/ to frontend; docs/handbook/ to docs
# and frontend; docs/api/, docs/permissions.md
# and fixtures/ to backend and frontend (the API contract and the demo sets are read by both); content/ (the legal templates) to
# backend, frontend and docs; other docs/, plan/ and
# Markdown files to docs; bin/, mcr/ and .agents/ to tooling; any other path to all areas. A file outside backend/ that a backend
# test reads also selects backend (backend-test-sources.sh, #2317). `deps` (Licenses, Audit) is
# affected by the manifests and lockfiles above and by the licence policy files only. `e2e` (the PR smoke job, #1057) is
# affected when backend or frontend is. `visual` (the style guide screenshots, #1260) is affected by everything the visual specs render: the
# libraries, the public app, the design tokens, the frontend dependencies and the visual specs. `conformance` (the job Build-out · Profile,
# #2317) is affected by what a build-out is made from and builds: the scripts that create it, the brand and token tools, and the starter's
# copies of the files that belong to a project.
#
# Shell self-test tiers (area tooling, PR to develop; #1057): the critical suites listed in bin/tests/critical.txt always run
# (deploy, release, backup and restore, starter, the merge gate, the repository guards), plus the affected suites: the test
# of a changed script (bin/<x>.sh to bin/tests/<x>.test.sh), a changed test itself, every test whose text mentions a changed
# script or path (a directory only from two levels deep), and for a changed shared source (bin/lib/, bin/_*.sh, bin/check/,
# .gitea/scripts/) the suites of every script that mentions it, followed through up to four levels of sourcing. Only a
# changed test harness (bin/tests/ files that are no suite: lib.sh, run.sh, stubs, fixtures, critical.txt) runs them all.
# The nightly run, manual runs and every PR to `main` run the full set, which catches a dependency this textual selection
# misses.
# Bash 3.2 compatible (bin/check/scripts.sh checks the syntax).
set -u

area=${1:-}
case "$area" in
backend | frontend | e2e | visual | conformance | docs | deps | tooling | complete) ;;
*)
	echo 'Usage: ci-scope.sh <backend|frontend|e2e|visual|conformance|docs|deps|tooling|complete>' >&2
	exit 2
	;;
esac
out=${GITHUB_OUTPUT:-}
event=${CI_SCOPE_EVENT:-${GITHUB_EVENT_NAME:-}}
base=${CI_SCOPE_BASE:-${GITHUB_BASE_REF:-}}
CRITICAL_LIST=bin/tests/critical.txt

# emit <run> <tests> <reason> reports the decision and ends the script.
# Until a reliable diff exists, follow the job decision (complete runs and failed lookups).
customers=''
emit() {
	echo "ci-scope[$area]: run=$1${2:+ tests=$2} ($3)"
	if [ -n "$out" ]; then
		{
			echo "run=$1"
			if [ "$area" = conformance ]; then echo "customers=${customers:-$1}"; fi
			[ -z "$2" ] || echo "tests=$2"
		} >>"$out"
	fi
	exit 0
}
everything() {
	emit true "$([ "$area" = tooling ] && echo all)" "$1"
}

# complete: whatever changed, every job of this run does its work; REASON says why or why not. The jobs and the proof of a complete run
# (release-proof.sh) ask the same question, so the answer depends on the fixed inputs of the run alone: no API and no diff. The
# description is the one of the event, which stays the same for the whole run and for a rerun.
complete() {
	REASON="event '${event:-unknown}' runs everything"
	[ "$event" = pull_request ] || return 0
	REASON='pull request labeled ci:full runs everything'
	[ "${CI_SCOPE_FULL:-false}" != true ] || return 0
	REASON='pull request to develop runs what its changes affect'
	[ "$base" != develop ] || return 1
	REASON='release or hotfix pull request names a full run and may rely on it'
	case "$base/${GITHUB_HEAD_REF:-} ${CI_PR_BODY:-}" in main/release/*Full-Run:* | main/hotfix/*Full-Run:*) return 1 ;; esac
	REASON="pull request to '${base:-unknown}' runs everything"
}
if [ "$area" = complete ]; then
	complete && echo "$REASON" && exit 0
	echo "$REASON" >&2
	exit 1
fi
if complete; then everything "$REASON"; fi
if [ "$base" != develop ]; then
	case "$area" in
	docs | tooling) everything 'this area always runs on a pull request into main, because a release file can break it' ;;
	deps) everything 'this area always runs on a pull request into main, because an advisory can be newer than the full run' ;;
	esac
	if covered=$("$(dirname "$0")/release-cover.sh" 2>&1); then emit false '' "$covered"; fi
	everything "pull request into main without the evidence of a full run runs everything: $covered"
fi

root=$(git rev-parse --show-toplevel 2>/dev/null) || everything 'not a git work tree; fail open'
cd "$root" || everything 'repository root not enterable; fail open'
here=$(cd "$(dirname "$0")" && pwd)
list=$(mktemp "${TMPDIR:-/tmp}/ci-scope.XXXXXX") || everything 'no temporary file; fail open'
patterns=$(mktemp "${TMPDIR:-/tmp}/ci-scope.XXXXXX") || everything 'no temporary file; fail open'
trap 'rm -f "$list" "$patterns"' EXIT
# The changed paths come from changed-files.sh (#1883, #2317): the Gitea API, or for a large pull request the diff against the merge base
# the server names; neither fetches the base branch. Otherwise (no PR number, the API unreadable, CI_SCOPE_API=false) the local diff
# below runs as before. One log line names the source and the reason.
if apilog=$("$here/changed-files.sh" 2>&1 >"$list"); then
	echo "ci-scope[$area]: $apilog"
else
	echo "ci-scope[$area]: changed paths from a fetch of $base and the local diff: $apilog" >&2
	: >"$list"
	# a shallow checkout (#1741) gets the base branch and the history of the merge base here. The diff is trusted only in the plain
	# case: the helper succeeded (and, in a shallow repository, confirmed a merge base) and exactly one merge base exists. Anything
	# else could let an older commit stand in for the merge base and hide changes, so everything runs and no diff is computed.
	fetched=$(sh "$here/fetch-base.sh" "$base" 2>&1) || {
		printf '%s\n' "$fetched" >&2
		everything 'merge base not proven complete (fetch-base.sh failed); fail open'
	}
	if [ -s "$(git rev-parse --git-path shallow)" ]; then
		case "$fetched" in *'share a merge base'*) ;; *) everything 'merge base not proven complete (no confirmation of fetch-base.sh); fail open' ;; esac
	fi
	mbs=$(git merge-base --all "origin/$base" HEAD 2>/dev/null) || everything "merge base not proven complete (no merge base with origin/$base); fail open"
	[ "$(printf '%s\n' "$mbs" | grep -c .)" = 1 ] || everything 'merge base not proven complete (more than one merge base); fail open'
	git diff --name-only --no-renames -z "$mbs" HEAD >"$list" 2>/dev/null || everything "diff $mbs..HEAD not computable; fail open"
fi
[ -s "$list" ] || everything "diff origin/$base...HEAD is empty; fail open"

. "$here/backend-test-sources.sh" || everything 'backend-test-sources.sh is not readable; fail open'

customers=false
always=0 back=0 front=0 vis=0 conf=0 docs=0 tool=0 deps=0 tests_all=0 count=0 frontier=''
tests=' '
add_test() {
	[ -f "bin/tests/$1.test.sh" ] || return 0
	case "$tests" in *" $1 "*) ;; *) tests="$tests$1 " ;; esac
}
add_pattern() {
	[ -n "$1" ] && printf '%s\n' "$1" >>"$patterns"
}
# add_path_patterns <path>: the path and its directories of two levels or more.
add_path_patterns() {
	local dir=$1
	add_pattern "$1"
	while :; do
		case "$dir" in */*) dir=${dir%/*} ;; *) break ;; esac
		case "$dir" in */*) add_pattern "$dir" ;; esac
	done
}
# resolve_users <names>: the scripts that mention a shared source (grep for its file name), their own suites, and
# recursively the scripts that mention those when they are shared sources themselves.
resolve_users() {
	local level=0 queue=$1 next name hit hb seen=" $1 "
	while [ -n "$queue" ] && [ "$level" -lt 4 ]; do
		next=''
		for name in $queue; do
			for hit in $(grep -lF -- "$name" bin/*.sh bin/lib/* bin/check/*.sh .gitea/scripts/*.sh 2>/dev/null); do
				hb=${hit##*/}
				case "$seen" in *" $hb "*) continue ;; esac
				seen="$seen$hb "
				add_pattern "$hb"
				case "$hit" in
				bin/lib/* | bin/check/* | .gitea/scripts/* | bin/_*) next="$next $hb" ;;
				*) add_test "${hb%.sh}" ;;
				esac
			done
		done
		queue=$next
		level=$((level + 1))
	done
}

while IFS= read -r -d '' f; do
	count=$((count + 1))
	case "$f" in
	.gitea/* | bin/check/* | bin/lib/* | docker/* | docker-compose* | .env.dist | \
		composer.json | */composer.json | composer.lock | */composer.lock | package.json | */package.json | yarn.lock | */yarn.lock | .yarnrc.yml | */.yarnrc.yml)
		always=1
		;;
	esac
	case "$f" in
	composer.json | */composer.json | composer.lock | */composer.lock | package.json | */package.json | yarn.lock | */yarn.lock | .yarnrc.yml | */.yarnrc.yml | frontend/tools/license*) deps=1 ;;
	esac
	# visual (#1260): everything the visual specs render (the public app, the libraries it builds from, tokens, fixtures of the
	# synthetic API) and the dependencies of the build; only the admin app and the other e2e specs are left out
	case "$f" in
	frontend/libs/* | frontend/apps/public/* | frontend/e2e/visual/* | frontend/e2e/helpers/* | \
		frontend/e2e/server/styleguide-api.mjs | frontend/tools/tokens/* | frontend/package.json | frontend/yarn.lock | \
		frontend/.yarnrc.yml | design/* | bin/e2e-visual.sh) vis=1 ;;
	esac
	# conformance (#2317): the inputs of the step `profile` in bin/build-out-conformance.sh: every file that the scripts of this step copy,
	# search, change or run, and every file that `yarn tokens:build` imports. bin/tests/ci-scope.test.sh reads both out of the scripts and
	# the imports. A change elsewhere can still break the suites in a build-out; the full run finds that.
	case "$f" in
	.starter.json | .gitattributes | README.md | bin/build-out-conformance* | bin/starter-init.sh | bin/starter-seeds/* | \
		bin/module-new.sh | bin/module-template/* | \
		bin/project-env.sh | bin/resource-gate.sh | backend/bin/console | docs/api/openapi.json | design/* | \
		frontend/libs/core/pages-default/start/* | frontend/libs/core/pages-default/starter-topics/* | frontend/biome.json | \
		frontend/tools/eslint/component-layout-legacy.json | \
		frontend/tools/brand/* | frontend/tools/tokens/* | frontend/tools/starter-topics* | frontend/tools/module-homes* | \
		frontend/tools/handbook* | frontend/tools/component-library* | frontend/tools/inline-global-properties.mjs | \
		frontend/tools/postcss-global-properties.cjs | frontend/tools/license-lib.mjs | frontend/libs/core/basics/* | \
		frontend/libs/core/i18n/src/locales.ts | frontend/libs/core/i18n/src/topic-slugs.ts | frontend/libs/core/module-homes.ts | \
		frontend/libs/core/components/rich-text/editorial-url.ts | frontend/apps/public/src/index.html | frontend/apps/admin/src/index.html | \
		frontend/apps/public/public/assets/brand/* | frontend/assets/fonts/* | \
		frontend/libs/project/* | backend/config/project/* | backend/src/Project/* | content/project/* | docs/project/* | \
		fixtures/project/* | fixtures/demo/web-agency/media/*) conf=1 ;;
	esac
	# The customer stack shares dependency setup with the German profile.
	case "$f" in
	backend/src/Core/Customers/* | backend/src/Core/CustomerAccount/* | \
		frontend/libs/core/contexts/customers/* | frontend/libs/core/contexts/customer-account/* | \
		frontend/libs/core/templates/account-layout/* | frontend/libs/core/templates/public-shell/account-* | \
		frontend/apps/public/src/app/customer-* | frontend/apps/public/src/app/app.routes.ts | \
		frontend/apps/public/src/app/layout/public-layout.* | frontend/apps/public/src/server/account-* | \
		frontend/e2e/native/customer-*)
		customers=true
		conf=1
		;;
	esac
	# areas
	case "$f" in
	docs/api/* | docs/permissions.md | fixtures/*) back=1 front=1 ;;
	content/*) back=1 front=1 docs=1 ;;
	backend/templates/*.html.twig) back=1 front=1 ;;
	backend/*) back=1 ;;
	frontend/* | design/*) front=1 ;;
	docs/handbook/*) front=1 docs=1 ;;
	docs/* | plan/* | *.md | .markdownlint* | .lychee*) docs=1 ;;
	bin/tests/backup-upgrade.test.sh | bin/tests/fixtures/v3.10.1-migrations.txt) back=1 tool=1 ;;
	bin/* | mcr/* | .agents/*) tool=1 ;;
	*) back=1 front=1 docs=1 tool=1 ;;
	esac
	backend_source_modules "$f"
	[ -z "$BACKEND_SOURCE_MODULES" ] || back=1
	# shell self-tests
	case "$f" in
	bin/tests/*.test.sh | bin/tests/*.test.py)
		name=${f##*/}
		add_test "${name%.test.*}"
		;;
	bin/tests/*) tests_all=1 ;;
	bin/* | .gitea/scripts/*)
		name=${f##*/}
		add_pattern "$name"
		case "${f#bin/}" in
		*/*) ;;
		*)
			add_test "${name%.sh}"
			add_test "${name%.py}"
			;;
		esac
		case "$f" in
		bin/lib/* | bin/check/* | bin/_* | .gitea/scripts/*) frontier="$frontier $name" ;;
		esac
		;;
	*) add_path_patterns "$f" ;;
	esac
done <"$list"

case "$area" in
backend) affected=$back ;;
frontend) affected=$front ;;
e2e) affected=$((back + front)) ;;
visual) affected=$vis ;;
conformance) affected=$conf ;;
docs) affected=$docs ;;
deps) affected=$deps ;;
tooling) affected=1 ;;
esac

if [ "$area" != tooling ]; then
	[ "$always" -eq 0 ] || emit true '' "$count changed file(s) include a pipeline-defining path"
	[ "$affected" -eq 0 ] || emit true '' "$count changed file(s) affect $area"
	emit false '' "$count changed file(s) leave $area untouched"
fi

# Fail open (#1057): a missing or empty critical list, a critical name without a suite and a failed lookup run all suites,
# never only the critical ones.
critical=''
[ ! -f "$CRITICAL_LIST" ] || critical=$(grep -v -e '^#' -e '^[[:space:]]*$' "$CRITICAL_LIST")
if [ "$tests_all" -eq 1 ]; then
	emit true all "$count changed file(s) include the test harness"
fi
[ -n "$critical" ] || emit true all "the critical list $CRITICAL_LIST is missing or empty; fail open"
for name in $critical; do
	[ -f "bin/tests/$name.test.sh" ] || emit true all "critical suite '$name' has no bin/tests/$name.test.sh; fail open"
	add_test "$name"
done
[ -z "$frontier" ] || resolve_users "${frontier# }"
if [ -s "$patterns" ]; then
	matches=$(grep -lF -f "$patterns" bin/tests/*.test.sh 2>/dev/null)
	[ $? -le 1 ] || emit true all 'the lookup of the affected suites failed; fail open'
	for test in $matches; do
		name=${test##*/}
		add_test "${name%.test.sh}"
	done
fi
emit true "$(printf '%s\n' $tests | sort | paste -sd ' ' -)" "$count changed file(s); the critical self-tests plus those selected by changed scripts, shared sources and mentioned paths"
