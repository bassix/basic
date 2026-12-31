#!/bin/bash
# Tests for bin/ai-claude-review.sh (#463) with the curl stub: argument checks, author check, round counting, exact head.
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/ai-claude-review.sh"
SHA=1111111111111111111111111111111111111111
OTHER=2222222222222222222222222222222222222222
export BASIC_ROOT="$T_DIR" GITEA_URL=https://gitea.test GITEA_OWNER=bassix GITEA_REPO=basic
export GITEA_TOKEN=claude-token-test-0001 GITEA_TOKEN_CODEX=codex-token-test-0002
PR_JSON="{\"number\":5,\"state\":\"open\",\"user\":{\"login\":\"codex-bot\"},\"head\":{\"sha\":\"$SHA\"},\"base\":{\"ref\":\"develop\"},\"body\":\"Test\\n\\nCloses #9\\n\"}"
CODEX_COMMIT='[{"sha":"1234567890abcdef","commit":{"author":{"name":"codex-bot","email":"c@example.invalid"},"committer":{"name":"codex-bot","email":"c@example.invalid"},"message":"feat: x\n\nCo-Authored-By: Codex <noreply@openai.com>\n"},"author":{"login":"codex-bot"},"committer":{"login":"codex-bot"}}]'
CLAUDE_COMMIT='[{"sha":"fedcba0987654321","commit":{"author":{"name":"Lead","email":"l@example.invalid"},"committer":{"name":"Lead","email":"l@example.invalid"},"message":"feat: x\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\n"},"author":null,"committer":null}]'

setup() {
	stub_api_init
	stub_route GET '^/api/v1/user$' 200 '{"login":"claude-bot","is_admin":false}'
	stub_route GET '^/api/v1/repos/bassix/basic/pulls/5$' 200 "$PR_JSON"
	stub_route GET '^/api/v1/repos/bassix/basic/pulls/5/commits' 200 "${COMMITS:-$CODEX_COMMIT}"
	stub_route GET '^/api/v1/repos/bassix/basic/pulls/5/reviews' 200 "${REVIEWS:-[]}"
	stub_route GET '^/api/v1/repos/bassix/basic/issues/9/comments' 200 "${COMMENTS:-[]}"
	stub_route GET '^/api/v1/repos/bassix/basic/labels' 200 '[{"id":26,"name":"type:decision"}]'
	stub_route POST '^/api/v1/repos/bassix/basic/issues/9/comments$' 201 '{"id":1}'
	stub_route POST '^/api/v1/repos/bassix/basic/issues/9/labels$' 200 '[]'
	stub_route POST '^/api/v1/repos/bassix/basic/pulls/5/reviews$' 200 '{"id":7}'
}
posted_review() {
	local n
	n=$(grep -nE '^POST /api/v1/repos/bassix/basic/pulls/5/reviews$' "$STUB_API_DIR/requests.log" | head -n 1 | cut -d: -f1)
	[ -n "$n" ] && cat "$STUB_API_DIR/bodies/$n.json"
}
printf 'Looks right.\n\nBlocker IDs: none\n' >"$T_DIR/ok.md"
printf '| blocker | x |\n\nBlocker IDs: ak-1@a.sh\n' >"$T_DIR/bad.md"

echo "== argument checks"
setup
run "$SCRIPT"
assert_rc 1 "no role prints the usage"
run "$SCRIPT" review-pr 5 "$SHA" APPROVED
assert_rc 1 "missing body file prints the usage"
run "$SCRIPT" review-pr x "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 1 "a non-numeric PR is rejected"
run "$SCRIPT" review-pr 5 abc APPROVED "$T_DIR/ok.md"
assert_rc 1 "a short SHA is rejected"
run "$SCRIPT" review-pr 5 "$SHA" MAYBE "$T_DIR/ok.md"
assert_rc 1 "an unknown verdict is rejected"
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/bad.md"
assert_rc 1 "APPROVED with blocker IDs is rejected"
run "$SCRIPT" review-pr 5 "$SHA" REQUEST_CHANGES "$T_DIR/ok.md"
assert_rc 1 "REQUEST_CHANGES without a blocker ID is rejected"
printf 'No ID line.\n' >"$T_DIR/noid.md"
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/noid.md"
assert_rc 1 "a body without the Blocker IDs line is rejected"
assert_eq 0 "$(requests_matching '^POST ')" "none of these posted anything"

echo "== author check: Claude does not review Claude"
COMMITS=$CLAUDE_COMMIT setup
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 5 "a PR with Claude-authored commits is refused"
assert_contains "$T_ERR" "must not review its own work" "the refusal names the rule"
assert_eq 0 "$(requests_matching '^POST ')" "nothing was posted"
PR_SAVED=$PR_JSON
PR_JSON=$(printf '%s' "$PR_JSON" | jq -c '.user.login = "claude-bot"')
setup
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 5 "a PR opened by claude-bot is refused"
PR_JSON=$PR_SAVED

COMMITS='[{"sha":"1234567890abcdef","commit":{"author":{"name":{"x":1},"email":"a@b"},"committer":{"name":"c","email":"d@e"},"message":"m"}}]' setup
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 1 "malformed commit metadata fails closed"
assert_eq 0 "$(requests_matching '^POST ')" "nothing was posted"

echo "== two overlapping submissions for one issue: the second one is refused"
export AI_CODEX_WORK="$T_DIR/work"
mkdir -p "$AI_CODEX_WORK/review-9.lock"
sleep 30 &
HOLD=$!
printf '%s\n' "$HOLD" >"$AI_CODEX_WORK/review-9.lock/pid"
setup
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 1 "a running review of the same issue blocks the run"
assert_contains "$T_ERR" "already running" "and says so"
assert_eq 0 "$(requests_matching '^POST ')" "no counter and no review were posted"
assert_file "$AI_CODEX_WORK/review-9.lock/pid" "the foreign lock is untouched"
kill "$HOLD"
wait "$HOLD" 2>/dev/null
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 0 "a lock of a terminated run is taken over"
assert_eq 0 "$(count_files "$AI_CODEX_WORK" 'review-9.lock')" "and the lock is released after the run"

for bad in '[]' '[{}]' '[null]' '{"message":"x"}'; do
	COMMITS=$bad setup
	run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
	assert_rc 1 "unusable commit data fails closed: $bad"
	assert_eq 0 "$(requests_matching '^POST ')" "nothing was posted for $bad"
done

echo "== exact head"
setup
run "$SCRIPT" review-pr 5 "$OTHER" APPROVED "$T_DIR/ok.md"
assert_rc 1 "a review for another SHA than the PR head is refused"
assert_contains "$T_ERR" "review the new head" "and says what to do"
assert_eq 0 "$(requests_matching '^POST ')" "nothing was posted"

echo "== secret selection failure"
setup
# Fail the environment scan even for a privileged test runner.
printf '%s\n' 'env() { if [ "$#" = 0 ]; then return 1; fi; command env "$@"; }' >"$T_DIR/fail-scan.sh"
run env BASH_ENV="$T_DIR/fail-scan.sh" "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 1 "masking failure stops the verdict"
assert_contains "$T_ERR" "no review posted" "reports the missing review"
assert_eq 0 "$(requests_matching '^POST .*/reviews$')" "no verdict without text"
assert_eq 0 "$(count_files "$AI_CODEX_WORK" 'review-9.lock')" "failed review releases its lock"

echo "== posting and round counting"
setup
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
assert_rc 0 "an approve is posted"
assert_contains <(posted_review | jq -r .body) "Looks right." "the actual review text reaches the API"
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/bassix/basic/issues/9/comments$')" "one round counter"
assert_contains <(posted_review | jq -r .body) "Claude review · round 1 · APPROVED" "round 1, verdict in the text"
assert_contains <(posted_review | jq -r .body) "Head-SHA: \`$SHA\`" "the head SHA is in the text"
assert_eq "$SHA" "$(posted_review | jq -r .commit_id)" "the review is bound to the reviewed commit"
assert_eq APPROVED "$(posted_review | jq -r .event)" "event APPROVED"
assert_contains "$STUB_API_DIR/requests.log" "POST /api/v1/repos/bassix/basic/issues/9/comments" "counter posted in the work issue"
COMMENTS="[{\"id\":1,\"user\":{\"login\":\"claude-bot\"},\"body\":\"Review round 1 · PR #5 · $SHA\"},{\"id\":2,\"user\":{\"login\":\"codex-bot\"},\"body\":\"Review round 1 · PR #5 · $SHA\"}]"
REVIEWS="[{\"user\":{\"login\":\"claude-bot\"},\"state\":\"REQUEST_CHANGES\",\"commit_id\":\"$SHA\",\"submitted_at\":\"2026-11-04T10:00:00Z\",\"body\":\"Blocker IDs: ak-1@a.sh\"}]"
setup
run "$SCRIPT" review-pr 5 "$SHA" REQUEST_CHANGES "$T_DIR/bad.md"
assert_rc 3 "a request for changes exits with 3"
assert_contains <(posted_review | jq -r .body) "round 2 · REQUEST_CHANGES" "the second round counts only claude-bot's own completed round"

echo "== the same blocker in three rounds: H3"
COMMENTS="[{\"id\":1,\"user\":{\"login\":\"claude-bot\"},\"body\":\"Review round 1 · PR #5 · $SHA\"},{\"id\":2,\"user\":{\"login\":\"claude-bot\"},\"body\":\"Review round 2 · PR #5 · $SHA\"}]"
REVIEWS="[{\"user\":{\"login\":\"claude-bot\"},\"state\":\"REQUEST_CHANGES\",\"commit_id\":\"$SHA\",\"submitted_at\":\"2026-11-04T10:00:00Z\",\"body\":\"Blocker IDs: ak-1@a.sh\"},{\"user\":{\"login\":\"claude-bot\"},\"state\":\"REQUEST_CHANGES\",\"commit_id\":\"$SHA\",\"submitted_at\":\"2026-11-04T11:00:00Z\",\"body\":\"Blocker IDs: ak-1@a.sh\"}]"
setup
run "$SCRIPT" review-pr 5 "$SHA" REQUEST_CHANGES "$T_DIR/bad.md"
assert_rc 4 "a blocker in three consecutive rounds escalates"
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/bassix/basic/issues/9/labels$')" "label type:decision set"

REPO="$T_DIR/repo"
export BASIC_ROOT="$REPO" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q --bare "$T_DIR/origin.git" || exit 1
git init -q -b main "$REPO" || exit 1
git -C "$REPO" config user.name test
git -C "$REPO" config user.email test@example.invalid
git -C "$REPO" remote add origin "$T_DIR/origin.git"
git -C "$REPO" commit -q --allow-empty -m base || exit 1
git -C "$REPO" push -q origin HEAD:refs/heads/main || exit 1
. "$T_ROOT/bin/tests/release-cases.sh"
release_cases claude 5 codex-bot claude-bot
finish
