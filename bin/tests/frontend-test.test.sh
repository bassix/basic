#!/bin/bash
# CI partitioning keeps the complete local check and propagates failures (#1725).
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/check/frontend-test.sh"
WF="$T_ROOT/.gitea/workflows/ci.yml"
job_block() {
	awk -v p="  $1:" '$0 == p { on = 1; print; next } /^  [A-Za-z0-9_-]+:/ { on = 0 } on { print }' "$WF"
}

# Run the real entry point with a Yarn stub, without builds, servers or dependency installation.
mkdir -p "$T_DIR/project/frontend/node_modules" "$T_DIR/tools"
printf '{}\n' >"$T_DIR/project/frontend/package.json"
cat >"$T_DIR/tools/corepack" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >>"$YARN_LOG"
[ "$*" != "${FAIL_COMMAND:-}" ]
STUB
chmod +x "$T_DIR/tools/corepack"
# A frozen clock makes the timing line exact: a real clock can tick between the test and the script (slow runners).
cat >"$T_DIR/tools/date" <<'STUB'
#!/bin/bash
[ "$*" = '+%s' ] && { echo 1000; exit 0; }
exec /bin/date "$@"
STUB
chmod +x "$T_DIR/tools/date"
# The test does not depend on the job's own clock variable.
unset CI_JOB_STARTED_AT
export YARN_LOG="$T_DIR/yarn.log"
invoke() {
	: >"$YARN_LOG"
	BASIC_ROOT="$T_DIR/project" PATH="$T_DIR/tools:$PATH" run bash "$SCRIPT" "$@"
}

invoke
assert_rc 0 "local default runs the complete check"
assert_eq 'yarn test|yarn test:tools|yarn build:public|yarn build:admin|yarn delivery:check|yarn ssr:smoke|yarn ssr:locales' "$(paste -sd '|' "$YARN_LOG")" "local stages and order remain unchanged"
CHECK_MODE=fast invoke
assert_rc 0 "local fast mode succeeds"
assert_eq 'yarn test|yarn test:tools' "$(paste -sd '|' "$YARN_LOG")" "fast mode retains both test stages"
invoke --shard 2/4
assert_rc 0 "a shard succeeds"
assert_eq 'yarn test --shard=2/4' "$(cat "$YARN_LOG")" "a shard runs only its Jest partition"
invoke --support tools
assert_rc 0 "support tools succeeds"
assert_eq 'yarn tokens:build|yarn test:tools|yarn ssr:locales' "$(paste -sd '|' "$YARN_LOG")" "the tools half generates the token CSS first, then runs the tool tests and the SSR locales"
assert_contains "$T_OUT" 'timing: setup 0 s, tests 0 s' "support prints setup and test time separately"
invoke --support builds
assert_rc 0 "support builds succeeds"
assert_eq 'yarn tokens:build|yarn build:public|yarn build:admin|yarn delivery:check|yarn ssr:smoke' "$(paste -sd '|' "$YARN_LOG")" "the builds half generates the token CSS first, then builds and checks the output"
CI_JOB_STARTED_AT=993 invoke --shard 1/4
assert_contains "$T_OUT" 'timing: setup 7 s, tests 0 s' "a shard prints its setup time from the job start"
FAIL_COMMAND='yarn test --shard=2/4' invoke --shard 2/4
assert_rc 1 "a Jest failure fails the shard"
for command in 'test' 'test:tools' 'build:admin' 'delivery:check' 'ssr:smoke' 'ssr:locales'; do
	FAIL_COMMAND="yarn $command" invoke
	assert_rc 1 "local $command failure is retained"
done
for part_command in 'tools:tokens:build' 'tools:test:tools' 'tools:ssr:locales' 'builds:tokens:build' 'builds:build:admin' 'builds:delivery:check' 'builds:ssr:smoke'; do
	FAIL_COMMAND="yarn ${part_command#*:}" invoke --support "${part_command%%:*}"
	assert_rc 1 "a failed ${part_command#*:} fails support ${part_command%%:*}"
done
for args in '--shard' '--shard 0/4' '--shard 5/4' '--shard 1/0' '--shard 1/4/2' '--shard 1/4 extra' '--support' '--support extra' '--support tools extra' '--unknown'; do
	# Only fixed test inputs are split into arguments here.
	# shellcheck disable=SC2086
	invoke $args
	assert_rc 2 "invalid arguments refused: $args"
	assert_eq '' "$(cat "$YARN_LOG")" "invalid arguments start no tools"
done

aggregate=$(job_block frontend-test)
assert_contains_text "$aggregate" '    name: Frontend · Tests' "the required context keeps its exact name"
assert_contains_text "$aggregate" '    needs: [frontend-test-shard1, frontend-test-shard2, frontend-test-shard3, frontend-test-shard4, frontend-test-tools, frontend-test-builds]' "the aggregate waits for each shard and both support jobs"
assert_contains_text "$aggregate" '    if: ${{ always() }}' "the aggregate runs after failure or cancellation"
for i in 1 2 3 4; do
	job=$(job_block "frontend-test-shard$i")
	assert_contains_text "$job" "        shard: [$i]" "shard $i runs alone"
	assert_contains_text "$job" '      fail-fast: false' "a failed shard does not cancel the others"
	assert_contains_text "$job" '    timeout-minutes: 10' "each shard has a ten-minute limit"
	assert_contains_text "$job" 'jest-steps' "shard $i uses the common steps"
	assert_contains_text "$aggregate" "$i=\${{ needs.frontend-test-shard$i.result }}" "the aggregate reads shard $i"
done
assert_contains_text "$aggregate" 'tools=${{ needs.frontend-test-tools.result }}' "the aggregate reads the tools result"
assert_contains_text "$aggregate" 'builds=${{ needs.frontend-test-builds.result }}' "the aggregate reads the builds result"
aggregate_run=$(printf '%s\n' "$aggregate" | sed -n '/^        run: |$/,$p' | sed '1d; s/^          //')
for shards in success failure cancelled skipped ''; do
	for tools in success failure cancelled skipped ''; do
		for builds in success failure cancelled skipped ''; do
			RESULTS="1=$shards 2=$shards 3=$shards 4=$shards tools=$tools builds=$builds" run bash -c "$aggregate_run"
			expected=1
			[ "$shards:$tools:$builds" != success:success:success ] || expected=0
			assert_rc "$expected" "aggregate result for shards=$shards tools=$tools builds=$builds"
		done
	done
done
for i in 1 2 3 4; do
	for state in failure skipped cancelled ''; do
		results='1=success 2=success 3=success 4=success tools=success builds=success'
		RESULTS=${results/$i=success/$i=$state} run bash -c "$aggregate_run"
		assert_rc 1 "only shard $i is '$state'"
	done
done
assert_contains <(job_block frontend-test-shard1) 'run: bin/check/frontend-test.sh --shard "$FRONTEND_TEST_SHARD"' "the matrix selects the real Jest shard"
assert_contains <(job_block frontend-test-tools) 'run: bin/check/frontend-test.sh --support "$FRONTEND_SUPPORT_PART"' "support runs in separate jobs"
assert_contains <(job_block frontend-test-tools) '      FRONTEND_SUPPORT_PART: tools' "the first support job runs the tools half"
assert_contains <(job_block frontend-test-builds) '      FRONTEND_SUPPORT_PART: builds' "the second support job runs the builds half"
assert_contains <(job_block frontend-test-builds) '    steps: *frontend-support-steps' "both support jobs share one step list"
assert_contains <(job_block frontend-test-builds) '    timeout-minutes: 10' "the builds job has the same ten-minute limit"
# Execute the workflow's setup with command probes and apt/mirror calls replaced: no host changes or network.
TOOLS_SETUP=$(job_block frontend-test-tools | awk '
	/^      - name: Tools / { step = 1; next }
	step && /^        run: \|/ { body = 1; next }
	body && /^      - / { exit }
	body { sub(/^          /, ""); print }')
[ -n "$TOOLS_SETUP" ] && pass "the shared support setup is present" || fail "the shared support setup is present"
export TOOLS_SETUP APT_LOG="$T_DIR/apt.log" MIRROR_LOG="$T_DIR/mirror.log"
support_setup() {
	: >"$APT_LOG"
	: >"$MIRROR_LOG"
	MISSING_TOOL=$1 APT_RC=$2 run bash -c '
		command() {
			if [ "$1" = -v ]; then
				case "$2" in git|jq|python3) [ "$2" != "$MISSING_TOOL" ]; return ;; esac
			fi
			builtin command "$@"
		}
		timeout() { printf "%s\n" "$*" >>"$APT_LOG"; return "$APT_RC"; }
		sed() { echo mirror >>"$MIRROR_LOG"; }
		eval "$TOOLS_SETUP"
	'
}
for missing in git jq python3; do
	support_setup "$missing" 0
	assert_rc 0 "stock support installs a missing $missing"
	assert_eq 1 "$(grep -c '^150 sh -c ' "$APT_LOG")" "missing $missing uses one bounded apt attempt"
	assert_contains "$APT_LOG" '--no-install-recommends git jq python3' "missing $missing installs every tool dependency"
done
assert_contains "$APT_LOG" 'Acquire::Retries=2' "apt retries are bounded"
assert_contains "$APT_LOG" 'Acquire::http::Timeout=15' "HTTP has a deadline"
assert_contains "$APT_LOG" 'Acquire::https::Timeout=15' "HTTPS has a deadline"
support_setup none 99
assert_rc 0 "prebuilt support skips apt when every tool is present"
assert_eq '' "$(cat "$APT_LOG")" "prebuilt support makes no apt calls"
support_setup jq 124
assert_rc 1 "exhausted apt attempts fail the support job"
assert_eq 4 "$(grep -c '^150 sh -c ' "$APT_LOG")" "apt stops after four attempts"
assert_eq 2 "$(wc -l <"$MIRROR_LOG" | tr -d ' ')" "the last two attempts use the alternate mirror"
for job in frontend-test-shard1 frontend-test-tools; do
	assert_contains <(job_block "$job") '        run: echo "CI_JOB_STARTED_AT=$(date +%s)" >> "$GITHUB_ENV"' "$job records its start for the setup time"
done
for job in budget nightly-notify; do
	assert_contains <(job_block "$job") 'frontend-test-shard1, frontend-test-shard2, frontend-test-shard3, frontend-test-shard4, frontend-test-tools, frontend-test-builds, frontend-test,' "$job waits for the entire frontend test layout"
done
finish
