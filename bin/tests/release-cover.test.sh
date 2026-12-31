#!/bin/bash
# Test of the full run that stands in for the tests of a release pull request (#2611): the proof of a complete run (release-proof.sh),
# bin/lib/release-run.sh, .gitea/scripts/release-cover.sh and their use in ci-scope.sh and ci.yml. A real shallow checkout of a local origin; a curl stub
# answers for the API; no network.
. "$(dirname "$0")/lib.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
CI="$T_ROOT/.gitea/workflows/ci.yml"
export API_STUB="$T_DIR/api"
mkdir -p "$T_DIR/bin" "$API_STUB"
cat >"$T_DIR/bin/curl" <<'SH'
#!/bin/bash
# curl stub: -o <body> -w <format> <url>; answers from $API_STUB (run.json, jobs.json, jobs2.json for the second page
# of the jobs, code-<name>, unreachable).
body='' url=''
while [ $# -gt 0 ]; do
	case "$1" in
	-o) body=$2; shift ;;
	-w | --max-time | --retry | --retry-delay | --retry-max-time | -K) shift ;;
	--silent | --show-error) ;;
	*) url=$1 ;;
	esac
	shift
done
cat >/dev/null
echo "$url" >>"$API_STUB/requests"
[ ! -e "$API_STUB/unreachable" ] || exit 7
case "$url" in
*/jobs\?*page=2) name=jobs; [ ! -e "$API_STUB/jobs2.json" ] || name=jobs2 ;;
*/jobs\?*) name=jobs ;;
*) name=run ;;
esac
cp "$API_STUB/$name.json" "$body"
cat "$API_STUB/code-$name" 2>/dev/null || printf 200
SH
chmod +x "$T_DIR/bin/curl"

# The origin holds the cut, an older commit of develop with other product code, and the head of the release branch.
W="$T_DIR/work" ORIGIN="$T_DIR/origin.git" J="$T_DIR/job"
git init -q --bare "$ORIGIN"
git -C "$ORIGIN" config uploadpack.allowReachableSHA1InWant true
git init -q -b develop "$W"
mkdir -p "$W/.gitea" "$W/bin" "$W/backend/src" "$W/changelog.d" "$W/docs/qa" "$W/plan"
cp -R "$T_ROOT/.gitea/scripts" "$W/.gitea/"
cp -R "$T_ROOT/bin/lib" "$W/bin/"
mkdir -p "$W/fixtures/demo/starter"
printf 'before cut\n' >"$W/fixtures/demo/starter/set.json"
printf 'old\n' >"$W/backend/src/Product.php"
printf '# Changelog\n' >"$W/CHANGELOG.md"
printf 'plan\n' >"$W/plan/README.md"
printf -- '- change\n' >"$W/changelog.d/1.added.md"
commit() { git -C "$W" add -A && git -C "$W" commit -q -m "$1" && git -C "$W" rev-parse HEAD; }
OLDER=$(commit older)
printf 'new\n' >"$W/backend/src/Product.php"
CUT=$(commit cut)
git -C "$W" checkout -q -b release/v3.8.0
printf '# Changelog\n\n## [3.8.0]\n' >"$W/CHANGELOG.md"
rm "$W/changelog.d/1.added.md"
printf 'test definition\n' >"$W/docs/qa/v3.8.0.md"
printf 'released\n' >"$W/plan/README.md"
printf 'cut date\n' >"$W/fixtures/demo/starter/set.json"
RELEASE=$(commit release)
printf 'changed after the cut\n' >"$W/backend/src/Product.php"
PRODUCT=$(commit product)
git -C "$W" checkout -q "$RELEASE"
chmod +x "$W/CHANGELOG.md"
MODE=$(commit mode)
# the tested files under another commit (#3068), as after a rebase or a squash; and the same with one byte changed
SAME=$(git -C "$W" commit-tree "$CUT^{tree}" -p "$OLDER" -m 'the same files')
git -C "$W" checkout -q "$SAME"
printf 'Before cut\n' >"$W/fixtures/demo/starter/set.json"
BYTE=$(commit 'one byte')
git -C "$W" push -q "$ORIGIN" develop "$RELEASE:refs/pull/7/head" "$PRODUCT:refs/pull/8/head" "$MODE:refs/pull/9/head" "$SAME:refs/pull/10/head" "$BYTE:refs/pull/11/head"

# checkout_job <sha>: what the checkout step leaves behind, one commit without history
checkout_job() {
	rm -rf "$J"
	git init -q "$J"
	git -C "$J" remote add origin "file://$ORIGIN"
	git -C "$J" fetch -q --no-tags --depth 1 origin "$1"
	git -C "$J" checkout -q --detach FETCH_HEAD
}
# run_json [commit] [event] [status] [conclusion] [workflow] [attempt]
run_json() {
	printf '{"id":6200,"url":"https://git.test/api/v1/repos/o/r/actions/runs/6200","html_url":"https://git.test/o/r/actions/runs/6200","display_title":"a title with \\"head_sha\\":\\"0\\" in it","path":"%s","event":"%s","run_attempt":%s,"head_sha":"%s","head_branch":"develop","status":"%s","conclusion":"%s","repository":{"id":2,"name":"r"}}\n' \
		"${5:-ci.yml@refs/heads/develop}" "${2:-schedule}" "${6:-1}" "${1:-$CUT}" "${3:-completed}" "${4:-success}" >"$API_STUB/run.json"
}
# job <name> <commit> <status> <conclusion> [id]: one job of attempt 1. Its step repeats the name of the proof: a green step must never pass for the job.
job() {
	printf '{"id":%s,"run_id":6200,"name":"%s","labels":["ubuntu-latest"],"run_attempt":1,"head_sha":"%s","head_branch":"develop","status":"%s","conclusion":"%s","runner_id":4,"steps":[{"name":"Release · Proof","number":0,"status":"completed","conclusion":"success"}]}' "${5:-1}" "$1" "$2" "$3" "$4"
}
# jobs_json [status] [conclusion] [commit]: a green job and the proof
jobs_json() {
	printf '{"jobs":[%s,%s],"total_count":2}\n' "$(job 'Backend · Quality' "$CUT" completed success)" "$(job 'Release · Proof' "${3:-$CUT}" "${1:-completed}" "${2-success}" 2)" >"$API_STUB/jobs.json"
}
NAMED=$'## Evidence\r\n\r\n- text\r\n\r\nRefs #9\r\nFull-Run: https://git.test/o/r/actions/runs/6200\r\nAI-Log: ai-log/x.md\r\n'
reset() {
	rm -rf "$API_STUB"
	mkdir -p "$API_STUB"
	BODY=$NAMED
	run_json
	jobs_json
	checkout_job "$RELEASE"
}
in_job() { (cd "$J" && env "$@"); }
# scope <area> [VAR=value]…: ci-scope.sh as the workflow calls it on the release pull request with the description BODY
scope() {
	local area=$1
	shift
	: >"$T_DIR/output"
	run in_job "PATH=$T_DIR/bin:$PATH" GITHUB_EVENT_NAME=pull_request CI_SCOPE_BASE=main GITHUB_HEAD_REF=release/v3.8.0 CI_PR_BODY="$BODY" \
		GITHUB_TOKEN=release-canary-token GITHUB_REPOSITORY=o/r GITHUB_SERVER_URL=https://git.test GITHUB_OUTPUT="$T_DIR/output" "$@" \
		.gitea/scripts/ci-scope.sh "$area"
}
run_of() { sed -n 's/^run=//p' "$T_DIR/output"; }
# in_full <text of the reason> <description>: the job runs in full and its log says why
in_full() {
	assert_rc 0 "$2: the scope step itself never fails"
	assert_eq true "$(run_of)" "$2: everything runs"
	assert_contains "$T_OUT" "$1" "$2: the log names the reason"
}

echo '# a release pull request whose code a full run has tested'
reset
for area in backend frontend e2e visual conformance; do
	scope "$area"
	assert_rc 0 "$area: exit 0"
	assert_eq false "$(run_of)" "$area is covered"
	assert_contains "$T_OUT" "run=false (the full run 6200 tested this code at ${CUT:0:12}, only release files differ: https://git.test/o/r/actions/runs/6200)" "$area: one line names the run and its commit"
	assert_eq 1 "$(grep -c . "$T_OUT")" "$area: exactly one line"
done
for area in docs tooling deps; do
	scope "$area"
	assert_eq true "$(run_of)" "$area always runs on a release"
done
scope tooling
assert_contains "$T_DIR/output" 'tests=all' 'tooling runs every self-test'
assert_eq true "$(git -C "$J" rev-parse --is-shallow-repository)" 'the checkout stays shallow'
assert_not_contains "$API_STUB/requests" 'release-canary-token' 'the token is in no address'
for text in 'Full-Run: 6200' 'Full-Run: https://git.test/o/r/actions/runs/6200/'; do
	BODY=$'a\n'$text
	scope backend
	assert_eq false "$(run_of)" "accepted as last line: $text"
done
reset
run_json "$CUT" workflow_dispatch
scope backend
assert_eq false "$(run_of)" 'a manual run counts like the nightly one'

echo '# canaries: without the evidence everything runs'
reset
checkout_job "$PRODUCT"
scope backend
in_full "the code differs from the commit ${CUT:0:12} of run 6200: Invalid release path or mode: backend/src/Product.php" 'a product file changed after the cut'
reset
checkout_job "$MODE"
scope backend
in_full 'Invalid release path or mode: CHANGELOG.md' 'a release file became executable'
reset
run_json "$OLDER"
jobs_json completed success "$OLDER"
scope frontend
in_full "the code differs from the commit ${OLDER:0:12} of run 6200" 'the run tested another commit'
reset
run_json 1111111111111111111111111111111111111111
jobs_json completed success 1111111111111111111111111111111111111111
scope backend
in_full 'cannot be fetched' 'the commit of the run does not exist'
reset
BODY=$'Refs #9\r\nAI-Log: ai-log/x.md'
scope backend
in_full "pull request to 'main' runs everything" 'no run is named'
assert_eq no "$([ -e "$API_STUB/requests" ] && echo yes || echo no)" 'then nobody is asked'
BODY='The line Full-Run: names the run.'
scope backend
in_full 'names no full run of the cut' 'the words stand in a sentence'
reset
BODY=$'Full-Run: 6200\r\nFull-Run: 6201'
scope backend
in_full 'names more than one full run' 'two runs are named'
for text in 'Full-Run: soon' 'Full-Run: https://git.test/o/r/pulls/6200' 'Full-Run: 6200x'; do
	reset
	BODY=$text
	scope backend
	in_full 'holds no run number' "no run number: $text"
done
for state in 'completed failure' 'completed skipped' 'completed cancelled' 'in_progress '; do
	reset
	jobs_json "${state% *}" "${state#* }"
	scope backend
	in_full 'its job "Release · Proof" is not green or missing' "the proof is $state, although the run and every other job are green"
done
for state in 'completed failure' 'completed cancelled' 'in_progress '; do
	reset
	run_json "$CUT" schedule "${state% *}" "${state#* }"
	scope backend
	in_full 'run 6200 is not green' "the proof is green, but the run itself is $state"
done
reset
run_json "$CUT" schedule completed success '' 2
scope backend
in_full 'is not green or missing' 'the proof belongs to an older attempt of the run'
reset
printf '{"jobs":[%s],"total_count":1}\n' "$(job 'Backend · Quality' "$CUT" completed success)" >"$API_STUB/jobs.json"
scope backend
in_full 'is not green or missing' 'a run from before the proof existed; a step with its name is none'
reset
run_json "$CUT" schedule completed success 'cd.yml@refs/heads/develop'
scope backend
in_full 'belongs to the workflow cd.yml' 'a green run of another workflow'
echo '# an unreadable API never narrows a check'
for name in run jobs; do
	reset
	printf 404 >"$API_STUB/code-$name"
	scope backend
	in_full 'the API answered HTTP 404' "the answer for $name is missing"
done
reset
: >"$API_STUB/unreachable"
scope backend
in_full 'the API cannot be reached' 'the API is down'
for answer in '' null '{"jobs":[],"total_count":0}'; do
	reset
	printf '%s' "$answer" >"$API_STUB/jobs.json"
	scope backend
	in_full '6200 is not' "the list of jobs is '$answer'"
	reset
	printf '%s' "$answer" >"$API_STUB/run.json"
	scope backend
	in_full 'run 6200 is not readable' "the run is '$answer'"
done
for name in run jobs; do
	reset
	answer=$(cat "$API_STUB/$name.json")
	printf '%s' "${answer%?}" >"$API_STUB/$name.json"
	scope backend
	in_full 'run 6200 is not readable' "the answer for $name is cut off after its last value"
done
reset
answer=$(cat "$API_STUB/jobs.json")
printf '%s' "${answer/\"total_count\":2/\"total_count\":3}" >"$API_STUB/jobs.json"
scope backend
in_full 'the list of jobs of run 6200 is not complete' 'the server knows more jobs than it sent'
reset
answer=$(cat "$API_STUB/jobs.json")
printf '%s' "${answer//\"run_id\":6200/\"run_id\":6199}" >"$API_STUB/jobs.json"
scope backend
in_full 'is not green or missing' 'the proof belongs to another run'
echo '# a run has more jobs than a page holds (#2793): the list is read page by page'
fifty=$(for i in $(seq 1 50); do job "job $i" "$CUT" completed success "$i"; [ "$i" = 50 ] || printf ,; done)
reset
printf '{"jobs":[%s],"total_count":51}\n' "$fifty" >"$API_STUB/jobs.json"
printf '{"jobs":[%s],"total_count":51}\n' "$(job 'Release · Proof' "$CUT" completed success 51)" >"$API_STUB/jobs2.json"
scope backend
assert_eq false "$(run_of)" 'the proof on the second page counts'
assert_eq 2 "$(grep -c '/jobs?' "$API_STUB/requests")" 'two pages are read, no more'
printf '{"jobs":[%s],"total_count":52}\n' "$(job 'Release · Proof' "$CUT" completed success 51)" >"$API_STUB/jobs2.json"
scope backend
in_full 'the list of jobs of run 6200 is not complete' 'the total changes between the pages'
printf '{"jobs":[],"total_count":51}\n' >"$API_STUB/jobs2.json"
scope backend
in_full 'the list of jobs of run 6200 is not complete' 'the second page is empty'
rm "$API_STUB/jobs2.json" # the server sends the first page again
scope backend
in_full 'the list of jobs of run 6200 is not complete' 'a job on two pages is no second job'
reset
printf '{"jobs":[%s,%s],"total_count":2}\n' "$(job 'Backend · Quality' "$CUT" completed success)" "$(job 'Release · Proof' "$CUT" completed success)" >"$API_STUB/jobs.json"
scope backend
in_full 'the list of jobs of run 6200 is not complete' 'one id twice on one page'
reset
printf '{"jobs":[%s],"total_count":2}\n' "$(job 'Backend · Quality' "$CUT" completed success)" >"$API_STUB/jobs.json"
printf '{"jobs":[%s],"total_count":2}\n' "$(job 'Release · Proof' "$CUT" completed success)" >"$API_STUB/jobs2.json"
scope backend
in_full 'the list of jobs of run 6200 is not complete' 'one id on two pages'
reset
answer=$(cat "$API_STUB/jobs.json")
printf '%s' "${answer/\"id\":2,/}" >"$API_STUB/jobs.json"
scope backend
in_full 'the list of jobs of run 6200 is not complete' 'a job without an id'
reset
printf '#!/bin/sh\nexit 127\n' >"$T_DIR/bin/node" && chmod +x "$T_DIR/bin/node"
scope backend
in_full 'or node is not installed' 'an image without node'
rm "$T_DIR/bin/node"
reset
printf '#!/bin/sh\nln -s "%s" "%s"\necho installed\n' "$(command -v node)" "$T_DIR/bin/node" >"$J/.gitea/scripts/setup-node.sh"
scope backend "PATH=$T_DIR/bin:/usr/bin:/bin"
assert_eq false "$(run_of)" 'a stock PHP image gets Node before the answer is read'
assert_eq 1 "$(grep -c . "$T_OUT")" 'the installation adds no line to the log of the decision'
rm "$T_DIR/bin/node"
reset
scope backend CI_SCOPE_API=false
in_full 'switched off' 'CI_SCOPE_API=false'
reset
scope backend GITHUB_TOKEN=
in_full 'no token or repository' 'no token'

echo '# a hotfix may name a run of exactly the same files (#3068)'
hotfix() { scope "$1" GITHUB_HEAD_REF=hotfix/3065-font-weights "${@:2}"; }
reset
assert_eq "$(git -C "$W" rev-parse "$CUT^{tree}")" "$(git -C "$W" rev-parse "$SAME^{tree}")" 'the fixture: one tree'
[ "$CUT" != "$SAME" ] && pass 'under two commits' || fail 'under two commits'
for sha in "$CUT" "$SAME"; do
	checkout_job "$sha"
	for area in backend frontend e2e visual conformance; do
		hotfix "$area"
		assert_eq false "$(run_of)" "$area is covered at ${sha:0:7}"
		assert_contains "$T_OUT" "the full run 6200 tested exactly these files at ${CUT:0:12}: https://git.test/o/r/actions/runs/6200" 'the log names the run and its commit'
	done
	for area in docs tooling deps; do
		hotfix "$area"
		assert_eq true "$(run_of)" "$area always runs on a hotfix"
	done
done
for sha in "$BYTE" "$RELEASE" "$PRODUCT"; do
	checkout_job "$sha"
	hotfix backend
	in_full "the files differ from the commit ${CUT:0:12} of run 6200" "a hotfix that differs at ${sha:0:7}, in one byte or in a release file"
done
reset
checkout_job "$SAME"
jobs_json completed skipped
hotfix backend
in_full 'is not green or missing' 'the same files, but the run has no proof'
reset
checkout_job "$SAME"
hotfix backend CI_SCOPE_FULL=true
in_full 'labeled ci:full' 'the label wins on a hotfix too'
reset
BODY='Refs #9'
hotfix backend
in_full "pull request to 'main' runs everything" 'a hotfix that names no run'
hotfix backend CI_SCOPE_BASE=develop CI_PR_BODY="$NAMED"
assert_not_contains "$T_OUT" 'run 6200' 'a pull request into develop never relies on a run'
scope backend GITHUB_HEAD_REF=hotfix/no-number CI_PR_BODY="$NAMED"
in_full 'is no release or hotfix branch' 'a hotfix branch without an issue'

echo '# only a release or hotfix pull request into main asks'
reset
scope backend CI_SCOPE_FULL=true
in_full 'labeled ci:full' 'the label ci:full'
assert_eq no "$([ -e "$API_STUB/requests" ] && echo yes || echo no)" 'the label asks nobody'
for branch in feature/2611-release-in-one-hour develop; do
	scope backend GITHUB_HEAD_REF="$branch"
	in_full "pull request to 'main' runs everything" "$branch into main"
done
scope backend GITHUB_HEAD_REF=release/v3.8.0-test.1
in_full 'is no release or hotfix branch' 'a branch name that is no release'
scope conformance GITHUB_EVENT_NAME=schedule
in_full "event 'schedule' runs everything" 'the nightly run'
assert_eq no "$([ -e "$API_STUB/requests" ] && echo yes || echo no)" 'none of them asks the API'

echo '# the workflow'
job_block() { awk -v p="  $1:" '$0 == p { on = 1; print; next } /^  [A-Za-z0-9_-]+:/ { on = 0 } /^  # =====/ { on = 0 } on { print }' "$CI"; }
for job in build-out-conformance e2e-report; do
	assert_eq 1 "$(job_block "$job" | grep -c '^        run: .gitea/scripts/ci-scope.sh')" "$job has a scope step"
	assert_eq 0 "$(job_block "$job" | awk '/run: .gitea\/scripts\/ci-scope.sh/ { on = 1; next } on && /^      - name:/ { n++ } on && /^        if: .*steps.scope.outputs.run != .false./ { g++ } END { print n - g }')" "$job gates every later step"
done
for job in secret-scan ai-log docs-lint; do
	assert_eq 0 "$(job_block "$job" | grep -c 'steps.scope')" "$job runs on every release pull request"
done
assert_contains "$CI" "  CI_PR_BODY: \${{ github.base_ref == 'main' && github.event.pull_request.body || '' }}" 'every job reads the same description, the one of the event'

echo '# the proof of a complete run'
# Every job of ci.yml belongs to a complete run or stands here with the reason why it does not. A new job must be added on one side.
EXCEPTIONS='release-proof is the proof itself
nightly-notify only reports the result of the night
budget measures ordinary pull requests to develop
e2e-smoke runs on ordinary pull requests to develop only; the full journeys contain its tests
e2e-german-layout runs in the night only, so a manual run could never be complete; Nightly · Notify reports it
e2e-german-site runs only in the night like e2e-german-layout
visual-library-part1 runs on ordinary pull requests to develop only, visual covers it in full runs
visual-library-part2 runs on ordinary pull requests to develop only, visual covers it in full runs
visual-library-part3 runs on ordinary pull requests to develop only, visual covers it in full runs
visual-library-part4 runs on ordinary pull requests to develop only, visual covers it in full runs
visual-library-result is the result of the parts of visual-library, on the same pull requests only'
NEEDS=$(job_block release-proof | sed -n 's/^    needs: \[\(.*\)\]$/\1/p' | tr -d ' ' | tr ',' '\n')
assert_eq "$(sed -n '/^jobs:/,$s/^  \([A-Za-z0-9_-]*\):$/\1/p' "$CI" | sort)" "$({ printf '%s\n' "$NEEDS"; printf '%s\n' "$EXCEPTIONS" | sed 's/ .*//'; } | sort)" 'every job is needed by the proof or a named exception, and none is both'
# the jobs that a variable or only the night switches on, exactly as the condition of the job has it
switched=''
for job in $NEEDS; do
	name=$(job_block "$job" | sed -n "s/^    if: .*vars\\.\([A-Z0-9_]*\) == 'true' }}\$/\1/p")
	[ -z "$name" ] || switched="$switched${switched:+ }\${{ vars.$name != 'true' && '$job' || '' }}"
	# a job of the night only: a release that names a nightly run has it, a manual run is complete without it (#3053)
	[ "$(job_block "$job" | grep '^    if: ')" != "    if: \${{ github.event_name == 'schedule' }}" ] ||
		switched="$switched${switched:+ }\${{ github.event_name != 'schedule' && '$job' || '' }}"
done
assert_eq "          SWITCHED_OFF: $switched" "$(job_block release-proof | grep '^          SWITCHED_OFF: ')" 'only a job that its variable or the day switches off may be skipped'
assert_eq "    if: \${{ always() && (github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, 'ci:full') || (github.base_ref == 'main' && !contains(github.event.pull_request.body, 'Full-Run:'))) }}" \
	"$(job_block release-proof | grep '^    if: ')" 'it starts in every run that can be complete, whatever the other jobs did'
# proof <results> [VAR=value]…: the script as the nightly run calls it; <results> replaces the result of single jobs, `job=result …`
proof() {
	local results
	results=$(printf '%s\n' "$NEEDS" | jq -Rnc --arg change "$1" '([$change | splits(" +") | select(. != "") | split("=") | {key: .[0], value: .[1]}] | from_entries) as $c
		| [inputs | {key: ., value: {outputs: {}, result: ($c[.] // "success")}}] | from_entries | with_entries(select(.value.result != "missing"))')
	shift
	run env GITHUB_EVENT_NAME=schedule NEEDS_JSON="$results" SWITCHED_OFF= "$@" "$T_ROOT/.gitea/scripts/release-proof.sh"
}
proof ''
assert_rc 0 'the night with every job green'
assert_contains "$T_OUT" "complete run, every job succeeded: event 'schedule' runs everything" 'the log says why the run is complete'
for result in failure cancelled skipped missing; do
	proof "visual=$result"
	assert_rc 1 "a job with the result $result"
	assert_contains "$T_OUT" "these jobs did not succeed: visual ($([ "$result" = missing ] && echo 'no result' || echo "$result"))" 'the job is named'
done
for job in build-out-conformance build-out-conformance-acme; do
	proof "$job=skipped"
	assert_rc 1 "$job must run in a complete release"
	assert_contains "$T_OUT" "$job (skipped)" 'proof names the skipped profile'
done
proof 'e2e-content-v4=skipped' SWITCHED_OFF=e2e-content-v4
assert_rc 0 'a job that its variable switches off may be skipped'
proof 'e2e-german-only=skipped' SWITCHED_OFF='e2e-german-only'
assert_rc 0 'a run by day is complete without the job of the night'
assert_contains "$T_OUT" 'Switched off in this run: e2e-german-only' 'the log names it'
proof 'e2e-german-only=skipped' SWITCHED_OFF=' '
assert_rc 1 'a night without the journeys in German alone proves nothing'
proof 'e2e-content-v4=failure audit=skipped' SWITCHED_OFF=e2e-content-v4
assert_contains "$T_OUT" 'e2e-content-v4 (failure), audit (skipped)' 'it may not fail, and no other job may be skipped'
for results in '' null '[]' '{'; do
	proof '' NEEDS_JSON="$results"
	assert_rc 1 "results '$results'"
done
release="GITHUB_EVENT_NAME=pull_request CI_SCOPE_BASE=main GITHUB_HEAD_REF=release/v3.8.0"
# shellcheck disable=SC2086
{
	proof '' $release CI_PR_BODY="$NAMED"
	assert_rc 1 'a release that names a full run is never complete, even when every job is green'
	assert_contains "$T_OUT" 'this run is not complete: release or hotfix pull request names a full run and may rely on it' 'the reason is named'
	proof '' $release CI_PR_BODY="$NAMED" CI_SCOPE_FULL=true
	assert_rc 0 'with the label ci:full every job ran in full'
	proof '' $release CI_PR_BODY='Refs #9'
	assert_rc 0 'so it did without a named run'
	proof '' $release CI_SCOPE_BASE=develop
	assert_rc 1 'a pull request to develop runs only what it changes'
	proof '' $release CI_SCOPE_BASE=develop CI_SCOPE_FULL=true
	assert_rc 0 'with the label ci:full it is complete, so it can count for its squash commit (#3068)'
	proof '' $release GITHUB_HEAD_REF=hotfix/3065-font CI_PR_BODY="$NAMED"
	assert_rc 1 'a hotfix that names a full run is never complete either'
}

echo '# only the version manifest can change, and only on a feature release'
(
	. "$T_ROOT/bin/lib/review-authors.sh"
	printf ':100644 100644 a b M\0fixtures/demo/starter/set.json\0' >"$T_DIR/raw"
	release_paths "$T_DIR" v3.8.0 || exit 1
	if release_paths "$T_DIR" v3.8.1; then exit 1; fi
	printf ':100644 100644 a b M\0fixtures/demo/starter/content/version-3-8.de.md\0' >"$T_DIR/raw"
	if release_paths "$T_DIR" v3.8.0; then exit 1; fi
	printf ':100644 000000 a b D\0fixtures/demo/starter/set.json\0' >"$T_DIR/raw"
	if release_paths "$T_DIR" v3.8.0; then exit 1; fi
) 2>"$T_ERR" && pass 'only the existing manifest on a feature cut' || fail 'version post release boundary'

echo '# no release file is an input of a job that relies on the full run'
# The names come from release_paths. The jobs of docs, tooling and deps always run; what is left tests backend/ and frontend/.
names=$(sed -n '/^release_paths() {/,/^}/p' "$T_ROOT/bin/lib/review-authors.sh" | sed -n 's/^		\(.*\)) valid=1 ;;$/\1/p' | tr '|' '\n' | sed -E -e 's/[" ]//g' -e 's#(\$version\.md|\*)$##' -e '/^$/d')
for name in CHANGELOG.md docs/api/topics/index.md docs/qa/ changelog.d/ plan/README.md fixtures/demo/starter/set.json; do
	printf '%s\n' "$names" | grep -Fxq "$name" && pass "the list of release files holds $name" || fail "the list of release files holds $name" "$names"
done
readers() { git -C "$1" grep -nF -f - -- backend frontend ':!*.md' <<<"$names"; }
assert_eq '' "$(readers "$T_ROOT")" 'no file of backend/ or frontend/ names a release file'
git -C "$W" checkout -q --detach "$CUT"
mkdir -p "$W/backend/tests"
printf "file_get_contents('../docs/api/topics/index.md');\n" >"$W/backend/tests/x.php"
git -C "$W" add backend/tests/x.php
assert_contains <(readers "$W") 'backend/tests/x.php:1:' 'a test that reads one is found'
finish
