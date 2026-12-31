#!/bin/bash
# Author, reviewer and publisher boundaries without Git, Docker or a live API.
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/common.sh"
. "$T_ROOT/bin/lib/review-authors.sh"
. "$T_ROOT/bin/lib/flow.sh"
export BASIC_ROOT="$T_DIR" AI_REVIEW_STATE_DIR="$T_DIR/state"
export AI_LOG_DIR="$T_DIR/log" AI_LOG_STATE_DIR="$T_DIR/log-state"
WORK=$T_DIR
PR=5
SHA=1111111111111111111111111111111111111111
REPO=/fixture
pr='{"user":{"login":"agy-bot"},"base":{"ref":"develop"}}'
printf '%s' "$pr" >"$WORK/pr.json"
commit() {
	jq -n --arg name "$1" --arg message "$2" '[{sha:"12345678",commit:{
		author:{name:$name,email:"a@example.invalid"},committer:{name:"lead",email:"b@example.invalid"},message:$message}}]' >"$WORK/commits.json"
}
reviewer_list() { cat "$WORK/commits.json"; }
guard() ( refuse_authored 5 "$pr" "$1-bot" "$1" other; )
for author in codex claude; do
	commit "$author-bot" feature
	expected=codex
	[ "$author" != codex ] || expected=claude
	assert_eq "$expected" "$(primary_reviewer "$(source_model "$WORK/commits.json" '')")" "$author commits retain their original route"
done
commit agy-bot feature
assert_eq agy "$(source_model "$WORK/commits.json" human)" 'agy commit alone identifies an agy PR'
assert_eq agy "$(flow_source_model)" 'agy opener and author count as one model'
assert_eq codex "$(primary_reviewer "$(flow_source_model)")" 'dispatcher selects Codex for agy'
for model in codex claude; do
	run guard "$model"
	assert_rc 0 "$model may review agy work"
done
run guard agy
assert_rc 5 'agy cannot review its own work'
reviewer_api() { echo '{"login":"agy-bot","is_admin":false}'; }
verify_publisher() ( REVIEWER_LOGIN=claude-bot verify_review_identity; )
run verify_publisher
assert_rc 5 'a token belonging to agy cannot publish as Claude'
reviewer_api() { echo '{"login":"claude-bot","is_admin":false}'; }
run verify_publisher
assert_rc 0 'the verified Claude account can publish'
merge_as_agy() ( MERGE_LOGIN=agy-bot; refuse_agy_actor "$MERGE_LOGIN"; )
run merge_as_agy
assert_rc 5 'agy cannot merge even with a login override'
gitea_list() { jq -n --arg s "$SHA" '[{id:1,state:"APPROVED",commit_id:$s,user:{login:"agy-bot"}}]'; }
assert_eq '[]' "$(AI_REVIEW_HUMAN_APPROVERS=agy-bot flow_reviews)" 'listing agy as a human cannot authorize approval'

verdict() {
	jq -n --arg s "$SHA" '[{id:1,user:{login:"codex-bot"},commit_id:$s,state:"REQUEST_CHANGES"},
		{id:2,user:{login:"claude-bot"},commit_id:$s,state:"APPROVED"},
		{id:3,user:{login:"agy-bot"},commit_id:$s,state:"APPROVED"}]' |
		jq "$1" | merge_verdict codex-bot claude-bot "$SHA" | jq -r .user.login
}
assert_eq codex-bot "$(verdict '.')" 'an active Codex objection takes precedence over Claude approval'
assert_eq claude-bot "$(verdict '.[0].dismissed=true')" 'Claude approval stands after dismissal of the objection'
assert_eq '' "$(verdict '.[0].dismissed=true | .[1].stale=true')" 'agy approval cannot replace a stale review'
assert_eq codex-bot "$(verdict '.[0].state="APPROVED" | .[1].commit_id="old"')" 'only Codex approved the current head'
commit human $'feature\nCo-Authored-By: Nagy <dev@example.invalid>'
assert_eq unknown "$(source_model "$WORK/commits.json" '')" 'a surname ending in agy is not an agy trailer'
commit codex-bot feature
run guard claude
assert_rc 5 'agy opener and Codex commit block even the third vendor'
commit codex-bot $'feature\nCo-Authored-By: AGY <a@example.invalid>'
pr='{"user":{"login":"codex-bot"},"base":{"ref":"develop"}}'
printf '%s' "$pr" >"$WORK/pr.json"
assert_eq mixed "$(flow_source_model)" 'agy trailer counts even on a Codex commit'
run codex_session_source "$WORK/pr.json" "$WORK/commits.json"
assert_rc 1 'mixed work cannot use the Codex-only session policy'
AI_REVIEW_DISPATCH=1 AI_REVIEW_MCR=1 run guard codex
assert_rc 5 'the MCR exception cannot admit mixed work'
run primary_reviewer mixed
assert_rc 5 'mixed work has no dispatch route'

jq -n --arg s "$SHA" '{state:"open",user:{login:"human"},base:{ref:"develop"},head:{ref:"feature/9-test",sha:$s}}' >"$WORK/pr.json"
commit human feature
run agy_eligible "$WORK" "$SHA"
assert_rc 1 'agy cannot review work of unknown origin'
assert_contains "$T_ERR" 'Codex or Claude' 'the refusal names the alternative reviewers'

for model in gemini-3-pro claude-test; do
	jq -n --arg s "$SHA" --arg m "$model" '{pr:5,head:$s,source:"fixture",
		authors:[{provider:"agy-cli",model:$m,session:"fixture-session"}]}' >"$WORK/allocation.json"
	run "$T_ROOT/bin/review-independent.sh" register-author "$WORK/allocation.json"
	case "$model" in
	gemini-*) assert_rc 0 'MCR accepts a Gemini author allocation' ;;
	*) assert_rc 1 'agy allocations require Gemini' ;;
	esac
done
printf '%s' '[{"filename":"bin/starter-check.sh"}]' >"$WORK/files.json"
BASIC_ROOT="$T_ROOT" run agy_paths_clear "$WORK/files.json"
assert_rc 1 'the starter pipeline check needs a second reviewer'
printf '%s' '[{"filename":"bin/starter-check.sh.md"}]' >"$WORK/files.json"
BASIC_ROOT="$T_ROOT" run agy_paths_clear "$WORK/files.json"
assert_rc 0 'the check rule matches only the script'
finish
