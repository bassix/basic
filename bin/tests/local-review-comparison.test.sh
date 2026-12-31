#!/bin/bash
. "$(dirname "$0")/flow-fixture.sh"
cp "$T_ROOT/bin/lib/"{local-review-criteria.py,local-review-comparison.sh} "$BASIC_ROOT/bin/lib/"
script="$BASIC_ROOT/bin/review-independent.sh"
# Source assembly and inference have separate tests. Here the fixture supplies
# their result so we can exercise the real issue-only Gitea publication path.
cat >"$BASIC_ROOT/bin/lib/local-review-input.py" <<'PY'
# The fixture below does not need a prompt.
PY
cat >"$BASIC_ROOT/bin/lib/local-pr-review.py" <<'PY'
import json
import os
import sys
from pathlib import Path
w = Path(sys.argv[1])
model = "local-model-fixture"
calls = [{"role": role, "model": model, "response_id": "chat-" + role} for role in ("plan", "slice", "verify")]
execution = dict(provider="local-ai", head=json.loads((w / "source.json").read_text())["head"], issue=9, pr=5,
                 requested_model=model, actual_model=model, session="12345678-1234-1234-1234-123456789abc", review_calls=calls)
if os.environ.get("TEST_LINK_BECOMES_PR"):
    path = Path(os.environ["BASIC_ROOT"]) / "issue.json"
    issue = json.loads(path.read_text())
    path.write_text(json.dumps({**issue, "pull_request": {"url": "fixture/9"}}))
if os.environ.get("TEST_NEW_PO_ANSWER"):
    comments = Path(os.environ["BASIC_ROOT"]) / "comments.json"
    comments.write_text(json.dumps([{"id": 8, "body": "Additional acceptance criterion", "user": {"login": "bassix"}}]))
if os.environ.get("TEST_INCOMPLETE_LOCAL"):
    calls.pop()
(w / "execution.json").write_text(json.dumps(execution))
advisory = bool(os.environ.get("TEST_LOCAL_ADVISORY"))
finding = advisory or bool(os.environ.get("TEST_LOCAL_FINDING"))
(w / "answer.json").write_text(json.dumps(dict(verdict="ADVISORY" if advisory else ("REQUEST_CHANGES" if finding else "APPROVED"),
    summary="Example independent report", blocker_ids=["loss@docs/test.md"] if finding else [],
    finding_paths=["docs/test.md"] if finding else [])))
PY
prepare_local() {
	setup_flow
	allocation
	attestation="$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
	jq '.source_provenance={includes_delegations:true,local_ai_contributed:false}' "$attestation" >"$BASIC_ROOT/attested.json"
	mv "$BASIC_ROOT/attested.json" "$attestation"
	commit_model codex-bot
	mutate pr '.user.login="codex-bot" | .mergeable=true'
	mutate issue '.title="Routine documentation"'
	mutate files '.[0].filename="docs/test.md"'
}
prepare_local
run "$script" 5 local-review primary
assert_rc 2 'formal local voting is unsupported'
assert_eq 0 "$(wc -l <"$BASIC_ROOT/api.calls" | tr -d ' ')" 'invalid mode causes no API read or write'
for state in APPROVED REQUEST_CHANGES PENDING; do
	prepare_local
	mutate reviews ".+=[{id:7,user:{login:\"claude-bot\"},commit_id:\"$SHA\",state:\"$state\",body:\"Independent primary review\"}]"
	cp "$BASIC_ROOT/reviews.json" "$BASIC_ROOT/primary-before.json"
	mkdir -p "$BASIC_ROOT/.cache/codex-review.lock" "$BASIC_ROOT/.cache/ai-codex/review-9.lock"
	printf '%s\n' "$$" >"$BASIC_ROOT/.cache/ai-codex/review-9.lock/pid"
	TEST_LOCAL_FINDING=1 run "$script" 5 local-review comparison
	assert_rc 0 "comparison can report a blocker alongside $state and occupied primary locks"
	assert_contains "$BASIC_ROOT/last-body.json" 'Local comparison (advisory only)' 'issue clearly identifies the non-voting report'
	assert_contains "$BASIC_ROOT/last-body.json" 'REQUEST_CHANGES' 'issue report names the local finding even after a hosted approval'
	cmp -s "$BASIC_ROOT/primary-before.json" "$BASIC_ROOT/reviews.json" && pass 'standing review is unchanged' || fail 'standing review changed'
	assert_eq 1 "$(grep -c '^POST ' "$BASIC_ROOT/api.calls")" 'comparison makes exactly one write'
	assert_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/issues/9/comments' 'the write is a work-issue comment'
	assert_eq 0 "$(count_files "$BASIC_ROOT/.cache/review-dispatch/receipts" '*')" 'comparison creates no merge receipt'
	jq '[{id:18,user:{login:"claude-bot"},body:.body}]' "$BASIC_ROOT/last-body.json" >"$BASIC_ROOT/comments.json"
	TEST_INCOMPLETE_LOCAL=1 run "$script" 5 local-review comparison
	assert_rc 0 'a retry reuses the already posted comparison'
	assert_eq 1 "$(grep -c '^POST ' "$BASIC_ROOT/api.calls")" 'retry leaves the Gitea report unique'
done
prepare_local
allocation
run "$script" 5 local-review comparison
assert_rc 5 'hosted-only allocation cannot establish comparative independence'
prepare_local
TEST_INCOMPLETE_LOCAL=1 run "$script" 5 local-review comparison
assert_rc 1 'incomplete execution metadata cannot produce a comparison report'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'failure has no external side effect'
prepare_local
mutate issue '.pull_request={url:"fixture/9"}'
run "$script" 5 local-review comparison
assert_rc 1 'a PR number in the linked issue footer cannot redirect the assessment'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'invalid work issue produces zero writes'
prepare_local
TEST_LINK_BECOMES_PR=1 run "$script" 5 local-review comparison
assert_rc 1 'publication requires the linked object still to be a work issue'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'a mismatched target at recheck produces zero writes'
prepare_local
TEST_NEW_PO_ANSWER=1 run "$script" 5 local-review comparison
assert_rc 5 'a PO clarification arriving during inference requires a fresh comparison'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'stale acceptance criteria cannot be published'
prepare_local
FAKE_HEAD_RACE=1 run "$script" 5 local-review comparison
assert_rc 5 'a changed head cannot get a report for the old head'
prepare_local
mutate commits '.[0].commit.message="Contribution\nCo-Authored-By: Local AI <local@example.invalid>"'
run "$script" 5 local-review comparison
assert_rc 5 'source with a local co-author cannot enter the independent comparison'
finish
