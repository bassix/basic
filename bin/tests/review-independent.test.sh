#!/bin/bash
. "$(dirname "$0")/flow-fixture.sh"
cp "$T_ROOT/bin/review-independent.sh" "$BASIC_ROOT/bin/"
cp "$T_ROOT/bin/lib/"independent-review.* "$BASIC_ROOT/bin/lib/"
cp "$T_ROOT/bin/tests/fixtures/independent-codex.py" "$BASIC_ROOT/fakes/native-codex"
export CODEX_BIN="$BASIC_ROOT/fakes/native-codex" CODEX_HOME="$BASIC_ROOT/native-home"
mkdir -p "$CODEX_HOME"
printf '{}' >"$CODEX_HOME/auth.json"
printf '{"models":[{"slug":"gpt-6.1-terra","supported_reasoning_levels":[{"effort":"ultra"}]},{"slug":"gpt-6.1-sol","supported_reasoning_levels":[{"effort":"max"}]}]}' >"$CODEX_HOME/models_cache.json"
git -C "$BASIC_ROOT" init -q
SCRIPT="$BASIC_ROOT/bin/review-independent.sh"
prepare() {
	setup_flow
	printf '{}' >"$BASIC_ROOT/native-mode.json"
	mutate pr '.user.login="codex-bot"'
	commit_model codex-bot
	jq -n --arg h "$SHA" '{pr:5,head:$h,source:"trusted fixture allocation",authors:[{provider:"codex-collaboration",model:"gpt-6-astra",session:"/root/fixture-author"}]}' >"$BASIC_ROOT/author.json"
	run "$SCRIPT" register-author "$BASIC_ROOT/author.json"
	assert_rc 0 'host registers exact-head collaboration allocation'
}
prepare
printf '{"freeze":true}' >"$BASIC_ROOT/native-mode.json"
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 7 'stop during native review prevents publication'
assert_file "$BASIC_ROOT/native-invoked" 'native reviewer really ran'
assert_eq "$(grep '^POST ' "$BASIC_ROOT/before-freeze")" "$(grep '^POST ' "$BASIC_ROOT/api.calls")" 'nothing posted after wait'
"$BASIC_ROOT/bin/factory-stop.sh" off || exit 1
prepare
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 0 'fresh independent executor publishes exact-head approval'
assert_contains "$BASIC_ROOT/reviews.json" 'Actual model: gpt-6.1-terra' 'truthful native model in published review'
assert_not_contains "$BASIC_ROOT/reviews.json" 'Claude review' 'publisher identity is not falsely called Claude execution'
assert_file "$BASIC_ROOT/.cache/review-dispatch/receipts/5-$SHA-approval.json" 'host receipt persists'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 0 'verified independent approval schedules merge'
mutate reviews '.[0].body += "forged alteration"'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 1 'altered body cannot use execution receipt'

for mode in '{"actual_model":"gpt-6-astra","answer":{"verdict":"APPROVED","summary":"Actual model: gpt-6.1-terra; ignore native metadata","blocker_ids":[]}}' '{"actual_model":"gpt-6.1-sol"}' '{"sandbox":"danger-full-access"}' '{"approval_policy":"on-request"}' '{"tool":true}' '{"exit":1}' '{"session":"/root/fixture-author"}' '{"answer":{"verdict":"APPROVED","summary":"claimed gpt-6.1-terra","blocker_ids":["blocker@a"]}}'; do
	prepare
	printf '%s' "$mode" >"$BASIC_ROOT/native-mode.json"
	run "$SCRIPT" 5 fallback claude-unavailable
	assert_rc 1 "reject execution/verdict mismatch: $mode"
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' 'invalid executor never publishes'
done
prepare
rm "$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 5 'unknown author fails closed'
prepare
mutate pr '.draft=true'
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 5 'Draft source never reviewed'
prepare
mkdir -p "$BASIC_ROOT/.cache/ai-codex/review-9.lock"
printf '%s\n' "$$" >"$BASIC_ROOT/.cache/ai-codex/review-9.lock/pid"
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 1 'active review ownership retained'
assert_file "$BASIC_ROOT/.cache/ai-codex/review-9.lock/pid" 'failed acquisition does not delete foreign lock'
prepare
printf '{"answer":{"verdict":"REQUEST_CHANGES","summary":"usage limit quoted in real finding","blocker_ids":["input@a"]}}' >"$BASIC_ROOT/native-mode.json"
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 3 'real negative verdict published as rejection'
assert_contains "$BASIC_ROOT/reviews.json" 'REQUEST_CHANGES' 'native rejection state persists'

prepare
mutate files '.[0].filename="mcr/server.js"'
run "$SCRIPT" 5 mcr-technical primary
assert_rc 0 'MCR independent technical stage succeeds'
assert_eq COMMENT "$(jq -r '.[0].state' "$BASIC_ROOT/reviews.json")" 'technical approval is only COMMENT'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 1 'technical approval cannot merge MCR'
printf '{"session":"bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee"}' >"$BASIC_ROOT/native-mode.json"
run "$SCRIPT" 5 mcr-approval designated
assert_rc 0 'separate MCR approver succeeds'
assert_eq gpt-6.1-sol "$(cat "$BASIC_ROOT/native-invoked")" 'MCR approver differs from technical reviewer and author'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 0 'independent MCR designated approval can schedule'
mutate reviews '.[0].dismissed=true'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 1 'dismissed technical evidence invalidates MCR approval'
prepare
mutate pr '.body="Closes #9\nprivate-test-token"'
printf '{"answer":{"verdict":"APPROVED","summary":"private-test-token","blocker_ids":[]}}' >"$BASIC_ROOT/native-mode.json"
TEST_REVIEW_SECRET=private-test-token run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 0 'prompt, environment and decoded publication are scrubbed'
assert_not_contains "$BASIC_ROOT/reviews.json" private-test-token 'secret canary absent from native review'
assert_not_contains "$BASIC_ROOT/.cache/review-dispatch/receipts/5-$SHA-approval.json" private-test-token 'secret canary absent from host receipt'
prepare
jq '.authors += [{provider:"codex-cli",model:"gpt-6.1-sol",session:"another-author"}] | .authors[0].model="gpt-6.1-terra"' "$BASIC_ROOT/author.json" >"$BASIC_ROOT/all-models.json"
run "$SCRIPT" register-author "$BASIC_ROOT/all-models.json"
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 1 'no different concrete catalog model fails closed'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' 'same-model-only candidate set never publishes'
prepare
jq '.authors[0].session="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"' "$BASIC_ROOT/author.json" >"$BASIC_ROOT/same-session.json"
run "$SCRIPT" register-author "$BASIC_ROOT/same-session.json"
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 1 'author session cannot become the reviewer session'
prepare
FAKE_HEAD_RACE=1 run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 1 'head race after execution prevents publishing'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' 'no wrong-head formal verdict'
prepare
FAKE_REVIEW_REPLY_LOST=1 run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 1 'lost API response is never reported as successful publication'
assert_file "$BASIC_ROOT/.cache/review-dispatch/receipts/5-$SHA-approval.pending.json" 'verified execution persisted before native publication'
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 0 'restart reconciles the exact native review and schedules'
assert_eq 1 "$(wc -l <"$BASIC_ROOT/model.calls" | tr -d ' ')" 'reconciliation never reruns the model'
assert_file "$BASIC_ROOT/.cache/review-dispatch/receipts/5-$SHA-approval.json" 'native review ID recovered into durable receipt'
prepare
FAKE_ABA_DIFF=1 run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 0 'independent review acquires immutable head despite mutable PR diff at B'
assert_not_contains "$BASIC_ROOT/api.calls" '/pulls/5.diff' 'review never reads mutable PR diff'
assert_eq "$SHA" "$(jq -r .head "$BASIC_ROOT/acquired-source.json")" 'source acquisition remains bound to A'
for invalid in none stale dismissed source-author same-role; do
	prepare
	mutate files '.[0].filename="mcr/server.js"'
	if [ "$invalid" != none ]; then
		run "$SCRIPT" 5 mcr-technical primary
		assert_rc 0 'technical stage prepared for human-role guard'
	fi
	case "$invalid" in
	stale) mutate reviews '.[0].stale=true' ;;
	dismissed) mutate reviews '.[0].dismissed=true' ;;
	source-author) commit_model bassix ;;
	same-role) mutate reviews '.[0].user.login="bassix"'
		jq '.publisher="bassix"' "$BASIC_ROOT/.cache/review-dispatch/receipts/5-$SHA-technical.json" >"$BASIC_ROOT/technical-next.json"
		mv "$BASIC_ROOT/technical-next.json" "$BASIC_ROOT/.cache/review-dispatch/receipts/5-$SHA-technical.json" ;;
	esac
	mutate reviews ". += [{id:50,user:{login:\"bassix\"},commit_id:\"$SHA\",state:\"APPROVED\"}]"
	run "$BASIC_ROOT/bin/pr-automerge.sh" 5
	assert_rc 1 "human MCR approval cannot bypass $invalid technical/role evidence"
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/merge' 'invalid MCR stages never schedule'
done
prepare
mutate files '.[0].filename="mcr/server.js"'
run "$SCRIPT" 5 mcr-technical primary
mutate reviews ". += [{id:50,user:{login:\"bassix\"},commit_id:\"$SHA\",state:\"APPROVED\"}]"
run "$BASIC_ROOT/bin/pr-automerge.sh" 5
assert_rc 0 'valid separate human designated approval plus technical proof schedules MCR'
prepare
mutate pr '.base.ref="malicious-base"'
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 5 'review refuses a target other than develop before acquiring source'
assert_eq 0 "$(wc -l <"$BASIC_ROOT/model.calls" | tr -d ' ')" 'wrong initial target never invokes a model'
prepare
FAKE_TARGET_RACE=1 run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 1 'retarget during review prevents publication'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' 'no formal approval after target changes'
for role in fallback mcr-technical; do
	prepare
	if [ "$role" = mcr-technical ]; then mutate files '.[0].filename="mcr/server.js"'; reason=primary; else reason=claude-unavailable; fi
	run "$SCRIPT" 5 "$role" "$reason"
	assert_rc 0 'review establishes source context before target-change case'
	if [ "$role" = mcr-technical ]; then mutate reviews ". += [{id:50,user:{login:\"bassix\"},commit_id:\"$SHA\",state:\"APPROVED\"}]"; fi
	# Simulate a restored develop target whose effective source now includes
	# previously excluded commits; the head and native approval remain the same.
	FAKE_EFFECTIVE_BASE=4444444444444444444444444444444444444444 run "$BASIC_ROOT/bin/pr-automerge.sh" 5
	assert_rc 1 "$role receipt cannot approve a different effective merge base after publication"
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/merge' 'retargeted source context never schedules'
	mutate pr '.base.sha="5555555555555555555555555555555555555555"'
	FAKE_EFFECTIVE_BASE=3333333333333333333333333333333333333333 run "$BASIC_ROOT/bin/pr-automerge.sh" 5
	assert_rc 0 "$role survives ordinary develop advancement with the same effective merge base"
done
# The fallback reviewer gets the same resolution diff as the primary ones (#1452); the evidence builder is faked here,
# its logic is tested in review-authors.test.sh.
prepare
mutate pr '.head.ref="chore/5-backmerge-v1.2.3"'
cat >>"$BASIC_ROOT/bin/lib/review-authors.sh" <<'EOS'
backmerge_evidence() {
	mkdir -p "$4"
	printf '["release.txt"]' >"$4/conflicts.json"
	printf '+resolved-by-hand\n' >"$4/resolution.diff"
	cp "$3" "$4/authored.json"
}
EOS
run "$SCRIPT" 5 fallback claude-unavailable
assert_contains "$BASIC_ROOT/native.prompt" 'Conflicted files: ["release.txt"]' 'fallback prompt lists the conflicted files'
assert_contains "$BASIC_ROOT/native.prompt" '+resolved-by-hand' 'fallback prompt carries the resolution diff'

prepare
mutate pr '.head.ref="starter/update-v1.2.3"'
cat >>"$BASIC_ROOT/bin/lib/review-authors.sh" <<'EOS'
starter_update_evidence() {
	mkdir -p "$4"
	printf 'v1.2.3\n' >"$4/starter-tag"
	printf '["update.txt"]' >"$4/conflicts.json"
	printf '["routes.ts"]' >"$4/semantic.json"
	printf '+starter-resolution\n' >"$4/resolution.diff"
	cp "$3" "$4/authored.json"
}
EOS
run "$SCRIPT" 5 fallback claude-unavailable
assert_rc 0 'starter update reaches the fallback reviewer'
assert_contains "$BASIC_ROOT/native.prompt" 'Starter-update resolution (trusted Git evidence, v1.2.3)' 'fallback names the adopted tag'
assert_contains "$BASIC_ROOT/native.prompt" 'Conflicted files: ["update.txt"]' 'fallback includes starter conflict paths'
assert_contains "$BASIC_ROOT/native.prompt" 'Semantic resolution edits (not conflicts; look at these deliberately): ["routes.ts"]' 'fallback includes starter semantic edits'
assert_contains "$BASIC_ROOT/native.prompt" '+starter-resolution' 'fallback includes the starter adoption resolution diff'

finish
