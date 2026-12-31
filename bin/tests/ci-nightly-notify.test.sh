#!/bin/bash
# Test of .gitea/scripts/ci-nightly-notify.sh (#1297) and of how ci.yml wires the nightly-notify job.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/.gitea/scripts/ci-nightly-notify.sh"
WORKFLOW="$T_ROOT/.gitea/workflows/ci.yml"
export PATH="$T_ROOT/bin/tests/stubs:$PATH" STUB_API_STATUS=1
export GITHUB_API_URL=http://gitea.test/api/v1 GITHUB_REPOSITORY=test/demo GITHUB_TOKEN=synthetic-test-token RUN_URL=http://gitea.test/test/demo/actions/runs/7
RED='{"e2e-1":{"result":"failure"},"scripts":{"result":"success"},"budget":{"result":"skipped"},"audit":{"result":"failure"}}'
GREEN='{"e2e-1":{"result":"success"},"budget":{"result":"skipped"}}'
required='build-out-conformance build-out-conformance-acme e2e-german e2e-german-only e2e-german-layout e2e-german-site'
for job in $required; do
	GREEN=$(printf '%s' "$GREEN" | jq -c --arg j "$job" '.[$j]={result:"success"}')
	RED=$(printf '%s' "$RED" | jq -c --arg j "$job" '.[$j]={result:"success"}')
done
# Gitea lists "pull_request": null on every plain issue and an object on a pull request (issue 1345).
OPEN='[{"number":40,"title":"Nightly CI red","pull_request":{"merged":false}},{"number":41,"title":"Nightly CI red","pull_request":null},{"number":42,"title":"Other","pull_request":null}]'

notify() {
	NEEDS_JSON="$1" bash "$SCRIPT" >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}

stub_api_init
stub_route GET '^/api/v1/repos/test/demo/issues\?' 200 '[]'
stub_route POST '^/api/v1/repos/test/demo/issues$' 201 '{"number":50}'
notify "$RED"
assert_rc 0 "red night without an open issue: opens one"
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/test/demo/issues$')" "red night: one issue opened"
assert_contains "$STUB_API_DIR/bodies/2.json" "Failed jobs: audit (failure), e2e-1 (failure)" "red night: failed jobs listed, sorted, no passed or skipped job"
assert_contains "$STUB_API_DIR/bodies/2.json" "actions/runs/7" "red night: run URL"
assert_not_contains "$T_OUT" "synthetic-test-token" "the token is never printed"
assert_not_contains "$STUB_API_DIR/argv.log" "synthetic-test-token" "the token is not in the process list"

stub_api_init
stub_route GET '^/api/v1/repos/test/demo/issues\?' 200 "$OPEN"
stub_route POST '^/api/v1/repos/test/demo/issues/41/comments$' 201 '{}'
notify "$RED"
assert_rc 0 "red night with an open issue: comments"
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/test/demo/issues/41/comments$')" "red night: comment on the standing issue"
assert_eq 0 "$(requests_matching '^POST /api/v1/repos/test/demo/issues$')" "red night: no second issue"

stub_api_init
stub_route GET '^/api/v1/repos/test/demo/issues\?' 200 "$OPEN"
stub_route POST '^/api/v1/repos/test/demo/issues/41/comments$' 403 '{}'
notify "$RED"
assert_rc 1 "red night, issue not writable: the job fails loudly"
assert_contains "$T_OUT" "CI_NOTIFY_TOKEN" "unwritable: names the secret to add"
assert_contains "$T_OUT" "HTTP 403" "unwritable: HTTP status"

stub_api_init
stub_route GET '^/api/v1/repos/test/demo/issues\?' 200 "$OPEN"
stub_route POST '^/api/v1/repos/test/demo/issues/41/comments$' 201 '{}'
stub_route PATCH '^/api/v1/repos/test/demo/issues/41$' 201 '{}'
notify "$GREEN"
assert_rc 0 "green night with an open issue: closes it"
assert_eq 1 "$(requests_matching '^PATCH /api/v1/repos/test/demo/issues/41$')" "green night: issue closed"

stub_api_init
stub_route GET '^/api/v1/repos/test/demo/issues\?' 200 '[]'
notify "$GREEN"
assert_rc 0 "green night without an issue: nothing to do"
assert_eq 0 "$(requests_matching '^(POST|PATCH) ')" "green night: no writes"

stub_api_init
stub_route GET '^/api/v1/repos/test/demo/issues\?' 500 '{}'
notify "$GREEN"
assert_rc 0 "green night, API down: never fails because of the notifier"

stub_api_init
stub_route GET '^/api/v1/repos/test/demo/issues\?' 200 "$OPEN"
stub_route POST '^/api/v1/repos/test/demo/issues/41/comments$' 201 '{}'
notify "$(printf '%s' "$GREEN" | jq -c '.["backend-test"]={result:"cancelled"}')"
assert_rc 0 "a cancelled job is red: comments"
assert_eq 0 "$(requests_matching '^PATCH ')" "cancelled job: the issue is not closed"
assert_contains "$STUB_API_DIR/bodies/2.json" "backend-test (cancelled)" "cancelled job listed with its result"

for job in $required; do
	for result in skipped missing; do
		stub_api_init
		stub_route GET '^/api/v1/repos/test/demo/issues\?' 200 "$OPEN"
		stub_route POST '^/api/v1/repos/test/demo/issues/41/comments$' 201 '{}'
		notify "$(printf '%s' "$GREEN" | jq -c --arg j "$job" --arg r "$result" 'if $r=="missing" then del(.[$j]) else .[$j].result=$r end')"
		assert_rc 1 "$job $result makes the scheduled check red"
		assert_contains "$STUB_API_DIR/bodies/2.json" "$job ($result)" 'the issue names the incomplete part'
		assert_eq 0 "$(requests_matching '^PATCH ')" 'an incomplete night never closes the issue'
	done
done

# Workflow structure: schedule only, waits for every other job, narrow permissions.
jobs=$(sed -n '/^jobs:/,$p' "$WORKFLOW" | sed -n 's/^  \([a-z0-9-]*\):$/\1/p' | grep -vx nightly-notify | sort | tr '\n' ' ')
needs=$(sed -n '/^  nightly-notify:/,/^  [a-z0-9-]*:$/p' "$WORKFLOW" | sed -n 's/^    needs: \[\(.*\)\]/\1/p' | tr -d ',' | tr ' ' '\n' | sort | tr '\n' ' ')
assert_eq "$jobs" "$needs" "nightly-notify needs every other job of ci.yml"
block=$(sed -n '/^  nightly-notify:/,/^  [a-z0-9-]*:$/p' "$WORKFLOW")
case $block in *"always() && github.event_name == 'schedule'"*) pass "runs on schedule only" ;; *) fail "runs on schedule only" "condition missing" ;; esac
case $block in *"issues: write"*) pass "job permission issues: write" ;; *) fail "job permission issues: write" "missing" ;; esac
finish
