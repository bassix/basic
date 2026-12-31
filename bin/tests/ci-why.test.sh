#!/bin/bash
. "$(dirname "$0")/ollama-fixture.sh"
SCRIPT="$T_ROOT/bin/ci-why.sh"
export GITEA_TOKEN=synthetic-test-token GITEA_URL=http://gitea.test GITEA_OWNER=test GITEA_REPO=demo
stub_api_init
stub_route GET '^/api/v1/repos/test/demo/pulls/632$' 200 '{"head":{"sha":"abc123"}}'
stub_route GET '^/api/v1/repos/test/demo/actions/runs\?' 200 '{"workflow_runs":[{"id":22,"head_sha":"abc123"},{"id":23,"head_sha":"def456"}]}'
stub_route GET '^/api/v1/repos/test/demo/actions/runs/22/jobs\?' 200 '{"jobs":[{"id":44,"name":"scripts","conclusion":"failure","steps":[{"name":"test","conclusion":"failure"}]},{"id":45,"name":"green","conclusion":"success"}]}'
stub_route GET '^/api/v1/repos/test/demo/actions/jobs/44/logs$' 200 'test output
file.sh:42: error: mismatch
GITEA_TOKEN=synthetic-test-token'
run bash "$SCRIPT" 632
assert_rc 0 'PR resolves failed job'
assert_contains "$T_OUT" 'Likely cause: fixture mismatch.' 'summary printed'
assert_contains "$HELPER_CALLS" 'summarize-log' 'uses summary role'
assert_contains "$HELPER_CALLS" 'Step: test' 'includes failed step'
assert_not_contains "$HELPER_CALLS" 'synthetic-test-token' 'logs redacted before model'
assert_eq 0 "$(requests_matching '^POST ')" 'Gitea reads are GET only'
assert_eq 0 "$(requests_matching 'jobs/45/logs')" 'does not fetch successful job log'
HELPER_RC=2 run bash "$SCRIPT" abc123
assert_rc 0 'SHA offline fallback never gates'
assert_contains "$T_OUT" 'file.sh:42: error: mismatch' 'fallback preserves failure location'
assert_not_contains "$T_OUT" 'synthetic-test-token' 'fallback redacts token'
assert_contains "$T_ERR" 'grep/tail fallback' 'fallback note'
HELPER_TEXT="$(printf 'Summary line\n%.0s' {1..20})" run bash "$SCRIPT" abc123
assert_eq 10 "$(wc -l <"$T_OUT" | tr -d ' ')" 'summary hard capped at ten lines'
HELPER_RC=1 HELPER_ERROR='System prompt missing: .agents/ollama/summarize-log.md' run bash "$SCRIPT" abc123
assert_rc 0 'missing role also falls back'
assert_contains "$T_ERR" 'System prompt missing' 'missing role error visible'
assert_contains "$T_OUT" 'file.sh:42' 'missing role keeps fallback'
run bash "$SCRIPT" 'bad/input'
assert_rc 1 'invalid identifier rejected'
run bash "$SCRIPT" ffffff
assert_rc 0 'no run never gates'
assert_contains "$T_ERR" 'no matching Actions run' 'no run note'
rm -rf "$STUB_API_DIR"
stub_api_init
stub_route GET '^/api/v1/repos/test/demo/actions/runs\?' 200 '{"workflow_runs":[{"id":22,"head_sha":"abc123"}]}'
stub_route GET '^/api/v1/repos/test/demo/actions/runs/22/jobs\?' 200 '{"jobs":[{"id":44,"name":"scripts","status":"failure"}]}'
stub_route GET '^/api/v1/repos/test/demo/actions/jobs/44/logs$' 200 "$(for i in $(seq 1 55); do printf 'pad-%s.sh:%s: error: padding padding padding\n' "$i" "$i"; done; printf 'late-file.sh:99: error: final failure\n')"
: >"$HELPER_CALLS"
HELPER_LIMIT=2048 run bash "$SCRIPT" abc123
assert_rc 0 'large logs are reduced through multiple model calls'
assert_contains "$HELPER_CALLS" 'late-file.sh:99' 'late failure reaches the model'
assert_eq 4 "$(wc -l <"$T_OUT" | tr -d ' ')" 'combined summary remains within ten lines'
if [ "$(grep -c '^summarize-log$' "$HELPER_CALLS")" -gt 1 ]; then pass 'large log chunking exercised'; else fail 'large log chunking exercised'; fi
HELPER_LIMIT=1024 run bash "$SCRIPT" abc123
assert_rc 0 'bounded reduction can fall back with a very small context'
assert_contains "$T_ERR" 'grep/tail fallback' 'bounded reduction explains fallback'
assert_contains "$T_OUT" 'late-file.sh:99' 'bounded reduction fallback keeps late failure'
finish
