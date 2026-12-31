#!/bin/bash
# Test of the e2e capacity and job split rules (#221, #754, #1838, docs/ci.md "e2e capacity"): each group job takes its runner label
# from CI_E2E_RUNS_ON (fallback CI_RUNS_ON, then ubuntu-latest) and has no job-level concurrency group, Playwright uses two
# workers at most in CI (capped by the CPU quota), and the axe tests set the fixed timeout instead of test.slow().
# Coverage exception (#1997): no reusable offline Actions expression evaluator exists in the repository.
# Runner selection assertions check source only; evaluated selection with configured or unset variables is not covered.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

WF="$T_ROOT/.gitea/workflows/ci.yml"
PW="$T_ROOT/frontend/e2e/playwright.config.ts"
assert_file "$WF" "ci.yml exists"
assert_file "$PW" "playwright.config.ts exists"

# job_block <job-id> prints the lines of one job of ci.yml.
job_block() {
	awk -v p="  $1:" '$0 == p { on = 1; print; next } /^  [A-Za-z0-9_-]+:/ { on = 0 } /^  # =====/ { on = 0 } on { print }' "$WF"
}

echo "# service limits (#1987): services have their own quota beside the job container"
db_options=$(job_block backend-test-postgres-other | grep '^        options:')
assert_contains_text "$db_options" 'options: --cpus 1 --memory 1g ${{' "every database service has one CPU and 1 GiB"
assert_contains_text "$db_options" '--health-cmd "healthcheck.sh --connect --innodb_initialized" --health-interval 10s --health-timeout 5s --health-retries 10' "MariaDB keeps its health check and deadlines"
assert_contains_text "$db_options" '--health-cmd "pg_isready -U basic -d basic_test" --health-interval 10s --health-timeout 5s --health-retries 10' "PostgreSQL keeps its health check and deadlines"
for job in e2e-admin e2e-site e2e-layout e2e-german e2e-content-v4 e2e-smoke; do # e2e-german-site and e2e-german-layout share the services of e2e-german
	assert_eq '        options: --cpus 0.5 --memory 512m' "$(job_block "$job" | grep '^        options:')" "$job mailer has half a CPU and 512 MiB"
done

echo "# the cheap part of the conformance on an ordinary pull request (#2317)"
profile_block=$(job_block build-out-profile)
assert_eq "    runs-on: \${{ vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$(printf '%s\n' "$profile_block" | grep '^    runs-on:')" "it takes a general runner, never a heavy one"
assert_eq "    steps: *conformance-steps" "$(printf '%s\n' "$profile_block" | grep '^    steps:')" "it has the steps of the conformance job"
assert_eq "      CONFORMANCE_ARGS: --profile german-legal --only profile" "$(printf '%s\n' "$profile_block" | grep 'CONFORMANCE_ARGS')" "it customises one build-out without running its suites"
assert_eq '      CONFORMANCE_ARGS: --profile ${{ matrix.profile }}' "$(job_block build-out-conformance | grep '^      CONFORMANCE_ARGS:')" "a full run runs one whole profile per job"
assert_not_contains <(job_block build-out-profile) "    if: " "it runs in every kind of run, because it hosts the customer journeys (#3021)"
echo "# exclusive runner selection (#1987): SQLite stays general, server databases and conformance can run alone"
for job in backend-test-{mariadb,postgres}-{functional,other}; do
	assert_eq "    runs-on: \${{ vars.CI_EXCLUSIVE_RUNS_ON || vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$(job_block "$job" | grep '^    runs-on:')" "$job selects the exclusive runner, with an unset-variable fallback"
done

echo "# MariaDB and PostgreSQL in two parts each (#2869): both suites of an engine once, one required result, no part passes by being absent"
first=$(job_block backend-test-postgres-other)
assert_contains <(printf '%s\n' "$first") "      BACKEND_TEST_SUITES: \${{ matrix.part == 'functional' && 'Functional' || 'Integration' }}" "the parts hold the two suites of composer test:compat"
assert_contains "$T_ROOT/backend/composer.json" '"@php ../bin/backend-test-suites.php --testsuite Integration,Functional"' "which are these"
assert_eq 3 "$(printf '%s\n' "$first" | grep -c -- '-\${{ matrix.db }}-\${{ matrix.part }}$')" "every password of a service differs between the two parts of an engine"
assert_eq 2 "$(printf '%s\n' "$first" | grep -o 'github.run_attempt, matrix.db, matrix.part)' | wc -l | tr -d ' ')" "and so do the addresses that select-db-service.sh tries"
for db in mariadb postgres; do
	for part in functional other; do
		block=$(job_block "backend-test-$db-$part")
		assert_contains <(printf '%s\n' "$block") "        db: [$db]" "backend-test-$db-$part runs on $db"
		assert_contains <(printf '%s\n' "$block") "        part: [$part]" "and is the part $part"
		assert_contains <(printf '%s\n' "$block") 'backend-test-steps' "with the steps of all parts"
	done
	result=$(job_block "backend-test-$db")
	assert_contains <(printf '%s\n' "$result") "    name: Backend · Tests ($db)" "the required context of $db keeps its name"
	assert_contains <(printf '%s\n' "$result") "    needs: [backend-test-$db-functional, backend-test-$db-other]" "it waits for both parts"
	assert_contains <(printf '%s\n' "$result") "    if: \${{ always() && (github.event_name != 'pull_request' || github.base_ref == 'main' || contains(github.event.pull_request.labels.*.name, 'ci:full')) }}" "it reports whenever the parts run, also after a red one"
	assert_contains <(printf '%s\n' "$result") "          FUNCTIONAL_RESULT: \${{ needs.backend-test-$db-functional.result }}" "it asks the one part by name"
	assert_contains <(printf '%s\n' "$result") "          OTHER_RESULT: \${{ needs.backend-test-$db-other.result }}" "and the other"
	printf '%s\n' "$result" | awk '/^        run: \|$/ { on = 1; next } on { sub(/^          /, ""); print }' >"$T_DIR/engine-result.sh"
	for states in success:success success:failure failure:success success:skipped skipped:success success:cancelled success: :success; do
		FUNCTIONAL_RESULT=${states%:*} OTHER_RESULT=${states#*:} run bash -e "$T_DIR/engine-result.sh"
		[ "$states" = success:success ] && want=0 || want=1
		assert_rc "$want" "$db parts '$states': exit $want"
	done
done
assert_contains "$WF" "        if: steps.scope.outputs.run != 'false' && matrix.part != 'functional'" "the schema is checked once per engine, after the part with the serial tests of Integration"

echo "# SQLite in two parts (#1955): every suite once, one required result"
for part in functional other; do
	sqlite=$(job_block "backend-test-sqlite-$part")
	assert_eq "    runs-on: \${{ vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$(printf '%s\n' "$sqlite" | grep '^    runs-on:')" "SQLite stays on the general runners"
	assert_not_contains <(printf '%s\n' "$sqlite") 'services:' "and starts no database service"
	assert_contains <(printf '%s\n' "$sqlite") '    steps: *backend-test-steps' "the parts share the steps of the server engines"
	assert_contains_text "$sqlite" "        suites: [$part]" "SQLite runs $part alone"
	assert_eq "$(job_block backend-test-sqlite-functional | grep 'BACKEND_TEST_SUITES:')" "$(printf '%s\n' "$sqlite" | grep 'BACKEND_TEST_SUITES:')" "both parts use the same suite selection"
done
assert_eq "$(sed -n 's/.*<testsuite name="\([A-Za-z]*\)">.*/\1/p' "$T_ROOT/backend/phpunit.dist.xml" | sort)" \
	"$(printf '%s\n' "$sqlite" | sed -n "s/^      BACKEND_TEST_SUITES: .*&& '\([A-Za-z,]*\)' || '\([A-Za-z,]*\)' }}\$/\1,\2/p" | tr ',' '\n' | sort)" "the parts hold every suite of phpunit.dist.xml exactly once"
result=$(job_block backend-test-sqlite-result)
assert_contains <(printf '%s\n' "$result") '    name: Backend · Tests (sqlite)' "the required context keeps its name"
assert_contains <(printf '%s\n' "$result") '    needs: [backend-test-sqlite-functional, backend-test-sqlite-other]' "it waits for both parts"
assert_contains <(printf '%s\n' "$result") '    if: ${{ always() }}' "and reports after a failed or cancelled part too"
printf '%s\n' "$result" | awk '/^        run: \|$/ { on = 1; next } on { sub(/^          /, ""); print }' >"$T_DIR/sqlite-result.sh"
assert_contains_text "$result" 'FUNCTIONAL_RESULT: ${{ needs.backend-test-sqlite-functional.result }}' "it reads functional"
assert_contains_text "$result" 'OTHER_RESULT: ${{ needs.backend-test-sqlite-other.result }}' "it reads other"
for state in success failure cancelled skipped ''; do
	[ "$state" = success ] && want=0 || want=1
	FUNCTIONAL_RESULT=$state OTHER_RESULT=success run bash -e "$T_DIR/sqlite-result.sh"
	assert_rc "$want" "SQLite functional '$state'"
	FUNCTIONAL_RESULT=success OTHER_RESULT=$state run bash -e "$T_DIR/sqlite-result.sh"
	assert_rc "$want" "SQLite other '$state'"
done
assert_eq "    runs-on: \${{ vars.CI_EXCLUSIVE_RUNS_ON || vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$(job_block build-out-conformance | grep '^    runs-on:')" "conformance selects the exclusive runner, with an unset-variable fallback"

echo "# order of the heavy jobs (#1955, #3068): the longest first, then those that turn red most often; Gitea takes them in this order"
heavy=$(awk '/^  [A-Za-z0-9_-]+:$/ { job = $1; sub(/:$/, "", job) } /^    runs-on:.*vars[.]CI_(EXCLUSIVE|E2E|VISUAL)_RUNS_ON/ && job !~ /german-|smoke/ { print job }' "$WF" | paste -sd ' ' -)
assert_eq "build-out-conformance build-out-conformance-acme e2e-admin e2e-site backend-test-postgres-other e2e-content-v4 backend-test-mariadb-other visual backend-test-mariadb-functional e2e-layout e2e-german backend-test-postgres-functional" \
	"$heavy" "a new heavy job takes its place by its length and what it finds, and this line changes with it"

echo "# parallel pipeline (#1056): no needs between jobs, change-based scope on unlabeled PRs to develop"
for job in secret-scan ai-log docs-lint backend-quality frontend-quality backend-test-mariadb-functional backend-test-mariadb-other backend-test-postgres-functional backend-test-postgres-other backend-test-sqlite-functional backend-test-sqlite-other frontend-test-shard1 frontend-test-shard2 frontend-test-shard3 frontend-test-shard4 frontend-test-tools frontend-test-builds visual visual-library-part1 visual-library-part2 visual-library-part3 visual-library-part4 e2e-admin e2e-site e2e-layout e2e-german e2e-content-v4 scripts-part1 scripts-part2 scripts-part3 scripts-part4 scripts-part5 scripts-part6 scripts-part7 scripts-part8 scripts-part9 scripts-part10 build-out-profile license-check audit; do
	assert_eq "0" "$(job_block "$job" | grep -c '^    needs:')" "$job waits for no other job"
done
assert_eq "0" "$(job_block license-check | grep -c '^    if:')" "licenses report on every PR (the scope step skips its steps)"
# frontend-test-builds shares the steps (scope step and gates) of frontend-test-tools by YAML alias, asserted in frontend-test.test.sh;
# the other parts of the tooling tests share those of the first, asserted in parts.test.sh
for job in backend-quality frontend-quality backend-test-postgres-other frontend-test-shard1 frontend-test-tools visual scripts-part1 license-check audit; do
	assert_eq "1" "$(job_block "$job" | grep -c '^        id: scope$')" "$job decides its scope from the diff"
	# every step after the scope step, up to the end of the job, carries the gate (an empty output fails open)
	assert_eq "0" "$(job_block "$job" | awk '/^        id: scope$/ {on=1; next} on && /^      - name:/ {n++} on && /^        if: steps.scope.outputs.run != .false./ {g++} END {print n-g}')" "$job gates every step after the scope step"
done
assert_eq "" "$(job_block visual | grep '^      VISUAL_LIBRARY_PART:')" "the Visual job runs every visual spec"
for i in 1 2 3 4; do
	block=$(job_block "visual-library-part$i")
	assert_contains_text "$block" "        part: [$i]" "each visual part runs once"
	assert_contains_text "$block" '      VISUAL_LIBRARY_PART: ${{ matrix.part }}/4' "all four parts share the cases"
	assert_contains_text "$block" '    steps: *visual-steps' "the library parts share the steps of the Visual job, scope step included"
	assert_contains_text "$block" '    container: *visual-container' "and the pinned browser image"
	assert_contains_text "$block" "    name: Frontend · Visual library \${{ matrix.part }}/4" "the name shows the same number of parts"
	assert_contains_text "$block" "    if: \${{ github.event_name == 'pull_request' && github.base_ref == 'develop' && !contains(github.event.pull_request.labels.*.name, 'ci:full') }}" "the parts run on ordinary PRs to develop only"
done
result=$(job_block visual-library-result)
assert_eq '    name: Frontend · Visual library' "$(printf '%s\n' "$result" | grep '^    name:')" "the parts have one result"
assert_eq '    needs: [visual-library-part1, visual-library-part2, visual-library-part3, visual-library-part4]' "$(printf '%s\n' "$result" | grep '^    needs:')" "it waits for the parts"
assert_contains <(job_block visual-library-result) "    if: \${{ always() && github.event_name == 'pull_request' && github.base_ref == 'develop' && !contains(github.event.pull_request.labels.*.name, 'ci:full') }}" "it reports whenever the parts were due, also when one is red"
printf '%s\n' "$result" | awk '/^        run: \|/ { on = 1; next } on' | sed 's/^          //' >"$T_DIR/visual-result.sh"
for i in 1 2 3 4; do
	assert_contains_text "$result" "$i=\${{ needs.visual-library-part$i.result }}" "it reads part $i"
	for state in success failure cancelled skipped ''; do
		results='1=success 2=success 3=success 4=success'
		RESULTS=${results/$i=success/$i=$state} run bash -e "$T_DIR/visual-result.sh"
		[ "$state" = success ] && want=0 || want=1
		assert_rc "$want" "visual part $i '$state'"
	done
done
assert_contains "$PW" '  fullyParallel: true,' "Playwright deals out single cases, otherwise one part would get the whole spec file"
for job in secret-scan ai-log docs-lint; do
	assert_eq "0" "$(job_block "$job" | grep -c 'steps.scope')" "$job always runs"
done
# A project runs at a minute of its own (#3037): the exact line holds for the starter, one permitted daily run for a project.
. "$T_ROOT/bin/lib/starter.sh"
starter_nightly_permitted "$T_ROOT" && pass "the nightly full run is the only schedule" || fail "the nightly full run is not the only schedule"
nightly="$T_DIR/nightly"
mkdir -p "$nightly/.gitea/workflows"
while IFS='|' read -r want kind lines; do
	printf 'on:\n  schedule:\n    # nightly\n%b\njobs: {}\n' "$lines" >"$nightly/.gitea/workflows/ci.yml"
	rm -f "$nightly/.starter.lock"
	[ "$kind" = starter ] || echo '{}' >"$nightly/.starter.lock"
	starter_nightly_permitted "$nightly"
	assert_eq "$want" "$?" "$kind: '$lines'"
done <<'CASES'
0|starter|    - cron: '17 2 * * *'
1|starter|    - cron: '30 2 * * *'
0|project|    - cron: '17 2 * * *'
0|project|    - cron: '30 2 * * *'
1|project|    - cron: '30 2 * * 1'
1|project|    - cron: '*/5 2 * * *'
1|project|    - cron: '30 2 * * *'\n    - cron: '30 3 * * *'
1|project|    - cron: '30 2 * * *'\n    - cron: "0 5 * * *"
1|project|
CASES

assert_not_contains <(job_block backend-test-postgres-other) 'test:performance' "shared runners keep deterministic query budgets; wall-clock acceptance runs on an idle owned runtime"

echo "# ci:full label: trigger, scope flag and executed Visual selection (#1632)"
assert_contains "$WF" '    types: [opened, synchronize, reopened, labeled, unlabeled]' "adding or removing a label starts a PR run"
assert_contains "$WF" "  CI_SCOPE_FULL: \${{ github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, 'ci:full') }}" "all scope selectors receive the label decision as a boolean"
# Execute the workflow's real shell block against a stub rather than starting Playwright.
visual_run=$(job_block visual | sed -n '/^        run: |$/,$p' | sed '1d; s/^          //')
mkdir -p "$T_DIR/visual/bin"
printf '#!/bin/bash\nprintf "spec=%%s\\n" "$@"\n' >"$T_DIR/visual/bin/e2e-visual.sh"
# A cgroup fixture holds the quota of the slot. A part gives each worker two cores (#1955); the complete job leaves the number to the
# configuration.
mkdir -p "$T_DIR/visual/bin/lib" "$T_DIR/visual/cgroup"
cp "$T_ROOT/bin/lib/cpu-count.sh" "$T_DIR/visual/bin/lib/"
: >"$T_DIR/visual/self"
while read -r scenario part quota workers; do
	[ "$part" != - ] || part=''
	expected='spec='
	[ -z "$part" ] || expected=$'spec=e2e/visual/components.spec.ts\nspec=--shard='"$part"$'\nspec=--workers='"$workers"
	printf '%s 100000\n' "$quota" >"$T_DIR/visual/cgroup/cpu.max"
	(cd "$T_DIR/visual" && CPU_CGROUP_ROOT="$T_DIR/visual/cgroup" CPU_PROC_CGROUP="$T_DIR/visual/self" VISUAL_LIBRARY_PART=$part bash -c "$visual_run") >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
	assert_rc 0 "$scenario Visual selection with quota $quota exits successfully"
	assert_eq "$expected" "$(cat "$T_OUT")" "$scenario Visual with quota $quota passes the expected specs and workers (no arguments runs the full suite)"
done <<'CASES'
library 2/4 200000 1
library 2/4 100000 1
library 2/4 400000 2
library 2/4 max 2
complete - 400000 -
CASES

echo "# starter guard: PR-only step inside the existing tooling job"
assert_eq "" "$(job_block starter-guard)" "starter guard has no separate job"
guard=$(job_block scripts-part1 | awk '/^      - name: Starter guard$/ { on = 1; print; next } /^      - / { on = 0 } on { print }')
assert_contains <(printf '%s\n' "$guard") "        if: steps.scope.outputs.run != 'false' && github.event_name == 'pull_request'" "tooling guard runs on PRs only"
assert_contains <(printf '%s\n' "$guard") '          STARTER_UPSTREAM_URL: ${{ vars.STARTER_UPSTREAM_URL }}' "tooling guard keeps the upstream URL"
assert_contains <(printf '%s\n' "$guard") '        run: bin/starter-check.sh' "tooling guard runs the boundary check directly"
assert_not_contains <(job_block scripts-part1) 'continue-on-error:' "tooling does not suppress guard failures"

echo "# e2e group jobs: exact names, runner label, isolated mail sinks and shared steps"
assert_eq "" "$(job_block e2e)" "the unsharded job is gone"
for shard in admin site layout content-v4; do
	e2e=$(job_block "e2e-$shard")
	assert_contains <(printf '%s\n' "$e2e") "    name: Frontend · E2E $shard" "job $shard has its exact context name"
	assert_contains <(printf '%s\n' "$e2e") "      E2E_GROUP: $shard" "job $shard selects its project group (frontend/tools/e2e-groups.mjs)"
	assert_not_contains <(printf '%s\n' "$e2e" | grep -vE '^[[:space:]]*#') "--shard" "job $shard splits by whole projects, never by Playwright --shard (dependency projects would run in every shard, #1838)"
	limit=40
	if [ "$shard" = site ]; then limit=60; fi
	assert_eq "    timeout-minutes: $limit" "$(printf '%s\n' "$e2e" | grep '^    timeout-minutes:')" "job $shard has a $limit minute limit (#2641)"
	assert_contains <(printf '%s\n' "$e2e") "      E2E_BLOB_ARTIFACT: e2e-blob-$shard" "shard $shard has a distinct artifact name"
	assert_eq "    runs-on: \${{ vars.CI_E2E_RUNS_ON || vars.CI_RUNS_ON || 'ubuntu-latest' }}" \
  "$(printf '%s\n' "$e2e" | grep '^    runs-on:')" \
  "shard $shard takes the dedicated runner label"
	assert_eq "0" "$(printf '%s\n' "$e2e" | grep -vE '^[[:space:]]*#' | grep -c 'concurrency:')" "shard $shard has no job-level concurrency group"
	host="e2e-\${{ github.run_id }}-\${{ github.run_attempt }}-$shard"
	assert_contains <(printf '%s\n' "$e2e") "      MAILER_EXPECTED_HOSTNAME: $host" "shard $shard selects its own mail sink"
	assert_contains <(printf '%s\n' "$e2e") "          ServerOptions__HostName: $host" "shard $shard service matches the selector"
done
assert_contains <(job_block e2e-admin) '    steps: &e2e-steps' "the admin job defines shared steps"
assert_contains <(job_block e2e-site) '    steps: *e2e-steps' "the site job reuses all setup and cleanup steps"
assert_contains <(job_block e2e-layout) '    steps: *e2e-steps' "the layout job reuses all setup and cleanup steps"
assert_contains <(job_block e2e-content-v4) '    steps: *e2e-steps' "the content v4 job reuses all setup and cleanup steps (#1889)"
assert_contains <(job_block e2e-content-v4) '      E2E_CONTENT_MODEL: v4' "the content v4 job enables the project that exists only with the switch (#1889)"
assert_eq "0" "$(for job in e2e-admin e2e-site e2e-layout; do job_block "$job" | grep -c 'E2E_CONTENT_MODEL' || true; done | awk '{ n += $1 } END { print n + 0 }')" "the other jobs do not switch the content model (#1889)"
assert_contains <(job_block e2e-admin) "        if: env.E2E_GROUP == 'content-v4' && steps.scope.outputs.run != 'false'" "the switch and the fixture run in the content v4 job only (#1889)"
assert_contains <(job_block e2e-admin) 'run: .gitea/scripts/e2e-content-v4.sh prepare' "the switch, the migrations and the development fixture come before the launcher (#1889)"
preparation_order=$(job_block e2e-admin | awk '
  /e2e-content-v4.sh prepare/ { p = NR }
  /run: bin\/dev-native.sh --e2e --detach/ { s = NR }
  END { print (p > 0 && s > p) ? 1 : 0 }
')
assert_eq "1" "$preparation_order" \
  "the E2E launcher starts after the v4 preparation, so no stack is switched while it runs (#1889)"
assert_contains <(job_block e2e-admin) 'bin/check/e2e.sh $E2E_ARGS' "check receives the arguments of the job"
assert_contains <(job_block e2e-admin) "        if: env.E2E_GROUP == 'site'" "synthetic QA regression runs only in the site job"
assert_eq "1" "$(grep -c '^concurrency:$' "$WF")" "the only concurrency block is the run-level one"
assert_contains "$WF" "  group: \${{ github.workflow }}-\${{ github.event_name }}-\${{ github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/develop' && github.sha || github.ref }}" "manual runs on develop are grouped by commit, so a run for the cut and a run after merges never cancel each other (#2317)"
closing='visual-library-result backend-test-mariadb backend-test-postgres backend-test-sqlite-result frontend-test scripts release-proof e2e-report budget nightly-notify'
assert_eq "$closing" "$(awk '/^  [A-Za-z0-9_-]+:$/ { job = $1; sub(/:$/, "", job) } $0 == "    runs-on: ${{ vars.CI_CLOSING_RUNS_ON || vars.CI_RUNS_ON || '"'ubuntu-latest'"' }}" { print job }' "$WF" | paste -sd ' ' -)" \
	"the jobs that close a run have a label of their own, with the general one as fallback (#3068)"
assert_eq 10 "$(grep -c 'runs-on:.*CI_CLOSING_RUNS_ON' "$WF")" "and no other job, because the label may be the one of the heavy jobs"
for job in $closing; do
	limit=$(job_block "$job" | sed -n 's/^    timeout-minutes: //p')
	assert_eq 1 "$([ "${limit:-99}" -le 10 ] && echo 1)" "$job takes a place for ten minutes at most, so no long job slips in"
	assert_contains <(job_block "$job") '    needs: [' "$job waits for the jobs whose result it reports"
done
assert_eq "24" \
  "$(grep -cF "    runs-on: \${{ vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$WF")" \
  "general jobs use the configured general runner"
assert_contains "$WF" "vars.CI_E2E_SMOKE" "CI_E2E_SMOKE is an allowed repository variable (docs/ci.md, E2E smoke)"
assert_contains "$WF" "vars.CI_BUDGET_FAIL" "CI_BUDGET_FAIL is an allowed repository variable (docs/ci.md, Budget guard)"
assert_contains <(job_block e2e-smoke) "    if: \${{ github.event_name == 'pull_request' && github.base_ref == 'develop' && !contains(github.event.pull_request.labels.*.name, 'ci:full') && vars.CI_E2E_SMOKE == 'true' }}" "the smoke job runs only on unlabeled PRs to develop with its switch"
assert_contains <(job_block e2e-smoke) "      E2E_ARGS: --grep @smoke --workers=1 \${{ vars.CI_E2E_SMOKE_SCOPE == 'project' && '--project=project' || '' }}" "the smoke job runs the tagged tests with one worker, only the project project in the project scope (#1171)"
assert_contains <(job_block e2e-smoke) "      E2E_CONTENT_SET: \${{ vars.CI_E2E_CONTENT_SET }}" "the smoke job passes the optional content set (#1171)"

assert_eq "    runs-on: \${{ vars.CI_E2E_RUNS_ON || vars.CI_RUNS_ON || 'ubuntu-latest' }}" \
  "$(job_block e2e-german | grep '^    runs-on:')" \
  "the German build-out jobs fall back like the other browser jobs (#1997)"

echo "# smoke settings (#1171): fail closed on a bad scope or content set, load through bin/demo.sh --native --no-accounts"
LR="$T_DIR/load-root"
mkdir -p "$LR/.gitea/scripts" "$LR/bin" "$LR/fixtures/demo/web-agency"
cp "$T_ROOT/.gitea/scripts/e2e-smoke-settings.sh" "$LR/.gitea/scripts/"
SS="$LR/.gitea/scripts/e2e-smoke-settings.sh"
printf '{}\n' > "$LR/fixtures/demo/web-agency/set.json"
printf '#!/bin/bash\necho "demo.sh $*"\n' > "$LR/bin/demo.sh"
chmod +x "$LR/bin/demo.sh"
run "$SS" validate
assert_rc 0 "both variables unset: nothing to validate"
E2E_SMOKE_SCOPE=starter run "$SS" validate
assert_rc 1 "an unknown scope is refused"
E2E_CONTENT_SET='../x' run "$SS" validate
assert_rc 1 "a set name outside ^[a-z0-9-]+$ is refused"
E2E_CONTENT_SET=no-such-set run "$SS" validate
assert_rc 1 "a set without a folder is refused"
assert_contains "$T_ERR" "no fixtures/project/no-such-set/set.json" "the refusal names the missing set"
E2E_SMOKE_SCOPE=project E2E_CONTENT_SET=web-agency run "$SS" validate
assert_rc 0 "the project scope and a starter demo set are accepted"
# app:seed has filled the database, so the load must confirm the import against the stub demo.sh.
E2E_CONTENT_SET=web-agency run "$LR/.gitea/scripts/e2e-smoke-settings.sh" load
assert_rc 0 "load runs the content set through bin/demo.sh"
assert_contains "$T_OUT" "demo.sh --set web-agency --native --no-accounts --force" "load confirms the import non-interactively on the throwaway stack (#1219)"
run "$LR/.gitea/scripts/e2e-smoke-settings.sh" load
assert_not_contains "$T_OUT" "demo.sh" "no content set: load does nothing"
touch "$LR/.starter.lock"
run "$LR/.gitea/scripts/e2e-smoke-settings.sh" validate
assert_rc 1 "a full build-out run refuses a missing content set before starting the stack"
assert_contains "$T_ERR" 'requires CI_E2E_CONTENT_SET' "the refusal names the required repository variable"
E2E_SMOKE=1 run "$LR/.gitea/scripts/e2e-smoke-settings.sh" validate
assert_rc 0 "smoke retains the optional content set"
E2E_CONTENT_SET=web-agency run "$LR/.gitea/scripts/e2e-smoke-settings.sh" load
assert_rc 0 "a full build-out run loads its validated set"
assert_contains "$T_OUT" 'demo.sh --set web-agency --native --no-accounts --force' "full E2E uses the smoke loader"
assert_contains <(job_block e2e-smoke) "E2E_SMOKE_SCOPE" "the smoke job hands the scope to Playwright"
assert_contains "$PW" "process.env['E2E_SMOKE_SCOPE'] === 'project'" "the config skips the layout servers in the project scope"
assert_contains <(job_block budget) "          CI_BUDGET_SECONDS: \${{ contains(github.event.pull_request.labels.*.name, 'ci:full') && '3600' || '300' }}" "full verification allows an hour and ordinary PRs keep five minutes"
assert_contains <(job_block budget) "    if: \${{ !cancelled() && github.event_name == 'pull_request' && github.base_ref == 'develop' }}" "the budget guard runs last on PRs to develop, also after a failure"
assert_contains <(job_block budget) "    needs: [secret-scan, ai-log, docs-lint, backend-quality, frontend-quality, backend-test-mariadb-functional, backend-test-mariadb-other, backend-test-postgres-functional, backend-test-postgres-other, backend-test-mariadb, backend-test-postgres, backend-test-sqlite-functional, backend-test-sqlite-other, backend-test-sqlite-result, frontend-test-shard1, frontend-test-shard2, frontend-test-shard3, frontend-test-shard4, frontend-test-tools, frontend-test-builds, frontend-test, scripts-part1, scripts-part2, scripts-part3, scripts-part4, scripts-part5, scripts-part6, scripts-part7, scripts-part8, scripts-part9, scripts-part10, scripts, build-out-profile, license-check, audit, visual, visual-library-part1, visual-library-part2, visual-library-part3, visual-library-part4, visual-library-result, e2e-smoke]" "the budget guard waits for every other PR job"
assert_contains <(job_block e2e-admin) "    container: &e2e-container" "the E2E container is defined once and shared by the E2E groups and the smoke job"
assert_contains <(job_block e2e-admin) "format('{0}/bassix/basic-ci:" "with CI_JOB_IMAGE=true the E2E jobs run on the pinned job image (#1241)"
assert_contains <(job_block e2e-admin) "|| 'php:8.5-cli@sha256:" "without it the E2E jobs keep the stock php image"
assert_eq "8" "$(grep -c '^    container: \*e2e-container$' "$WF")" "site, layout, all four German jobs, content-v4 and smoke reuse the E2E container"
echo "# customer stack in the starter checkout of the profile job, in every kind of run (#3021); the conformance jobs keep their limit for their suites"
customer=$(job_block build-out-conformance)
assert_contains <(job_block build-out-profile) "CUSTOMER_STACK: 'true'" "the profile job hosts the customer area"
for job in build-out-conformance build-out-conformance-acme; do
	assert_not_contains <(job_block "$job") "CUSTOMER_STACK: 'true'" "$job does not repeat the journeys"
	assert_not_contains <(job_block "$job") '    services:' "$job has no service"
done
assert_contains_text "$profile_block" 'services: &customer-mailer' "the profile job defines the customer service"
assert_contains_text "$profile_block" 'ServerOptions__HostName: e2e-${{ github.run_id }}-${{ github.run_attempt }}-customers' "isolated customer sink"
assert_contains_text "$customer" 'MAILER_EXPECTED_HOSTNAME: e2e-${{ github.run_id }}-${{ github.run_attempt }}-customers' "matching selector"
customer_gate="        if: steps.scope.outputs.customers != 'false' && env.CUSTOMER_STACK == 'true' && steps.scope.outputs.run != 'false' && steps.kind.outputs.starter != 'false'"
assert_eq 5 "$(printf '%s\n' "$customer" | grep -Fxc "$customer_gate")" "all five customer steps require the customer diff, stack, scope and starter"
assert_contains_text "$customer" "if: always() && steps.scope.outputs.customers" "cleanup runs after failure too"
assert_contains_text "$customer" 'APP_MODULES_AVAILABLE: customer_account' "make the area available before startup"
assert_contains_text "$customer" "E2E_CUSTOMER_AREA: '1'" "require the strict customer reporter"
assert_contains_text "$customer" 'E2E_GROUP: admin' "run the serial project"
assert_contains_text "$customer" 'bin/dev-native.sh --e2e --detach' "start the native stack"
assert_contains_text "$customer" 'E2E_REQUIRE_STACK=1 bin/check/e2e.sh' "a missing stack fails"
assert_not_contains <(job_block e2e-admin) 'APP_MODULES_AVAILABLE:' "ordinary admin retains legacy accounts"
assert_contains_text "$customer" 'run: &install-chromium |' "one Chromium installer"
assert_contains <(job_block e2e-admin) 'run: *install-chromium' "ordinary jobs run that same installer"
assert_contains <(job_block build-out-conformance) 'if [ "$CI_JOB_IMAGE" = true ]; then' "the Chromium step branches on the job image (#1241)"
# assert_not_contains takes a FILE: the branch and the job are written out first (a string argument made both checks pass vacuously)
job_block build-out-conformance >"$T_DIR/chromium.block"
sed -n '/CI_JOB_IMAGE" = true/,/elif/p' "$T_DIR/chromium.block" >"$T_DIR/image-branch.block"
assert_contains "$T_DIR/image-branch.block" "playwright install chromium" "the job-image branch is found and downloads only the browser"
assert_not_contains "$T_DIR/image-branch.block" "install-deps" "on the job image no apt install-deps runs"
assert_contains <(job_block build-out-conformance) "PIPELINE_NET_RETRIES=2 PIPELINE_NET_STEP_TIMEOUT=150 ../.gitea/scripts/net-retry.sh corepack yarn playwright install-deps chromium" "the apt install-deps path has a hard deadline of two attempts of 150 s"
assert_contains <(job_block build-out-conformance) "Set CI_JOB_IMAGE=true to use the prebuilt job image" "the deadline failure names the fix"
assert_eq "" "$(grep -o 'PIPELINE_NET_STEP_TIMEOUT=[0-9]*' "$T_DIR/chromium.block" | cut -d= -f2 | awk '$1 > 240')" "no install step of the Chromium step may run longer than 240 s per attempt"
assert_contains "$WF" "vars.CI_JOB_IMAGE" "CI_JOB_IMAGE is an allowed repository variable (docs/ci.md, Job image)"
assert_contains "$WF" "vars.CI_E2E_RUNS_ON" "CI_E2E_RUNS_ON is an allowed repository variable"
assert_contains "$WF" "vars.CI_HEAVY_RUNS_ON" "CI_HEAVY_RUNS_ON is an allowed repository variable"
for job in frontend-test-shard1 frontend-test-shard2 frontend-test-shard3 frontend-test-shard4 frontend-test-tools frontend-test-builds; do
	assert_eq "    runs-on: \${{ vars.CI_HEAVY_RUNS_ON || vars.CI_RUNS_ON || 'ubuntu-latest' }}" \
  "$(job_block "$job" | grep '^    runs-on:')" \
  "$job takes the heavy runner label with the default fallback"
done
assert_eq "    runs-on: \${{ vars.CI_VISUAL_RUNS_ON || vars.CI_HEAVY_RUNS_ON || vars.CI_RUNS_ON || 'ubuntu-latest' }}" \
  "$(job_block visual | grep '^    runs-on:')" \
  "visual takes its dedicated runner label, falling back to the heavy label, general label and then ubuntu-latest"
assert_eq "1" "$(grep -c 'vars\.CI_VISUAL_RUNS_ON' "$WF")" "only Visual uses CI_VISUAL_RUNS_ON"
assert_eq "    runs-on: \${{ vars.CI_RUNS_ON || 'ubuntu-latest' }}" \
  "$(job_block visual-library-part1 | grep '^    runs-on:')" \
  "the library parts of an ordinary pull request never wait for a heavy runner (#1955)"
assert_eq "    timeout-minutes: 30" "$(job_block visual-library-part1 | grep '^    timeout-minutes:')" "and keep the limit of the Visual job"
assert_contains "$WF" "vars.STARTER_UPSTREAM_URL" "STARTER_UPSTREAM_URL is an allowed repository variable"

echo "# Playwright: quota-capped workers in CI, default locally when unlimited"
assert_contains "$PW" "import { cpuWorkers } from '../tools/cpu-count.mjs';" "Playwright imports the shared quota wrapper"
assert_contains "$PW" "workers: cpuWorkers(join(__dirname, '..'), process.env['CI'] ? 2 : undefined)," "Playwright caps its two-worker CI default by the quota"
assert_contains "$PW" "retries: process.env['CI'] ? 1 : 0," "CI retains one retry"
assert_contains "$PW" "outputDir: join(__dirname, '../tmp/e2e/blob-report')," "CI writes blobs under ignored frontend/tmp/e2e"
assert_contains "$PW" "fileName: blobFileName(GROUP)" "every job names its blob file (three jobs, one download folder, #1838)"

echo "# project ordering survives the job split (frontend/tools/e2e-groups.mjs); no --no-deps shortcut"
for dependency in website contact admin layout-terms; do
	assert_contains "$PW" "dependencies: ['$dependency']" "$dependency remains a local project dependency"
done
assert_contains "$PW" "teardown: 'layout-terms-off'" "layout terms are restored by the teardown project"
assert_contains "$PW" "dependencies: ['layout', 'layout-terms']" "layout shift follows the full public crawl and keeps terms enabled"
assert_contains "$T_ROOT/frontend/package.json" '--project=layout --project=layout-shift --project=layout-admin' "the layout script selects all three measurement projects"
assert_contains "$PW" 'fullyParallel: false,' "admin files stay sequential"
assert_contains "$PW" 'workers: 1,' "admin keeps a single worker"
assert_contains "$T_ROOT/frontend/e2e/native/admin.spec.ts" "test.describe.configure({ mode: 'serial' });" "admin journey stays an indivisible serial shard group"
assert_not_contains "$WF" '--no-deps' "workflow never bypasses dependency projects"

echo "# report artifacts: only the three approved actions, pinned to exact commits and versions"
assert_contains "$WF" 'Artifact v4 rejects this Gitea through its GHES check' "header records the observed Gitea incompatibility"
expected_actions='https://github.com/actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830 # v4.3.0
https://github.com/actions/download-artifact@9bc31d5ccc31df68ecc42ccf4149144866c47d8a # v3.0.2
https://github.com/actions/upload-artifact@ff15f0306b3f739f7b6fd43fb5d26cd321bd4de5 # v3.2.1'
assert_eq "$expected_actions" "$(sed -n 's/^[[:space:]]*uses: //p' "$WF" | sort -u)" "only cache and the two report actions use approved full SHAs"
assert_eq 3 "$(grep -c 'uses: https://github.com/actions/upload-artifact@' "$WF")" "uploads occur only in shared shard steps and the report job"
assert_eq 4 "$(grep -c 'uses: https://github.com/actions/download-artifact@' "$WF")" "report downloads the four jobs separately"
step_block() {
	awk -v name="      - name: $1" '$0 == name { on = 1; print; next } /^      - / { on = 0 } on { print }'
}
# Four jobs share everything but the group and the limit; together they run every full group once and admin twice.
job_block e2e-german >"$T_DIR/german.job"
job_block e2e-german-only >"$T_DIR/german-only.job"
job_block e2e-german-layout >"$T_DIR/german-layout.job"
job_block e2e-german-site >"$T_DIR/german-site.job"
assert_contains "$T_DIR/german-layout.job" '    timeout-minutes: 40' 'German layout retains its deadline'
assert_eq "$(sed 's/group: \[site\]/group: [layout]/;s/timeout-minutes: 60/timeout-minutes: 40/' "$T_DIR/german-site.job" | grep '^    ')" "$(grep '^    ' "$T_DIR/german-layout.job")" 'layout shares site setup'
assert_eq "$(sed 's/group: \[admin-german\]/group: [layout]/' "$T_DIR/german-only.job" | grep '^    ')" "$(grep '^    ' "$T_DIR/german-layout.job")" 'German alone shares the setup of layout (#3053)'
for same in 'name:' 'runs-on:' 'container:' 'steps:'; do
	assert_eq "$(grep "^    $same" "$T_DIR/german.job")" "$(grep "^    $same" "$T_DIR/german-site.job")" "German admin and site have the same $same"
done
assert_eq '    env: *german-env|    services: *german-services' "$(grep -E '^    (env|services):' "$T_DIR/german-site.job" | paste -sd '|' -)" "the site job takes environment and mail sink of the other one"
assert_contains "$T_DIR/german-site.job" '    timeout-minutes: 60' "the German site group has the limit of the starter's site job (#2641)"
assert_eq 'admin admin-german layout site' "$(sed -n 's/^        group: \[\(.*\)\]$/\1/p' "$T_DIR/german.job" "$T_DIR/german-only.job" "$T_DIR/german-layout.job" "$T_DIR/german-site.job" | tr -d ' ' | tr ',' '\n' | sort | paste -sd ' ' -)" "each full group runs once"
assert_eq "$(job_block build-out-conformance | grep '^    if: ')" "$(grep '^    if: ' "$T_DIR/german.job")" "the German admin group runs in every complete run (#3051)"
for job in german-only german-layout german-site; do
	assert_contains "$T_DIR/$job.job" "    if: \${{ github.event_name == 'schedule' }}" "$job is schedule-only"
done
assert_contains "$T_DIR/german.job" '    timeout-minutes: 40' "each German group gets its own deadline"
assert_contains "$T_DIR/german.job" '      E2E_GROUP: ${{ matrix.group }}' "German jobs select the matrix group"
assert_contains "$T_DIR/german.job" "      E2E_GERMAN: 'true'" "German jobs select the build-out stack"
assert_contains "$T_DIR/german.job" '    steps: *e2e-steps' "German jobs share dependency setup"
assert_contains <(job_block nightly-notify) 'e2e-german,' "nightly notification includes German failures"
for step in 'Start native SQLite stack' 'Check' 'Synthetic QA account browser regression' 'Stop native stack and show failure logs' 'Upload blob report'; do
	assert_contains <(job_block e2e-admin | step_block "$step") "env.E2E_GERMAN != 'true'" "German job omits starter step: $step"
done
job_block e2e-admin | step_block 'Run the group in the German-only build-out' >"$T_DIR/german.block"
assert_contains "$T_DIR/german.block" "env.E2E_GERMAN == 'true'" "only the German job runs the profile"
assert_not_contains "$T_DIR/german.block" "github.event_name" "the job decides when the profile runs, not the step"
# Build-outs end after the checkout: every later step of the German job is gated on the starter check or never runs there.
job_block e2e-admin | awk '/^      - name: Starter or build-out/ { on = 1 } on' >"$T_DIR/kind.block"
assert_contains "$T_DIR/kind.block" "if [ -f .starter.lock ]; then echo 'starter=false'" "derived projects are detected right after the checkout"
assert_eq 0 "$(awk '/^      - name:/ { if (n++ > 1 && !ok) bad++; ok = 0 }
	/^        if: .*(steps\.kind\.outputs\.starter != .false.|env\.E2E_GERMAN != .true.|env\.E2E_GROUP == .content-v4.)/ { ok = 1 }
	END { if (!ok) bad++; print bad + 0 }' "$T_DIR/kind.block")" "no German step after the starter check runs in a build-out"
job_block e2e-admin | step_block 'Stop German stack and show failure logs' >"$T_DIR/german-stop.block"
assert_contains "$T_DIR/german-stop.block" "        if: always() && env.E2E_GERMAN == 'true'" "the German stack is stopped and explained also after a cut-off"
assert_contains "$T_DIR/german-stop.block" '.gitea/scripts/e2e-failure-logs.sh' "the German job prints its failure logs"
assert_not_contains "$T_DIR/german.block" 'e2e-failure-logs.sh' "failure logs are printed once"
assert_contains "$T_DIR/german.block" 'bin/build-out-conformance.sh --profile german-legal --only upgrade-path --keep' "the group runs the real profile"
# English stands behind German for the admin journeys of every complete run (#3051); the night runs them with German alone as well (#3053).
second=$(sed -n '/^ *case \$E2E_GROUP in$/,/^ *esac$/p' "$T_DIR/german.block")
for case in 'admin admin en' 'admin-german admin none' 'site site none' 'layout layout none'; do
	set -- $case
	assert_eq "$2 $3" "$(E2E_GROUP=$1 CONFORMANCE_SECOND_LOCALE= bash -euc "$second"$'\n''echo "$E2E_GROUP ${CONFORMANCE_SECOND_LOCALE:-none}"')" "$1 runs the group $2, second language $3"
done
assert_contains "$T_DIR/german.block" 'E2E_REQUIRE_STACK=1 bin/check/e2e.sh' "the group runs against a required stack"
# Exercise the workflow's port mapping between entering the build-out and starting its stack (#2550).
port_map=$(awk -F"'" '/cd .cache\/build-out-conformance\/acme-shop/ { inside=1 }
	/bin\/dev-native.sh --e2e/ { exit }
	inside && /sed -i -E .* \.env$/ { print $2 }' "$T_DIR/german.block")
assert_eq 'SYMFONY_PORT=10201
NATIVE_PUBLIC_PORT=10252
NATIVE_MAILER_SMTP_PORT=10251
NATIVE_ADMIN_PORT=10253
ADMIN_E2E_PORT=10244
NGINX_PORT=10780
NATIVE_OTHER_PORT=10851' "$(sed -E "$port_map" <<'PORTS'
SYMFONY_PORT=10701
NATIVE_PUBLIC_PORT=10752
NATIVE_MAILER_SMTP_PORT=10751
NATIVE_ADMIN_PORT=10753
ADMIN_E2E_PORT=10744
NGINX_PORT=10780
NATIVE_OTHER_PORT=10851
PORTS
)" "German stack reuses CI ports and leaves unrelated ports alone"
german_upload=$(job_block e2e-admin | step_block 'Upload German blob report')
assert_contains <(printf '%s\n' "$german_upload") 'name: e2e-blob-german-${{ env.E2E_GROUP }}' "German reports stay separate per group"
blob_upload=$(job_block e2e-admin | step_block 'Upload blob report')
html_upload=$(job_block e2e-report | step_block 'Upload HTML report')
assert_contains <(printf '%s\n' "$blob_upload") '        if: always()' "the blob upload runs even after a cancel"
assert_contains <(printf '%s\n' "$html_upload") "        if: \${{ !cancelled() && steps.scope.outputs.run != 'false' }}" "the HTML upload runs after failures, not after a cancel"
for upload in "$blob_upload" "$german_upload" "$html_upload"; do
	assert_contains <(printf '%s\n' "$upload") '        if:' "upload survives test or merge failures"
	assert_contains <(printf '%s\n' "$upload") '        continue-on-error: true' "upload failures cannot turn a passing job red"
	assert_contains <(printf '%s\n' "$upload") 'uses: https://github.com/actions/upload-artifact@ff15f0306b3f739f7b6fd43fb5d26cd321bd4de5 # v3.2.1' "upload uses the approved action"
	assert_contains <(printf '%s\n' "$upload") '          retention-days: 7' "report retention is seven days"
	assert_contains <(printf '%s\n' "$upload") '          if-no-files-found: warn' "missing files warn without masking shard failures"
done
assert_contains <(printf '%s\n' "$blob_upload") '          name: ${{ env.E2E_BLOB_ARTIFACT }}' "shared upload uses each shard artifact name"
assert_contains <(printf '%s\n' "$blob_upload") '          path: frontend/tmp/e2e/blob-report' "only shard blobs are uploaded"
assert_contains <(printf '%s\n' "$html_upload") '          name: e2e-report' "merged artifact has the agreed name"
assert_contains <(printf '%s\n' "$html_upload") '          path: frontend/tmp/e2e/playwright-report' "only the HTML report is uploaded"
assert_contains <(job_block e2e-report) '    needs: [e2e-admin, e2e-site, e2e-layout, e2e-content-v4]' "report waits for all four jobs"
assert_contains <(job_block e2e-report) "    if: \${{ !cancelled() && (github.event_name != 'pull_request' || github.base_ref == 'main' || contains(github.event.pull_request.labels.*.name, 'ci:full')) }}" "report runs after failed shards, never after a cancel, and only where the shards run"
assert_not_contains <(job_block e2e-report) 'always()' "the report job never uses always(): a cancelled run starts nothing new"
for job in e2e-admin e2e-site e2e-layout build-out-conformance; do
	assert_contains <(job_block "$job") "    if: \${{ github.event_name != 'pull_request' || github.base_ref == 'main' || contains(github.event.pull_request.labels.*.name, 'ci:full') }}" "$job runs on PRs labeled ci:full, PRs to main, nightly and manual runs"
done
# The v4 content model is a proof of the starter's own model (#2136): same scope as the other jobs, in every repository only
# with the repository variable CI_E2E_CONTENT_V4=true (the starter sets it; unset, the job is skipped).
v4_scope="(github.event_name != 'pull_request' || github.base_ref == 'main' || contains(github.event.pull_request.labels.*.name, 'ci:full'))"
v4_if="    if: \${{ $v4_scope && vars.CI_E2E_CONTENT_V4 == 'true' }}"
assert_contains <(job_block e2e-content-v4) "$v4_if" "content-v4 keeps the full scope and runs only with CI_E2E_CONTENT_V4=true"
v4_ran="      E2E_CONTENT_V4_RAN: \${{ needs.e2e-content-v4.result != 'skipped' }}"
assert_contains <(job_block e2e-report) "$v4_ran" "the report knows whether the content-v4 job ran"
assert_eq 0 "$(job_block e2e-admin | grep -c '^    needs:')" "the admin job waits for no other job"
assert_eq 0 "$(job_block e2e-site | grep -c '^    needs:')" "the site job waits for no other job"
assert_eq 0 "$(job_block e2e-layout | grep -c '^    needs:')" "the layout job waits for no other job"
assert_eq 0 "$(job_block e2e-content-v4 | grep -c '^    needs:')" "the content v4 job waits for no other job"
for shard in admin site layout content-v4; do
	download=$(job_block e2e-report | step_block "Download $shard blob report")
	assert_contains <(printf '%s\n' "$download") 'uses: https://github.com/actions/download-artifact@9bc31d5ccc31df68ecc42ccf4149144866c47d8a # v3.0.2' "shard $shard uses the approved v3 download"
	assert_contains <(printf '%s\n' "$download") "          name: e2e-blob-$shard" "shard $shard selects its named artifact"
	assert_contains <(printf '%s\n' "$download") '          path: frontend/tmp/e2e/blob-report' "named v3 download puts ZIPs directly in the merge folder"
	# a release pull request whose code a full run has tested has no blobs (#2611)
	download_if="        if: \${{ !cancelled() && steps.scope.outputs.run != 'false' }}"
	# only the optional content-v4 job can be skipped (#2136): its blob exists only when the job ran
	[ "$shard" != content-v4 ] || download_if="        if: \${{ !cancelled() && steps.scope.outputs.run != 'false' && needs.e2e-content-v4.result != 'skipped' }}"
	assert_contains <(printf '%s\n' "$download") "$download_if" "shard $shard download survives another step failing"
done
assert_contains <(job_block e2e-report) 'node tools/e2e-report-check.mjs tmp/e2e/merged.json' "the report job fails when the merged report does not hold every case of the suite (#1838)"
assert_not_contains <(job_block e2e-report) '          pattern:' "v3 does not support artifact patterns"
assert_not_contains <(job_block e2e-report) '          merge-multiple:' "v3 does not support merge-multiple"
assert_contains <(job_block e2e-report | step_block 'Merge blob reports') "        if: \${{ !cancelled() && steps.scope.outputs.run != 'false' }}" "available blobs merge even when a download fails"
assert_not_contains <(job_block e2e-report) 'SKIP' "report cannot silently skip the merge"
report_script="$T_DIR/merge.sh"
job_block e2e-report | awk '/^      - name: (Check that the merged|Scope )/ { skip = 1; next } /^      - name:/ { skip = 0 } !skip' | awk '/^        run: \|$/ { on = 1; next } /^        run: / { sub(/^        run: /, ""); print; next } /^      - / { on = 0 } on && /^          / { sub(/^          /, ""); print }' >"$report_script"
assert_contains "$report_script" 'npx --no-install playwright merge-reports --reporter html tmp/e2e/blob-report' "available blobs use the installed Playwright merger"
assert_contains "$report_script" 'PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/e2e/playwright-report' "HTML stays inside frontend/tmp/e2e"
mkdir -p "$T_DIR/report-workspace/frontend/tmp/e2e/blob-report" "$T_DIR/report-workspace/.gitea/scripts"
touch "$T_DIR/report-workspace/frontend/tmp/e2e/blob-report/report-1.zip" "$T_DIR/report-workspace/frontend/tmp/e2e/blob-report/report-2.zip"
printf '#!/bin/bash\necho "frontend dependencies prepared"\n' >"$T_DIR/report-workspace/.gitea/scripts/install-frontend.sh"
cat >"$T_DIR/npx" <<'STUB'
#!/bin/bash
# Named v3 downloads put both ZIPs at the root; the merger does not search artifact subfolders.
test -f tmp/e2e/blob-report/report-1.zip && test -f tmp/e2e/blob-report/report-2.zip || exit 2
printf '%s|%s\n' "$PLAYWRIGHT_HTML_OUTPUT_DIR" "$*" >"$E2E_MERGE_CALLS"
exit "${E2E_MERGE_RC:-0}"
STUB
chmod +x "$T_DIR/npx" "$T_DIR/report-workspace/.gitea/scripts/install-frontend.sh"
E2E_MERGE_CALLS="$T_DIR/merge-calls" PATH="$T_DIR:$PATH" run bash -c 'cd "$1" && bash -e "$2"' _ "$T_DIR/report-workspace" "$report_script"
assert_rc 0 "two available blobs invoke the merger (stubbed, no network)"
assert_contains "$T_OUT" 'frontend dependencies prepared' "report job installs the lockfile-pinned Playwright"
assert_eq 'tmp/e2e/playwright-report|--no-install playwright merge-reports --reporter html tmp/e2e/blob-report' "$(cat "$T_DIR/merge-calls")" "merger gets the HTML path and both-blob directory"
E2E_MERGE_RC=1 E2E_MERGE_CALLS="$T_DIR/merge-calls" PATH="$T_DIR:$PATH" run bash -c 'cd "$1" && bash -e "$2"' _ "$T_DIR/report-workspace" "$report_script"
assert_rc 1 "a merge failure stays visible"

echo "# Axe tests: fixed timeout, no test.slow()"
assert_contains "$T_ROOT/frontend/e2e/helpers/axe.ts" "export const AXE_TEST_TIMEOUT_MS = 180_000;" "timeout constant"
for spec in website styleguide; do
	file="$T_ROOT/frontend/e2e/public/$spec.spec.ts"
	assert_contains "$file" "AXE_TEST_TIMEOUT_MS" "$spec.spec.ts sets the axe timeout"
	assert_eq "0" "$(grep -c 'test.slow()' "$file")" "$spec.spec.ts has no test.slow()"
done

finish
