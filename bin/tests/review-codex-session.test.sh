#!/bin/bash
# Explicit #1639 route, using the existing native executor and trusted publisher.
. "$(dirname "$0")/flow-fixture.sh"
SCRIPT="$BASIC_ROOT/bin/review-independent.sh"

prepare() {
	setup_flow
	mutate pr '.user.login="codex-bot"'
	commit_model codex-bot
	allocation
}

policy_review() { run "$SCRIPT" 5 fallback codex-session policy-1639; }
no_publication() {
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' "$1"
}

prepare
policy_review
assert_rc 0 'policy route publishes a native exact-head approval'
assert_eq "$SHA" "$(jq -r '.[0].commit_id' "$BASIC_ROOT/reviews.json")" 'policy approval names the exact head'
assert_eq claude-bot "$(jq -r '.[0].user.login' "$BASIC_ROOT/reviews.json")" 'existing separate publisher account is reused'
for line in 'Actual model: gpt-6.1-terra' 'Native session: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' 'Author model: gpt-6-astra' 'Policy route: separate Codex session (#1639)' "Head-SHA: \`$SHA\`"; do
	assert_contains "$BASIC_ROOT/reviews.json" "$line" 'policy review includes truthful execution and author evidence'
done
assert_not_contains "$BASIC_ROOT/reviews.json" 'Provider result:' 'policy is not reported as provider unavailability'
receipt="$BASIC_ROOT/.cache/review-dispatch/receipts/5-$SHA-approval.json"
assert_eq policy-1639 "$(jq -r .policy_detail "$receipt")" 'receipt records the policy detail'
assert_eq false "$(jq 'has("provider_result")' "$receipt")" 'policy receipt does not claim a provider failure'
FAKE_CI=failure run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 1 'policy approval still requires green CI'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/merge' 'red CI never schedules policy approval'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 0 'green exact-head policy approval schedules auto-merge'
assert_eq "$SHA" "$(jq -r .head_commit_id "$BASIC_ROOT/merge.json")" 'scheduled policy merge is bound to the reviewed head'
commit_model claude-bot
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 1 'policy approval cannot authorize a head with Claude commits'
commit_model codex-bot
mutate pr '.base.ref="main"'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 1 'policy approval cannot authorize target main'

prepare
rm "$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
policy_review
assert_rc 0 'unregistered authors can receive a new native policy review'
assert_contains "$BASIC_ROOT/reviews.json" 'Author sessions: not registered' 'missing author registrations are disclosed'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 0 'unregistered author policy receipt can schedule'

prepare
author="$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
jq '.authors[0].model="gpt-6.1-terra"' "$author" >"$BASIC_ROOT/author-next.json"
mv "$BASIC_ROOT/author-next.json" "$author"
policy_review
assert_rc 0 'different configured model is preferred to the author model'
assert_eq gpt-6.1-sol "$(cat "$BASIC_ROOT/native-invoked")" 'reviewer selects another concrete native model when available'

prepare
author="$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
jq '.authors[0].model="gpt-6.1-terra" | .authors += [{provider:"codex-cli",model:"gpt-6.1-sol",session:"second-author"}]' "$author" >"$BASIC_ROOT/author-next.json"
mv "$BASIC_ROOT/author-next.json" "$author"
policy_review
assert_rc 0 'same concrete model is allowed in a fresh policy session'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 0 'same-model independent policy receipt satisfies auto-merge'

prepare
catalog="$CODEX_HOME/models_cache.json"
cp "$catalog" "$BASIC_ROOT/catalog.saved.json"
jq '.models = [.models[0], {slug:"gpt-6-mini",supported_reasoning_levels:[{effort:"high"}]}]' "$catalog" >"$BASIC_ROOT/catalog-next.json"
mv "$BASIC_ROOT/catalog-next.json" "$catalog"
author="$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
jq '.authors[0].model="gpt-6.1-terra"' "$author" >"$BASIC_ROOT/author-next.json"
mv "$BASIC_ROOT/author-next.json" "$author"
policy_review
assert_rc 0 'smaller catalog model does not prevent same-class fresh-session fallback'
assert_eq gpt-6.1-terra "$(cat "$BASIC_ROOT/native-invoked")" 'author model is preferred over a smaller catalog alternative'

prepare
jq '.models += [{slug:"gpt-9-unclassified",supported_reasoning_levels:[{effort:"high"}]}]' "$catalog" >"$BASIC_ROOT/catalog-next.json"
mv "$BASIC_ROOT/catalog-next.json" "$catalog"
author="$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
jq '.authors[0].model="gpt-9-unclassified"' "$author" >"$BASIC_ROOT/author-next.json"
mv "$BASIC_ROOT/author-next.json" "$author"
policy_review
assert_rc 0 'unclassified author model can review in a fresh session'
assert_eq gpt-9-unclassified "$(cat "$BASIC_ROOT/native-invoked")" 'configured alternatives never downgrade an unclassified author model'
mv "$BASIC_ROOT/catalog.saved.json" "$catalog"

prepare
author="$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
jq '.authors[0].model="gpt-6.1-sol" | .authors += [{provider:"codex-cli",model:"gpt-6.2-astra",session:"second-author"}]' "$author" >"$BASIC_ROOT/author-next.json"
mv "$BASIC_ROOT/author-next.json" "$author"
policy_review
assert_rc 1 'mixed source generations cannot be reviewed by only the lower class'
no_publication 'unavailable higher-class reviewer cannot publish'
assert_eq 0 "$(wc -l <"$BASIC_ROOT/model.calls" | tr -d ' ')" 'no weaker native session is started'

cp "$catalog" "$BASIC_ROOT/catalog.saved.json"
jq '.models += [{slug:"gpt-6.2-astra",supported_reasoning_levels:[{effort:"high"}]}]' "$catalog" >"$BASIC_ROOT/catalog-next.json"
mv "$BASIC_ROOT/catalog-next.json" "$catalog"
policy_review
assert_rc 0 'a fresh higher-class author model can review the mixed allocation'
assert_eq gpt-6.2-astra "$(cat "$BASIC_ROOT/native-invoked")" 'reviewer matches the strongest registered source'
mv "$BASIC_ROOT/catalog.saved.json" "$catalog"

prepare
author="$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
jq '.authors += [{provider:"codex-cli",model:"gpt-6-astra",session:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"}]' "$author" >"$BASIC_ROOT/author-next.json"
mv "$BASIC_ROOT/author-next.json" "$author"
policy_review
assert_rc 5 'reviewer matching any registered author session is a policy refusal'
no_publication 'author session collision never publishes'

for invalid in claude unknown mixed unknown-commit human-opener claude-opener main; do
	prepare
	case "$invalid" in
	claude) commit_model claude-bot ;;
	unknown) commit_model human ;;
	mixed) mutate commits '.[0].commit.message += "\nCo-Authored-By: Claude <noreply@example.invalid>"' ;;
	unknown-commit) mutate commits '. += [.[0] | .commit.committer.name="human"]' ;;
	human-opener) mutate pr '.user.login="human"' ;;
	claude-opener) mutate pr '.user.login="claude-bot"' ;;
	main) mutate pr '.base.ref="main" | .head.ref="release/v3.6.0"' ;;
	esac
	policy_review
	assert_rc 5 "policy guard refuses $invalid source"
	assert_eq 0 "$(wc -l <"$BASIC_ROOT/model.calls" | tr -d ' ')" 'ineligible policy source never invokes a reviewer'
	no_publication 'ineligible policy source never publishes'
done

prepare
printf '{"answer":{"verdict":"APPROVED","summary":"malformed","blocker_ids":["input@a"]}}' >"$BASIC_ROOT/native-mode.json"
policy_review
assert_rc 1 'malformed policy verdict is an error'
no_publication 'malformed policy verdict posts nothing'

prepare
printf '{"answer":{"verdict":"REQUEST_CHANGES","summary":"Blocker at page.ts","blocker_ids":["input@page.ts"]}}' >"$BASIC_ROOT/native-mode.json"
policy_review
assert_rc 3 'policy route publishes a real rejection with the existing exit code'
assert_eq REQUEST_CHANGES "$(jq -r '.[0].state' "$BASIC_ROOT/reviews.json")" 'policy rejection is a formal exact-head review'
assert_eq "$SHA" "$(jq -r '.[0].commit_id' "$BASIC_ROOT/reviews.json")" 'policy rejection is bound to the reviewed head'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 1 'policy rejection never authorizes auto-merge'

prepare
run "$SCRIPT" 5 fallback codex-session provider-unavailable
assert_rc 5 'policy route requires the explicit policy detail'
no_publication 'policy dispatch cannot claim provider unavailability'

finish
