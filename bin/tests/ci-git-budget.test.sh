#!/bin/bash
# Guard of the Git host budget (#1883, docs/ci.md "Git host budget"): counts the checkouts and fetches that each kind of pipeline
# makes against the Gitea server, from the workflow files and the scripts they call, and fails when a kind exceeds its budget.
# Every checkout and every fetch is a git process on a small NAS; two pipelines at once tipped it over (2026-11-27).
# A new job needs a checkout (budget +1, in docs/ci.md and below) or must not add one; a new `git fetch` in a workflow is counted too.
# Counted statically, so a job that its scope step skips still counts: the budget is the worst case of the kind.
. "$(dirname "$0")/lib.sh"
CI="$T_ROOT/.gitea/workflows/ci.yml"
CD="$T_ROOT/.gitea/workflows/cd.yml"
REL="$T_ROOT/.gitea/workflows/release.yml"
DOC="$T_ROOT/docs/ci.md"

# Budgets: checkouts, fetches (every `git fetch` after the checkout, history store included), by pipeline kind.
#   pr        ordinary pull request to develop (CI_E2E_SMOKE off)         before #1883: 17 checkouts + 18 fetches
#   full      pull request labeled ci:full, ci.yml                        before: 25 + 4
#   schedule  nightly and manual runs, ci.yml                             before: 25 + 2
# PO-host review calls are counted in EXPECTED_TRAFFIC, not these pipeline budgets (#1995).
# Build-out · Profile adds one checkout to an ordinary pull request: it creates and changes a build-out in its working copy (#2317,
# acceptance 5: 18 instead of 17, decided by the Product Owner on 2026-12-23). The four parts of Visual library replace the Visual job
# there, and SQLite runs in two parts: four checkouts more (#1955, 22 decided by the Product Owner on 2026-12-23), one more in full runs.
# The shell self-tests run in ten parts instead of one job: nine checkouts more in every kind (#2740, four of them since #2793, which keeps
# each part below ten minutes on a slow machine). Only the part with the suite starter-update-project-exports fetches the old starter tag,
# so the fetches stay. 31, 36 and 40 are decided by the Product Owner on
# 2026-12-25 and written in the body of #2793. MariaDB and PostgreSQL run in two parts each: two checkouts more in full and nightly
# runs (39 and 43, decided by the Product Owner on 2026-12-30, #3021: Build-out · Profile runs in them too; 38 and 42 since #2869).
# The admin group of the German build-out runs in every complete run instead of the night only: 40 in full and manual runs (#3051).
# The night runs that group a second time, with German alone: 44 (#3053).
BUDGET_PR_CHECKOUTS=31 BUDGET_PR_FETCHES=3
# The conformance profile matrix adds one checkout to full runs (#1958).
# The proof also runs with the label ci:full on a pull request into develop, so that such a run counts for the squash commit (#3068): 41, decided by the Product Owner on 2026-12-30.
BUDGET_FULL_CHECKOUTS=41 BUDGET_FULL_FETCHES=3
# The proof of a complete run reads ci.yml and ci-scope.sh of the tested commit: one checkout more (#2611). On a pull request into main it
# takes the place of the budget guard, which runs for develop only.
# Nightly: 31 before #2740, decided by the Product Owner on 2026-12-23 (#1955): one more than the 30 of #2611, because the site group of the German
# build-out has a job of its own with 60 minutes.
BUDGET_SCHEDULE_CHECKOUTS=44 BUDGET_SCHEDULE_FETCHES=2
BUDGET_CD_CHECKOUTS=1 BUDGET_RELEASE_CHECKOUTS=1

# jobs_of <ci.yml>: one line per job, fields separated by the unit separator (an if: condition holds | itself):
# id, if, checkouts, alias, mult_pr, mult_full
jobs_of() {
	awk -v US="$(printf '\037')" '
	function size(list,   n) { n = gsub(/,/, ",", list); return n + 1 }
	function flush() { if (id != "") print id US cond US co US alias US mpr US mfull }
	/^jobs:/ { on = 1; next }
	on && /^  [A-Za-z0-9_-]+:[ ]*$/ { flush(); id = $1; sub(/:$/, "", id); cond = ""; co = 0; alias = ""; mpr = 1; mfull = 1; next }
	on && /^  # =====/ { next }
	id == "" { next }
	/^    if: / { c = $0; sub(/^    if: /, "", c); cond = c }
	/^      - (\*checkout|&checkout)/ { co++ }
	/^    steps: \*[a-z0-9-]+/ { a = $0; sub(/^    steps: \*/, "", a); alias = a }
	/^        (shard|profile|group|part|suites|db): \[/ { l = $0; sub(/^[^\[]*\[/, "", l); sub(/\].*/, "", l); mpr = size(l); mfull = mpr }
	END { flush() }' "$1"
}

# in_kind <kind> <if>: does a job with this job-level condition belong to the pipeline kind? (pr, full, schedule)
in_kind() {
	local kind=$1 cond=$2
	case "$cond" in
	*"event_name == 'schedule'"*) [ "$kind" = schedule ] ;;
	*"'Full-Run:'"*) [ "$kind" = full ] || [ "$kind" = schedule ] ;; # Release · Proof: not on an ordinary pull request
	*CI_E2E_SMOKE*) false ;; # the opt-in E2E smoke: counted separately in docs/ci.md
	*'!contains('*) [ "$kind" = pr ] ;; # only on a pull request without the label (Visual library, Build-out · Profile)
	*"base_ref == 'develop'"*) [ "$kind" = pr ] || [ "$kind" = full ] ;;
	*"'ci:full'"*) [ "$kind" = full ] || [ "$kind" = schedule ] ;;
	*) true ;;
	esac
}

# count_checkouts <ci.yml> <kind>
count_checkouts() {
	local file=$1 kind=$2 total=0 us jobs alias_jest alias_tools alias_e2e alias_visual alias_backend alias_conformance alias_scripts id cond co alias mpr mfull mult
	us=$(printf '\037')
	jobs=$(jobs_of "$file")
	alias_jest=$(printf '%s\n' "$jobs" | awk -F"$us" '$1 == "frontend-test-shard1" { print $3 }')
	alias_tools=$(printf '%s\n' "$jobs" | awk -F"$us" '$1 == "frontend-test-tools" { print $3 }')
	alias_e2e=$(printf '%s\n' "$jobs" | awk -F"$us" '$1 == "e2e-admin" { print $3 }')
	alias_backend=$(printf '%s\n' "$jobs" | awk -F"$us" '$1 == "backend-test-postgres-other" { print $3 }')
	alias_visual=$(printf '%s\n' "$jobs" | awk -F"$us" '$1 == "visual" { print $3 }')
	alias_conformance=$(printf '%s\n' "$jobs" | awk -F"$us" '$1 == "build-out-conformance" { print $3 }')
	alias_scripts=$(printf '%s\n' "$jobs" | awk -F"$us" '$1 == "scripts-part1" { print $3 }')
	while IFS=$us read -r id cond co alias mpr mfull; do
		[ -n "$id" ] || continue
		in_kind "$kind" "$cond" || continue
		case "$alias" in jest-steps) co=$alias_jest ;; frontend-support-steps) co=$alias_tools ;; e2e-steps) co=$alias_e2e ;; visual-steps) co=$alias_visual ;; backend-test-steps) co=$alias_backend ;; conformance-steps) co=$alias_conformance ;; scripts-steps) co=$alias_scripts ;; esac
		mult=$mpr
		[ "$kind" = pr ] || mult=$mfull
		total=$((total + co * mult))
	done <<<"$jobs"
	echo "$total"
}

# count_fetches <ci.yml> <kind>: git fetches after the checkout that a run of this kind makes at minimum-case, with the API answering.
#   secret scan, pull request: the base for the range plus the history store; schedule and manual runs: the whole history (one)
#   Tooling · Tests: the old starter tag (starter only)
#   every scope step and the changelog check: one fetch of the base unless changed-files.sh answers first (checked separately)
count_fetches() {
	local file=$1 kind=$2 n=0
	if [ "$kind" = schedule ]; then
		n=$((n + $(grep -c 'sh .gitea/scripts/fetch-base.sh --full$' "$file")))
	else
		n=$((n + $(grep -c 'sh .gitea/scripts/fetch-base.sh "$PR_BASE"$' "$file")))
		n=$((n + $(grep -c 'sh .gitea/scripts/fetch-base.sh --history "$history" "$PR_BASE"$' "$file")))
	fi
	n=$((n + $(grep -c "git fetch --quiet --no-tags --depth 1 origin +refs/tags" "$file")))
	echo "$n"
}

echo "# the counter reads the real workflows"
assert_eq "31" "$(count_checkouts "$CI" pr)" "ordinary pull request: 31 checkouts counted (the number the docs name)"
assert_eq "41" "$(count_checkouts "$CI" full)" "ci:full pull request: 41 checkouts counted"
assert_eq "44" "$(count_checkouts "$CI" schedule)" "nightly includes four German group checkouts, both SQLite parts, ten tooling parts, the profile and the proof"
assert_eq "3" "$(count_fetches "$CI" pr)" "ordinary pull request: 3 fetches counted (secret scan base and history, the old starter tag)"
assert_eq "2" "$(count_fetches "$CI" schedule)" "nightly and manual run: 2 fetches counted (whole history, old starter tag)"

echo "# the budget"
for kind in pr full schedule; do
	upper=$(printf '%s' "$kind" | tr a-z A-Z)
	cmax=$(eval echo "\$BUDGET_${upper}_CHECKOUTS")
	fmax=$(eval echo "\$BUDGET_${upper}_FETCHES")
	c=$(count_checkouts "$CI" "$kind")
	f=$(count_fetches "$CI" "$kind")
	[ "$c" -le "$cmax" ] && pass "$kind: $c checkouts within the budget of $cmax" || fail "$kind: $c checkouts exceed the budget of $cmax (docs/ci.md Git host budget)"
	[ "$f" -le "$fmax" ] && pass "$kind: $f fetches within the budget of $fmax" || fail "$kind: $f fetches exceed the budget of $fmax (docs/ci.md Git host budget)"
done
for pair in "cd:$CD:$BUDGET_CD_CHECKOUTS" "release:$REL:$BUDGET_RELEASE_CHECKOUTS"; do
	name=${pair%%:*}
	rest=${pair#*:}
	file=${rest%:*}
	max=${rest##*:}
	n=$(grep -c '^      - name: Checkout' "$file")
	[ "$n" -le "$max" ] && pass "$name.yml: $n checkout within the budget of $max" || fail "$name.yml: $n checkouts exceed the budget of $max"
	assert_eq "1" "$(grep -c 'git .*fetch ' "$file" | tr -d ' ')" "$name.yml: no fetch besides the one of its checkout"
done

echo "# the scope scripts and the changelog check ask the API before they fetch the base"
for f in .gitea/scripts/ci-scope.sh .gitea/scripts/backend-tests-scope.sh bin/check/changelog-fragment.sh; do
	api=$(grep -n 'changed-files.sh' "$T_ROOT/$f" | head -n 1 | cut -d: -f1)
	fetch=$(grep -n 'fetch-base.sh' "$T_ROOT/$f" | head -n 1 | cut -d: -f1)
	[ -n "$api" ] && [ -n "$fetch" ] && [ "$api" -lt "$fetch" ] && pass "$f: changed-files.sh before fetch-base.sh" || fail "$f: changed-files.sh must come before the first fetch-base.sh"
done
assert_contains "$CI" 'CI_PR_NUMBER: ${{ github.event.pull_request.number }}' "ci.yml hands the pull request number to the scope steps"

echo "# the job token: exactly contents, pull requests and runs, read only (#1883, #2611)"
assert_eq $'contents: read\npull-requests: read\nactions: read' "$(awk '/^permissions:/ { on = 1; next } on && /^  [a-z-]+:/ { print $1 " " $2; next } on { exit }' "$CI")" "ci.yml grants exactly contents, pull-requests and actions, each read, at workflow level"
assert_eq "0" "$(awk '/^    permissions:/ { on = 1; next } on && /^      [a-z-]+:/ { if ($0 ~ /pull-requests/) n++; next } { on = 0 } END { print n + 0 }' "$CI")" "no job widens pull-requests"

echo "# any other git traffic to the host is seen: every fetch, pull, clone, ls-remote, remote update and submodule form"
# traffic_table <root>: "<file> <lines>" for every file of the pipeline's reach that talks to a Git remote, comments and messages
# (die, echo, printf) left out. Files: the workflows, .gitea/scripts, bin/check, bin/lib, the deploy and starter scripts.
traffic_table() {
	local root=$1 f n
	for f in $(cd "$root" && ls .gitea/workflows/*.yml .gitea/scripts/*.sh bin/check/*.sh bin/lib/*.sh bin/deploy.sh bin/deploy-host.sh bin/starter-check.sh bin/release-publish.sh 2>/dev/null); do
		n=$(grep -nE '(^|[^A-Za-z0-9_-])git[[:space:]].*(fetch|pull|clone|remote[[:space:]]+update|submodule)|ls-remote' "$root/$f" | grep -vE '^[0-9]+:[[:space:]]*#' | grep -vE 'die_with|echo |printf |die |rev-parse' | wc -l | tr -d ' ')
		[ "$n" = 0 ] || echo "$f $n"
	done
}
# who calls fetch-base.sh (each call is a fetch of its own, up to the rounds of the script)
callers_table() {
	local root=$1 f n
	for f in $(cd "$root" && ls .gitea/workflows/*.yml .gitea/scripts/*.sh bin/check/*.sh bin/lib/*.sh bin/*.sh 2>/dev/null); do
		[ "$f" != .gitea/scripts/fetch-base.sh ] || continue
		n=$(grep -E 'fetch-base\.sh' "$root/$f" | grep -vE '^[[:space:]]*#' | wc -l | tr -d ' ')
		[ "$n" = 0 ] || echo "$f $n"
	done
}
EXPECTED_TRAFFIC='.gitea/scripts/fetch-base.sh 1
.gitea/scripts/fetch-commit.sh 1
.gitea/workflows/cd.yml 1
.gitea/workflows/ci.yml 2
.gitea/workflows/production.yml 1
.gitea/workflows/release.yml 1
bin/check/docs-lint.sh 1
bin/deploy-host.sh 1
bin/lib/release-guard.sh 1
bin/lib/review-authors.sh 7
bin/lib/review-snapshot.sh 1
bin/lib/starter.sh 2'
# ci.yml: the checkout and the old starter tag. fetch-base.sh: the one fetch every caller goes through. cd.yml, release.yml, production.yml: their checkout.
# fetch-commit.sh: one commit without history. For changed-files.sh only when a pull request has more than 300 files or a page is
# unreadable (#2317), and for release-cover.sh in the jobs of a release pull request that names a full run (#2611).
# docs-lint.sh: only a change to an existing generated index needs the main tip, once for both indexes (#2037).
# bin/deploy-host.sh and bin/lib/release-guard.sh: one ls-remote each (info/refs only, no upload-pack) on a deploy and a release.
# bin/lib/starter.sh: the starter guard fetches the upstream of a build-out (a remote of its own, not this host in the starter).
# bin/lib/review-*.sh: tools of the review on the PO host, never run by a pipeline.
# review-authors.sh: two back-merge fetches, with one ls-remote of the release tags for a merge on main that has another title (#2611), or three starter-update fetches and one trusted tag ls-remote (#1995/#2010).
# The third starter fetch proves the tag is on upstream main. Releases fetch main and develop together, then the PR head (#2308).
# These three routes share one PR head fetch site instead of three (#2819). Pipeline budgets stay unchanged.
EXPECTED_CALLERS='.gitea/scripts/backend-tests-scope.sh 3
.gitea/scripts/ci-scope.sh 3
.gitea/workflows/ci.yml 4
bin/check/changelog-fragment.sh 2'
assert_eq "$EXPECTED_TRAFFIC" "$(traffic_table "$T_ROOT")" "git traffic of the pipeline's reach is exactly the known set (a new fetch, pull, clone, ls-remote anywhere fails; update the table and the budget with a reason)"
assert_contains "$T_ROOT/bin/check/docs-lint.sh" "origin '+refs/heads/main:refs/remotes/origin/main'" "the index check fetches only main"
assert_eq "$EXPECTED_CALLERS" "$(callers_table "$T_ROOT")" "fetch-base.sh is called by exactly the known callers"
tree="$T_DIR/tree"
mkdir -p "$tree/bin"
cp -R "$T_ROOT/.gitea" "$tree/"
cp -R "$T_ROOT/bin/check" "$T_ROOT/bin/lib" "$tree/bin/"
cp "$T_ROOT"/bin/deploy.sh "$T_ROOT"/bin/deploy-host.sh "$T_ROOT"/bin/starter-check.sh "$T_ROOT"/bin/release-publish.sh "$tree/bin/"
assert_eq "$EXPECTED_TRAFFIC" "$(traffic_table "$tree")" "the copied tree has the same table (the mutations below start from it)"
printf '      - name: Mutation\n        run: git fetch origin develop\n' >>"$tree/.gitea/workflows/ci.yml"
[ "$(traffic_table "$tree")" != "$EXPECTED_TRAFFIC" ] && pass "a plain git fetch origin develop in a job is seen" || fail "a plain git fetch in a job is not seen"
cp "$T_ROOT/.gitea/workflows/ci.yml" "$tree/.gitea/workflows/ci.yml"
printf 'git ls-remote origin\n' >>"$tree/.gitea/scripts/net-retry.sh"
[ "$(traffic_table "$tree")" != "$EXPECTED_TRAFFIC" ] && pass "an ls-remote inside a called script is seen" || fail "an ls-remote in a script is not seen"
cp "$T_ROOT/.gitea/scripts/net-retry.sh" "$tree/.gitea/scripts/net-retry.sh"
printf '#!/bin/bash\ngit -c x=1 pull --ff-only\n' >"$tree/bin/check/mutation.sh"
[ "$(traffic_table "$tree")" != "$EXPECTED_TRAFFIC" ] && pass "a git pull in a new check script is seen" || fail "a new script with git pull is not seen"
rm -f "$tree/bin/check/mutation.sh"
printf 'sh .gitea/scripts/fetch-base.sh develop\n' >>"$tree/.gitea/scripts/audit-dev.sh"
[ "$(callers_table "$tree")" != "$EXPECTED_CALLERS" ] && pass "a new caller of fetch-base.sh is seen" || fail "a new caller of fetch-base.sh is not seen"

echo "# retries are bounded and spread out"
for wf in "$CI" "$CD" "$REL"; do
	assert_eq "1" "$(grep -c 'for attempt in 1 2 3 4 5 6; do' "$wf")" "$(basename "$wf"): the checkout makes six attempts at most"
	assert_eq "1" "$(grep -c 'pause=$((10 \* attempt + ${jitter:-0} % 10))' "$wf")" "$(basename "$wf"): the checkout backs off 10 s per attempt plus jitter"
done
assert_contains "$T_ROOT/.gitea/scripts/fetch-base.sh" 'pause=$((10 * attempt + ${jitter:-0} % 10))' "fetch-base.sh backs off with jitter"
assert_contains "$T_ROOT/.gitea/scripts/fetch-base.sh" '[ "$attempt" -ge 3 ]' "fetch-base.sh retries a fetch three times at most"
# net-retry.sh retries registry commands (Composer, Yarn, Playwright), never a git command
assert_eq "0" "$(grep -c 'git ' "$T_ROOT/.gitea/scripts/net-retry.sh")" "net-retry.sh runs no git command"

echo "# the guard fails when a checkout or a fetch is added (mutated copies of ci.yml)"
mut="$T_DIR/mutated.yml"
awk '/^  ai-log:/ { j = 1 } /^  docs-lint:/ { j = 0 } { print } j && /^      - \*checkout/ { print "      - *checkout" }' "$CI" >"$mut"
assert_eq "32" "$(count_checkouts "$mut" pr)" "a second checkout in a job is counted"
[ "$(count_checkouts "$mut" pr)" -gt "$BUDGET_PR_CHECKOUTS" ] && pass "pr: 32 checkouts are over the budget of $BUDGET_PR_CHECKOUTS" || fail "the guard does not see an added checkout"
awk '{ print } /^  budget:/ { b = 1 } b && /^      - \*checkout/ { print "      - *checkout"; b = 0 }' "$CI" >"$mut"
assert_eq "32" "$(count_checkouts "$mut" pr)" "a second checkout in the budget job is counted"
sed 's#^\(        run: bin/check/ai-log.sh\)$#\1\n      - name: Extra\n        run: sh .gitea/scripts/fetch-base.sh --history "$history" "$PR_BASE"#' "$CI" >"$mut"
[ "$(count_fetches "$mut" pr)" -gt "$BUDGET_PR_FETCHES" ] && pass "pr: an added fetch is over the budget of $BUDGET_PR_FETCHES" || fail "the guard does not see an added fetch"
# a new job with its own checkout
awk '/^  budget:/ { print "  extra:\n    name: Extra\n    steps:\n      - *checkout\n" } { print }' "$CI" >"$mut"
[ "$(count_checkouts "$mut" pr)" -gt "$BUDGET_PR_CHECKOUTS" ] && pass "pr: a new job with a checkout is over the budget" || fail "the guard does not see a new job"

echo "# docs/ci.md names the budget and the guard"
assert_contains "$DOC" '### Git host budget (#1883)' "docs/ci.md has the section"
assert_contains "$DOC" 'bin/tests/ci-git-budget.test.sh' "docs/ci.md names the guard"
for kind in pr full schedule; do
	upper=$(printf '%s' "$kind" | tr a-z A-Z)
	cmax=$(eval echo "\$BUDGET_${upper}_CHECKOUTS")
	fmax=$(eval echo "\$BUDGET_${upper}_FETCHES")
	assert_contains "$DOC" "budget-$kind: $cmax checkouts, $fmax fetches" "docs/ci.md names the $kind budget as the guard has it"
done
finish
