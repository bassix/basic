#!/bin/bash
# Tests for bin/pr-merge.sh against a stubbed Gitea API (R-10-16, R-10-18, R-14-21, AK-10-07).
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/pr-merge.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
REPO="$T_DIR/repo"
git init -q --bare "$T_DIR/origin.git"
git init -q -b main "$REPO"
git -C "$REPO" config user.name test
git -C "$REPO" config user.email test@example.invalid
mkdir -p "$REPO/plan/10-foundation" "$REPO/ai-log"
cat >"$REPO/plan/10-foundation/10-tooling.md" <<'EOF'
# 10 · Tooling

- **AK-10-01** First criterion.
- **AK-10-02** Second criterion.
- **AK-10-03 (Release)** Only verified at release.
EOF
mkdir -p "$REPO/bin"
# stub of bin/sync.sh: records the arguments, exit code from $T_DIR/sync.rc (bin/tests/sync.test.sh tests the real script)
cat >"$REPO/bin/sync.sh" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >>"$T_DIR/sync.args"
exit "$(cat "$T_DIR/sync.rc" 2>/dev/null || echo 0)"
STUB
chmod +x "$REPO/bin/sync.sh"
# stub of bin/git-tidy.sh: counts the calls, exit code from $T_DIR/tidy.rc (bin/tests/git-tidy.test.sh tests the real script)
cat >"$REPO/bin/git-tidy.sh" <<'STUB'
#!/bin/bash
printf 'tidy %s\n' "$*" >>"$T_DIR/tidy.calls"
exit "$(cat "$T_DIR/tidy.rc" 2>/dev/null || echo 0)"
STUB
chmod +x "$REPO/bin/git-tidy.sh"
export T_DIR
printf '# Prompt\n' >"$REPO/ai-log/20261024-185645-adam-claude-code.md"
printf '# Review\n' >"$REPO/ai-log/20261024-200000-codex-claude-code.md"
git -C "$REPO" add -A
git -C "$REPO" commit -q -m init
PLAN_SHA=$(git -C "$REPO" rev-parse HEAD)
git -C "$REPO" remote add origin "$T_DIR/origin.git"
git -C "$REPO" push -q origin main
git -C "$REPO" push -q origin main:refs/heads/develop
printf 'x\n' >"$REPO/feature.txt"
git -C "$REPO" add feature.txt
git -C "$REPO" commit -q -m feature
HEAD_SHA=$(git -C "$REPO" rev-parse HEAD)
git -C "$REPO" push -q origin HEAD:refs/heads/squash-result HEAD:refs/pull/7/head
MERGE_SHA=$HEAD_SHA
# A PR into main is merged with a merge commit (two parents); the fixture holds one in the local repository.
git -C "$REPO" checkout -q -b merge-result "$PLAN_SHA"
git -C "$REPO" merge --no-ff -q -m 'Merge feature into main' "$HEAD_SHA"
MERGE_SHA_MAIN=$(git -C "$REPO" rev-parse HEAD)
git -C "$REPO" push -q origin HEAD:refs/heads/merge-result
git -C "$REPO" checkout -q main
THREAD=01a16f15-8116-7671-96d7-19085ba934d7
# review_log <sha> <timestamp> <thread> <verdict> writes the review response file (trail per #3, item 2a)
review_log() {
	printf '# Review\n\n```yaml\nsession: %s\nturn: 1\nissue: 2\nevent: review\nanswers: null\nrole: review-pr\nthread: %s\npr: 7\nhead_sha: %s\nverdict: %s\nreviewed_at: %s\n```\n\nok\n' \
		"$3" "$3" "$1" "$4" "$2" >"$REPO/ai-log/20261024-200000-codex-claude-code.md"
}
LATER=$(jq -rn 'now + 120 | floor | todate')
EARLIER=$(jq -rn 'now - 86400 | floor | todate')
review_log "$HEAD_SHA" "$LATER" "$THREAD" APPROVED
OTHER=1111111111111111111111111111111111111111

export BASIC_ROOT="$REPO" GITEA_URL=https://gitea.test GITEA_OWNER=bassix GITEA_REPO=basic
export GITEA_TOKEN=merge-token-test-0003
R=/api/v1/repos/bassix/basic

GOOD_BODY='Short description.

## Evidence

| AK | Evidence | Result |
|---|---|---|
| AK-10-01 | `bin/tests/run.sh` | green |
| AK-10-02 | `make check` | green |

## Security

### Threats

An agent writes a token into the log.

### Countermeasures

Masking before writing.

### Mapping

| Security-R | Test | Evidence |
|---|---|---|
| R-10-04 | `bin/tests/ai-log.test.sh` | Canary not in the entry |
| R-95-62 | n/a because no form | n/a because no input from the web |

Refs #2
AI-Log: ai-log/20261024-185645-adam-claude-code.md
Co-Authored-By: Test <test@example.invalid>'

ISSUE_BODY="Plan state \`$PLAN_SHA\`, document \`plan/10-foundation/10-tooling.md\`.

| Identifier | Verification method |
|---|---|
| AK-10-01 | Test |"

# merge_sha_for <base> <head ref>: the fixture commit the stub reports as merge_commit_sha (merge commit for main and for
# release/hotfix back-merges, the squash fixture otherwise). A function, because bash 3.2 cannot parse a case inside $(...).
merge_sha_for() {
	case "$1/$2" in
	main/* | */main | */release/* | */hotfix/* | */starter/update-*) echo "$MERGE_SHA_MAIN" ;;
	*) echo "$MERGE_SHA" ;;
	esac
}
# Only a release or a hotfix branch goes into main (#2611).
head_ref() {
	if [ -n "${PR_HEAD_REF:-}" ]; then echo "$PR_HEAD_REF"; elif [ "${PR_BASE:-main}" = main ]; then echo hotfix/2-tooling; else echo feature/2-tooling; fi
}
pr_json() {
	jq -n --arg sha "$1" --arg body "$2" --arg title "${3:-chore(plan): Tooling}" --argjson merged "${4:-false}" \
		--arg merge "$(merge_sha_for "${PR_BASE:-main}" "$(head_ref)")" --arg base "${PR_BASE:-main}" --arg opener "${PR_OPENER:-adam}" --arg headref "$(head_ref)" '{number: 7, state: "open", merged: $merged, mergeable: true, title: $title,
		user: {login: $opener}, base: {ref: $base}, head: {sha: $sha, ref: $headref}, body: $body, merge_commit_sha: (if $merged then $merge else null end)}' |
		jq --arg b "$PLAN_SHA" --arg f "${fork:-bassix/basic}" '.base.sha=$b | .base.repo.full_name="bassix/basic" | .head.repo.full_name=$f' |
		jq --argjson extra "${PR_EXTRA:-null}" '. + $extra'
}
review() {
	jq -n --arg u "$1" --arg s "$2" --arg c "$3" --argjson id "$4" --arg b "${5:-Round 1/3
PR: #7
Codex thread: \`$THREAD\`
AI-Log: ai-log/20261024-200000-codex-claude-code.md}" \
		'{id: $id, user: {login: $u}, state: $s, commit_id: $c, dismissed: false, stale: false, body: $b}'
}

# commits <author-login>: the commit list of PR 7 as the reviewer detection reads it (#473)
commits() {
	jq -n --arg l "$1" --arg m "${2:-feature}" '[{sha: "abcdef0123456789", author: {login: $l}, committer: {login: $l},
		commit: {author: {name: $l, email: ($l + "@example.invalid")}, committer: {name: $l, email: ($l + "@example.invalid")}, message: $m}}]'
}
DEFAULT_PERMS='{"permissions":{"admin":false,"push":true}}'
DEFAULT_USER='{"login":"claude-bot","is_admin":false}'

# setup [body] [reviews] [statuses] [protection] [title]
setup() {
	local body=${1:-$GOOD_BODY} reviews=${2:-} statuses=${3:-} title=${5:-chore(plan): Tooling}
	local protection=${4:-'{"enable_status_check":false,"status_check_contexts":[],"required_approvals":0}'}
	[ -n "$statuses" ] || statuses=$(no_statuses "$HEAD_SHA")
	[ -n "$reviews" ] || reviews="[$(review codex-bot APPROVED "$HEAD_SHA" 5)]"
	stub_api_init
	stub_route_seq GET "^$R/pulls/7\$" 200 "$(pr_json "$HEAD_SHA" "$body" "$title")" \
		"$(pr_json "$HEAD_SHA" "$body" "$title")" "$(PR_OPENER=${FINAL_OPENER:-${PR_OPENER:-adam}} pr_json "$HEAD_SHA" "$body" "$title")" \
		"$(pr_json "$HEAD_SHA" "$body" "$title" true)"
	stub_route GET "^$R/branches/main\$" "${BRANCH_STATUS:-200}" "$(printf '%s' "$protection" |
		jq -c '{protected:true,user_can_merge:true} + .')"
	stub_status "^$R/commits/$HEAD_SHA/status" "$statuses" ${STATUS_PAGES[@]+"${STATUS_PAGES[@]}"}
	stub_route GET "^$R/pulls/7/reviews" 200 "$reviews"
	stub_route GET "^$R/pulls/7/commits" 200 "${COMMITS_JSON:-$(commits adam)}"
	stub_route GET "^$R/issues/2\$" 200 "$(jq -n --arg b "$ISSUE_BODY" '{number: 2, body: $b}')"
	stub_route GET "^$R/contents/" 404 '{"message":"not found"}'
	stub_route POST "^$R/pulls/7/merge\$" 200 '{}'
	stub_route GET "^$R\$" 200 "${REPO_PERMS:-$DEFAULT_PERMS}"
	stub_route GET '^/api/v1/user$' "${USER_STATUS:-200}" "${USER_JSON:-$DEFAULT_USER}"
}

expect_abort() {
	local message=$1 description=$2
	shift 2
	run "$SCRIPT" "$@"
	if [ "$T_RC" -ne 0 ] && grep -qF -- "$message" "$T_ERR"; then
		pass "$description"
	else
		fail "$description" "Exit $T_RC, stderr: $(head -c 300 "$T_ERR")"
	fi
	assert_eq 0 "$(requests_matching "^POST $R/pulls/7/merge\$")" "$description: no merge"
}

# --- Success --------------------------------------------------------------------------------------------------------
setup
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 "dry run with complete state ends with 0"
assert_eq 0 "$(requests_matching "^POST $R/pulls/7/merge\$")" "dry run does not merge"
assert_contains "$T_OUT" "AK from plan/10-foundation/10-tooling.md" "AK of the step document at the plan state included"
assert_contains "$T_OUT" "## Evidence covers 2 AK" "release AK not required"
if [ -e "$T_DIR/tidy.calls" ]; then fail "dry run does not tidy"; else pass "dry run does not tidy"; fi

setup
run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 "merge with complete state ends with 0"
assert_eq 1 "$(requests_matching "^POST $R/pulls/7/merge\$")" "exactly one merge call"
n=$(grep -n "^POST $R/pulls/7/merge\$" "$STUB_API_DIR/requests.log" | cut -d: -f1)
M="$STUB_API_DIR/bodies/$n.json"
assert_eq merge "$(jq -r .Do "$M")" "merge style merge commit for main (R-14-07)"
assert_eq "$HEAD_SHA" "$(jq -r .head_commit_id "$M")" "merge bound to the head SHA server-side"
assert_eq "Merge branch 'hotfix/2-tooling'" "$(jq -r .merge_title_field "$M")" "the title of a merge into main comes from the head branch"
jq -r .merge_message_field "$M" >"$T_DIR/message.txt"
assert_contains "$T_DIR/message.txt" "Requirements: R-10-04, R-95-62" "body names the requirement identifiers"
assert_contains "$T_DIR/message.txt" "Refs #2" "footer Refs"
assert_contains "$T_DIR/message.txt" "AI-Log: ai-log/20261024-185645-adam-claude-code.md" "footer AI-Log"
assert_contains "$T_DIR/message.txt" "Co-Authored-By: Test <test@example.invalid>" "footer Co-Authored-By"
assert_contains "$T_OUT" "merged (merge): $MERGE_SHA_MAIN" "merge commit reported"
assert_not_contains "$STUB_API_DIR/argv.log" "merge-token-test-0003" "token not in curl arguments"
assert_eq main "$(cat "$T_DIR/sync.args")" "main is synchronized, bin/release.sh needs it"
if [ -e "$T_DIR/tidy.calls" ]; then fail "a merge into main does not tidy while the release waits for its tag (#3068)"; else pass "a merge into main does not tidy while the release waits for its tag (#3068)"; fi
assert_contains "$T_ERR" "Run make tidy when the tag is set" "and says who tidies, because nothing else does"

# post-merge sync (AK-99-02): base branch develop is fetched, bin/sync.sh runs with the base, a failure is not silent
rm -f "$T_DIR/sync.args" "$T_DIR/sync.rc"
PR_BASE=develop setup
PR_BASE=develop run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 "merge into develop ends with 0"
assert_eq develop "$(cat "$T_DIR/sync.args")" "bin/sync.sh called once with the base branch develop"
if git -C "$REPO" rev-parse -q --verify refs/remotes/origin/develop >/dev/null; then
	pass "squash check fetched origin/develop"
else
	fail "squash check fetched origin/develop"
fi
assert_contains "$T_OUT" "merged (squash): $MERGE_SHA" "squash into develop reported"
n=$(grep -n "^POST $R/pulls/7/merge\$" "$STUB_API_DIR/requests.log" | tail -1 | cut -d: -f1)
assert_eq "chore(plan): Tooling" "$(jq -r .merge_title_field "$STUB_API_DIR/bodies/$n.json")" "squash title from the PR"
# A hotfix or release branch merges back into develop with a merge commit, never a squash (R-14-07).
PR_BASE=develop PR_HEAD_REF=hotfix/9-edge setup
PR_BASE=develop PR_HEAD_REF=hotfix/9-edge run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 "back-merge of a hotfix into develop ends with 0"
n=$(grep -n "^POST $R/pulls/7/merge\$" "$STUB_API_DIR/requests.log" | tail -1 | cut -d: -f1)
assert_eq merge "$(jq -r .Do "$STUB_API_DIR/bodies/$n.json")" "back-merge uses a merge commit"
assert_contains "$T_OUT" "merged (merge): $MERGE_SHA_MAIN" "back-merge reported with two parents"
PR_BASE=develop PR_HEAD_REF=main setup
PR_BASE=develop PR_HEAD_REF=main run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 "main back into develop ends with 0"
n=$(grep -n "^POST $R/pulls/7/merge\$" "$STUB_API_DIR/requests.log" | tail -1 | cut -d: -f1)
assert_eq merge "$(jq -r .Do "$STUB_API_DIR/bodies/$n.json")" "main back into develop uses a merge commit"
rm -f "$T_DIR/sync.args" "$T_DIR/tidy.calls"
printf '1\n' >"$T_DIR/sync.rc"
PR_BASE=develop setup
PR_BASE=develop run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 1 "failing sync after the merge ends with a nonzero status"
assert_contains "$T_ERR" "is merged" "message states that the merge succeeded"
assert_contains "$T_ERR" "not synchronized" "message states that the sync failed"
assert_eq 1 "$(requests_matching "^POST $R/pulls/7/merge\$")" "the merge itself was done once"
assert_eq "tidy " "$(cat "$T_DIR/tidy.calls")" "the tidy still runs after a failing sync (#384)"
printf '1\n' >"$T_DIR/tidy.rc"
PR_BASE=develop setup
PR_BASE=develop run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 1 "failing sync and failing tidy still end with the status of the sync"
assert_contains "$T_ERR" "not synchronized" "the sync error stays reported when the tidy fails too"
assert_contains "$T_ERR" "local tidy did not finish" "the tidy warning is printed after a failing sync"
rm -f "$T_DIR/sync.rc" "$T_DIR/sync.args" "$T_DIR/tidy.rc"
mv "$REPO/bin/sync.sh" "$T_DIR/sync.sh.saved"
PR_BASE=develop setup
PR_BASE=develop run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 1 "missing bin/sync.sh after the merge ends with a nonzero status"
mv "$T_DIR/sync.sh.saved" "$REPO/bin/sync.sh"

# the local tidy is the last step of every merge (#384); the merge stands, so a failure there is only a warning
rm -f "$T_DIR/tidy.calls"
PR_BASE=develop setup
PR_BASE=develop run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 "merge with a working tidy ends with 0"
assert_eq "tidy " "$(cat "$T_DIR/tidy.calls")" "bin/git-tidy.sh called once after the merge"
assert_not_contains "$T_ERR" "local tidy did not finish" "no warning when the tidy works"
printf '1\n' >"$T_DIR/tidy.rc"
PR_BASE=develop setup
PR_BASE=develop run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 "a failing tidy does not fail the merge"
assert_contains "$T_ERR" "local tidy did not finish" "a failing tidy prints a warning"
rm -f "$T_DIR/tidy.rc"
mv "$REPO/bin/git-tidy.sh" "$T_DIR/git-tidy.sh.saved"
PR_BASE=develop setup
PR_BASE=develop run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 "a missing bin/git-tidy.sh does not fail the merge"
assert_contains "$T_ERR" "local tidy did not finish" "a missing bin/git-tidy.sh prints a warning"
mv "$T_DIR/git-tidy.sh.saved" "$REPO/bin/git-tidy.sh"

# --- PR and head SHA -----------------------------------------------------------------------------------------------
setup
expect_abort "Head SHA differs" "differing SHA" 7 "$OTHER"
setup
stub_api_init
stub_route_seq GET "^$R/pulls/7\$" 200 "$(pr_json "$HEAD_SHA" "$GOOD_BODY")" "$(pr_json "$OTHER" "$GOOD_BODY")"
stub_route GET "^$R/branches/main\$" 200 '{"protected":true,"user_can_merge":true,"required_approvals":0,"status_check_contexts":[],"enable_status_check":false}'
stub_status "^$R/commits/$HEAD_SHA/status" "$(no_statuses "$HEAD_SHA")"
stub_route GET "^$R/pulls/7/reviews" 200 "[$(review codex-bot APPROVED "$HEAD_SHA" 5)]"
stub_route GET "^$R/pulls/7/commits" 200 "$(commits adam)"
stub_route GET "^$R/issues/2\$" 200 "$(jq -n --arg b "$ISSUE_BODY" '{number: 2, body: $b}')"
stub_route POST "^$R/pulls/7/merge\$" 200 '{}'
stub_route GET "^$R\$" 200 "$DEFAULT_PERMS"
stub_route GET '^/api/v1/user$' 200 "$DEFAULT_USER"
expect_abort "changed before the merge" "head change right before the merge" 7 "$HEAD_SHA"
run "$SCRIPT" 7 abc
assert_rc 1 "invalid SHA rejected"

# --- Review --------------------------------------------------------------------------------------------------------
setup "$GOOD_BODY" '[]'
expect_abort "No review by codex-bot" "without approval" 7 "$HEAD_SHA"
setup "$GOOD_BODY" "[$(review codex-bot APPROVED "$OTHER" 5)]"
expect_abort "not to head" "approval for another SHA" 7 "$HEAD_SHA"
setup "$GOOD_BODY" "[$(review codex-bot APPROVED "$HEAD_SHA" 5),$(review codex-bot REQUEST_CHANGES "$HEAD_SHA" 6)]"
expect_abort "is REQUEST_CHANGES" "later REQUEST_CHANGES overrides approval" 7 "$HEAD_SHA"
setup "$GOOD_BODY" "[$(review codex-bot APPROVED "$HEAD_SHA" 5 | jq -c '.dismissed = true')]"
expect_abort "dismissed or stale" "dismissed approval" 7 "$HEAD_SHA"
setup "$GOOD_BODY" "[$(review bassix APPROVED "$HEAD_SHA" 5)]"
expect_abort "No review by codex-bot" "approval by another account does not count" 7 "$HEAD_SHA"
setup "$GOOD_BODY" "[$(review codex-bot APPROVED "$HEAD_SHA" 5 'without reference')]"
expect_abort "names no log file" "approval without log reference" 7 "$HEAD_SHA"

# --- Merge identity (#3, item 1a) -------------------------------------------------------------------------------
REPO_PERMS='{"permissions":{"admin":true,"push":true}}' setup
expect_abort "Merge token has admin rights" "token with admin rights (bassix) must not merge" 7 "$HEAD_SHA"
export MCR_APPROVERS="bassix"
USER_JSON='{"login":"bassix","is_admin":false}' setup
MERGE_LOGIN=bassix expect_abort "belongs to the approver bassix" "token of an approver must not merge" 7 "$HEAD_SHA"
USER_STATUS=403 USER_JSON='{"message":"token does not have at least one of required scope(s), required=[read:user]"}' setup
expect_abort "identity cannot be verified" "no merge without user lookup (scope read:user missing)" 7 "$HEAD_SHA"
USER_JSON='{"login":"other-bot","is_admin":false}' setup
expect_abort "belongs to other-bot instead of claude-bot" "differing login must not merge" 7 "$HEAD_SHA"
GITEA_TOKEN_CODEX=$GITEA_TOKEN setup
GITEA_TOKEN_CODEX=$GITEA_TOKEN expect_abort "the same value" "same token for working identity and reviewer" 7 "$HEAD_SHA"
USER_JSON='{"login":"claude-bot","is_admin":true}' setup
expect_abort "is_admin ≠ false" "user with is_admin true must not merge" 7 "$HEAD_SHA"
setup
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_contains "$T_OUT" "Merge identity claude-bot, is_admin false" "identity claude-bot verified"
unset MCR_APPROVERS

# --- Reviewer follows the author (#473) -----------------------------------------------------------------------------
CLAUDE_REVIEW="**Claude review · round 1 · APPROVED**

Blocker IDs: none

PR: #7
Head-SHA: \`$HEAD_SHA\`"
AGY_COMMITS=$(commits agy-bot feature)
PR_OPENER=agy-bot COMMITS_JSON=$AGY_COMMITS setup "$GOOD_BODY" "[$(review codex-bot APPROVED "$HEAD_SHA" 5)]"
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 'Codex journal approval covers agy work'
PR_OPENER=agy-bot COMMITS_JSON=$AGY_COMMITS setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW")]"
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 'Claude exact-head approval covers agy work'
PR_OPENER=agy-bot COMMITS_JSON=$AGY_COMMITS setup "$GOOD_BODY" "[$(review agy-bot APPROVED "$HEAD_SHA" 5)]"
expect_abort 'No current Codex or Claude review' 'agy cannot approve its PR' 7 "$HEAD_SHA"
PR_OPENER=agy-bot COMMITS_JSON=$AGY_COMMITS setup "$GOOD_BODY" "[$(review codex-bot REQUEST_CHANGES "$HEAD_SHA" 4),$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW")]"
expect_abort 'is REQUEST_CHANGES' 'Claude approval cannot erase a current Codex objection' 7 "$HEAD_SHA"
USER_JSON='{"login":"agy-bot","is_admin":false}' setup
MERGE_LOGIN=agy-bot expect_abort 'agy-bot cannot review or merge' 'merge login override cannot grant agy merge rights' 7 "$HEAD_SHA"
PR_OPENER=claude-bot COMMITS_JSON=$AGY_COMMITS setup
expect_abort 'work of both models' 'Claude opener with agy commits is mixed' 7 "$HEAD_SHA"

CODEX_COMMITS=$(commits codex-bot "feature

Co-Authored-By: Codex <noreply@openai.com>")
COMMITS_JSON=$CODEX_COMMITS setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW")]"
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 "Codex-authored head: the approval of claude-bot is accepted without a journal trail"
assert_contains "$T_OUT" "Approval by claude-bot for $HEAD_SHA" "and named"
COMMITS_JSON=$CODEX_COMMITS setup "$GOOD_BODY" "[$(review codex-bot APPROVED "$HEAD_SHA" 5)]"
expect_abort "No review by claude-bot" "Codex-authored head: the approval of codex-bot (self-approved) is refused" 7 "$HEAD_SHA"
COMMITS_JSON=$CODEX_COMMITS setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$OTHER" 5 "$CLAUDE_REVIEW")]"
expect_abort "applies to $OTHER, not to head" "Codex-authored head: a claude-bot approval of another head is refused" 7 "$HEAD_SHA"
COMMITS_JSON=$CODEX_COMMITS setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "Head-SHA: \`$OTHER\`")]"
expect_abort "does not name head" "Codex-authored head: a claude-bot approval that names another head is refused" 7 "$HEAD_SHA"
COMMITS_JSON=$CODEX_COMMITS setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW" | jq -c '.dismissed = true')]"
expect_abort "dismissed or stale" "Codex-authored head: a dismissed claude-bot approval is refused" 7 "$HEAD_SHA"
COMMITS_JSON=$(commits claude-bot "feature

Co-Authored-By: Claude <noreply@anthropic.com>") setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW")]"
expect_abort "No review by codex-bot" "Claude-authored head: the approval of claude-bot (self-approved) is refused" 7 "$HEAD_SHA"
COMMITS_JSON=$(jq -n --argjson a "$CODEX_COMMITS" --argjson b "$(commits claude-bot)" '$a + $b') setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW")]"
expect_abort "work of both models" "mixed-author head: no model can review it" 7 "$HEAD_SHA"
PR_OPENER=codex-bot COMMITS_JSON=$(commits claude-bot "feature

Co-Authored-By: Claude <noreply@anthropic.com>") setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW")]"
expect_abort "work of both models" "Codex opener with Claude commits: no model can review it" 7 "$HEAD_SHA"
PR_OPENER=claude-bot COMMITS_JSON=$CODEX_COMMITS setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$CLAUDE_REVIEW")]"
expect_abort "work of both models" "Claude opener with Codex commits: no model can review it" 7 "$HEAD_SHA"
COMMITS_JSON='{"message":"nope"}' setup
expect_abort "reviewer cannot be determined" "unreadable commits fail closed" 7 "$HEAD_SHA"

# #1639 approvals retain the publisher account but require its native receipt.
policy_merges() {
	local PR_BASE=develop PR_OPENER=codex-bot COMMITS_JSON=$CODEX_COMMITS
	local body receipt policy_reviews
	export AI_REVIEW_STATE_DIR="$T_DIR/policy-receipts"
	receipt="$AI_REVIEW_STATE_DIR/receipts/7-$HEAD_SHA-approval.json"
	mkdir -p "$AI_REVIEW_STATE_DIR/receipts"
	body="**Independent source review · round 1 · APPROVED**

Head-SHA: \`$HEAD_SHA\`
Reason: codex-session
Policy route: separate Codex session (#1639)"
	policy_reviews="[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$body")]"
	jq -n --arg h "$HEAD_SHA" --arg b "$PLAN_SHA" --arg body "$body" '{head:$h,publisher:"claude-bot",
		source:{head:$h,base:$b,merge_base:$b,target:"develop"},role:"fallback",reason:"codex-session",policy_detail:"policy-1639",
		verdict:"APPROVED",event:"APPROVED",actual_model:"gpt-6.1-terra",requested_model:"gpt-6.1-terra",
		session:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",authors:[],body:$body,review_id:5}' >"$receipt"
	setup "$GOOD_BODY" "$policy_reviews"
	stub_route GET "^$R/commits/$HEAD_SHA\$" 200 "$(printf '%s' "$CODEX_COMMITS" | jq --arg h "$HEAD_SHA" '.[0] | .sha=$h')"
	run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 0 'merge gate accepts exact-head native Codex session policy approval'
	assert_contains "$T_OUT" 'Approval via policy route #1639, native Codex session aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' 'policy approval log identifies the actual review route and native session'
	# Only the fixture receives this fake token; never read the checkout's .env.
	printf 'GITEA_TOKEN=merge-token-test-0003\n' >"$REPO/.env"
	setup "$GOOD_BODY" "$policy_reviews"
	stub_route GET "^$R/commits/$HEAD_SHA\$" 200 "$(printf '%s' "$CODEX_COMMITS" | jq --arg h "$HEAD_SHA" '.[0] | .sha=$h')"
	run env -u GITEA_TOKEN -u GITEA_ENV_ONLY "$SCRIPT" 7 "$HEAD_SHA"
	assert_rc 0 'policy merge accepts a token supplied only by the fixture .env'
	assert_eq 1 "$(requests_matching "^POST $R/pulls/7/merge\$")" '.env-only policy approval reaches the merge POST'
	rm "$REPO/.env"
	setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$HEAD_SHA" 5 "$body"),$(review claude-bot APPROVED "$HEAD_SHA" 6 "$body")]"
	stub_route GET "^$R/commits/$HEAD_SHA\$" 200 "$(printf '%s' "$CODEX_COMMITS" | jq --arg h "$HEAD_SHA" '.[0] | .sha=$h')"
	expect_abort 'Unverified Codex session policy approval' 'older publisher receipt cannot authorize the latest policy review' 7 "$HEAD_SHA"
	jq '.review_id=6' "$receipt" >"$receipt.next"
	mv "$receipt.next" "$receipt"
	run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 0 'receipt matching the latest publisher review is accepted'
	jq '.review_id=5' "$receipt" >"$receipt.next"
	mv "$receipt.next" "$receipt"
	PR_BASE=main setup "$GOOD_BODY" "$policy_reviews"
	stub_route GET "^$R/commits/$HEAD_SHA\$" 200 "$(printf '%s' "$CODEX_COMMITS" | jq --arg h "$HEAD_SHA" '.[0] | .sha=$h')"
	expect_abort 'Unverified Codex session policy approval' 'policy review cannot satisfy the main merge gate' 7 "$HEAD_SHA"
	setup "$GOOD_BODY" "$policy_reviews"
	stub_route GET "^$R/commits/$HEAD_SHA\$" 200 "$(commits claude-bot | jq --arg h "$HEAD_SHA" '.[0] | .sha=$h')"
	expect_abort 'Unverified Codex session policy approval' 'immutable Claude commit cannot use a policy approval' 7 "$HEAD_SHA"
	setup "$GOOD_BODY" "$policy_reviews"
	stub_route GET "^$R/commits/$HEAD_SHA\$" 200 "$(printf '%s' "$CODEX_COMMITS" | jq --arg h "$HEAD_SHA" '.[0] | .sha=$h')"
	rm "$receipt"
	expect_abort 'Unverified Codex session policy approval' 'policy review text alone never satisfies the merge gate' 7 "$HEAD_SHA"
	unset AI_REVIEW_STATE_DIR
}
policy_merges

# Starter updates use the review guard's evidence and retain only build-out authors (#2010).
starter_update_merges() {
	local HEAD_SHA=$HEAD_SHA MERGE_SHA_MAIN=$MERGE_SHA_MAIN COMMITS_JSON
	local PR_BASE=develop PR_HEAD_REF=starter/update-v1.2.3 PR_OPENER=claude-bot
	local upstream="$T_DIR/starter.git" tree inherited starter lock update reviews n
	local change message initial current
	tree=$(git -C "$REPO" rev-parse "$PLAN_SHA^{tree}") || exit 1
	inherited=$(printf 'inherited Codex work\n' | git -C "$REPO" commit-tree "$tree" -p "$PLAN_SHA") || exit 1
	starter=$(printf 'inherited Claude work\n' | git -C "$REPO" commit-tree "$tree" -p "$inherited") || exit 1
	git init -q --bare "$upstream" || exit 1
	git -C "$REPO" push -q "$upstream" "$starter:refs/heads/main" "$starter:refs/tags/v1.2.3" || exit 1
	git -C "$REPO" remote add upstream "$upstream" || exit 1
	tree=$(git -C "$REPO" merge-tree --write-tree "$HEAD_SHA" "$starter") || exit 1
	lock=$(jq -nc --arg s "$starter" '{upstreamTag:"v1.2.3",upstreamCommit:$s}' |
		git -C "$REPO" hash-object -w --stdin) || exit 1
	tree=$({
		git -C "$REPO" ls-tree "$tree"
		printf '100644 blob %s\t.starter.lock\n' "$lock"
	} | git -C "$REPO" mktree) || exit 1
	update=$(printf 'adopt starter\n' | git -C "$REPO" commit-tree "$tree" -p "$HEAD_SHA" -p "$starter") || exit 1
	MERGE_SHA_MAIN=$(printf 'merge update\n' | git -C "$REPO" commit-tree "$tree" -p "$PLAN_SHA" -p "$update") || exit 1
	git -C "$REPO" push -q origin "$update:refs/pull/7/head" || exit 1
	HEAD_SHA=$update
	COMMITS_JSON=$(git -C "$REPO" rev-list "$HEAD_SHA" "^$PLAN_SHA" | jq -Rsc --arg inherited "$starter" '
		split("\n") | map(select(length > 0) | . as $sha |
			(if . == $inherited then "claude-bot" else "codex-bot" end) as $author |
			{sha:$sha,commit:{author:{name:$author,email:"bot@example.invalid"},
			committer:{name:$author,email:"bot@example.invalid"},message:"work"}})') || exit 1
	reviews="[$(review claude-bot APPROVED "$HEAD_SHA" 5 "Head-SHA: \`$HEAD_SHA\`")]"
	setup "$GOOD_BODY" "$reviews"
	run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 0 'verified update ignores inherited mixed authors and the opener'
	assert_eq 0 "$(requests_matching "^POST $R/pulls/7/merge\$")" 'verified update dry run does not merge'
	setup "$GOOD_BODY" "$reviews"
	run "$SCRIPT" 7 "$HEAD_SHA"
	assert_rc 0 'verified starter update merges after its independent approval'
	n=$(grep -n "^POST $R/pulls/7/merge\$" "$STUB_API_DIR/requests.log" | cut -d: -f1)
	assert_eq merge "$(jq -r .Do "$STUB_API_DIR/bodies/$n.json")" 'starter update uses a merge commit'
	assert_eq "$HEAD_SHA" "$(jq -r .head_commit_id "$STUB_API_DIR/bodies/$n.json")" 'starter update merge is bound to the approved head'
	assert_eq "GET $R/pulls/7" "$(sed -n "$((n - 1))p" "$STUB_API_DIR/requests.log")" 'final PR read immediately precedes the merge POST'
	# The last read still sees develop; the server merges after a concurrent retarget to main.
	setup "$GOOD_BODY" "$reviews"
	initial=$(pr_json "$HEAD_SHA" "$GOOD_BODY")
	current=$(PR_BASE=main pr_json "$HEAD_SHA" "$GOOD_BODY" 'chore(plan): Tooling' true)
	sed '/GET .*pulls\/7\$/d' "$STUB_API_DIR/routes" >"$T_DIR/routes"
	mv "$T_DIR/routes" "$STUB_API_DIR/routes"
	stub_route_seq GET "^$R/pulls/7\$" 200 "$initial" "$initial" "$initial" "$current"
	rm -f "$T_DIR/sync.args" "$T_DIR/tidy.calls"
	run "$SCRIPT" 7 "$HEAD_SHA"
	assert_rc 1 'retarget after the last read fails loudly after merging'
	assert_eq 1 "$(requests_matching "^POST $R/pulls/7/merge\$")" 'retarget race reaches the merge boundary once'
	retarget_alert_description='retarget alert identifies PR, actual and verified targets and merge commit'
	assert_contains "$T_ERR" "URGENT: PR #7 merged into main instead of verified target develop; merge commit $MERGE_SHA_MAIN" "$retarget_alert_description"
	assert_contains "$T_ERR" 'Revert immediately' 'retarget alert gives the operator an immediate action'
	assert_not_contains "$T_OUT" 'merged (merge):' 'retargeted merge is not reported as successful'
	if [ -e "$T_DIR/sync.args" ] || [ -e "$T_DIR/tidy.calls" ]; then
		fail 'retarget alert stops before local sync and tidy'
	else
		pass 'retarget alert stops before local sync and tidy'
	fi
	# Evidence verification must finish before the last metadata check.
	setup "$GOOD_BODY" "$reviews"
	current=$(printf '%s' "$initial" | jq -c '.base.ref="main"')
	sed '/GET .*pulls\/7\$/d' "$STUB_API_DIR/routes" >"$T_DIR/routes"
	mv "$T_DIR/routes" "$STUB_API_DIR/routes"
	stub_route_seq GET "^$R/pulls/7\$" 200 "$initial" "$initial" "$current"
	expect_abort 'Target branch changed before the merge' 'retarget during evidence verification is refused by the last read' 7 "$HEAD_SHA"
	for change in '.base.ref="main"' '.head.ref="feature/2-other"' '.head.sha=$other' '.base.sha=$other'; do
		setup "$GOOD_BODY" "$reviews"
		initial=$(pr_json "$HEAD_SHA" "$GOOD_BODY")
		current=$(printf '%s' "$initial" | jq -c --arg other "$OTHER" "$change")
		sed '/GET .*pulls\/7\$/d' "$STUB_API_DIR/routes" >"$T_DIR/routes"
		mv "$T_DIR/routes" "$STUB_API_DIR/routes"
		stub_route_seq GET "^$R/pulls/7\$" 200 "$initial" "$current"
		case "$change" in
		.base.ref=*) message='Target branch changed before the merge' ;;
		.head.ref=*) message='Source branch changed before the merge' ;;
		.head.sha=*) message='Head SHA changed before the merge' ;;
		*) message='no longer a verified starter update' ;;
		esac
		expect_abort "$message" "starter update refuses changed final metadata: $change" 7 "$HEAD_SHA"
	done
	setup "$GOOD_BODY" "[$(review codex-bot APPROVED "$HEAD_SHA" 5)]"
	expect_abort 'No review by claude-bot' 'update author cannot approve their new work' 7 "$HEAD_SHA"
	setup "$GOOD_BODY" "[$(review claude-bot APPROVED "$OTHER" 5 "Head-SHA: \`$OTHER\`")]"
	expect_abort 'not to head' 'starter update refuses approval of a different head' 7 "$HEAD_SHA"
	COMMITS_JSON=$(printf '%s' "$COMMITS_JSON" | jq -c --arg s "$update" '
		map(if .sha == $s then .commit.author.name="claude-bot" else . end)')
	setup "$GOOD_BODY" "$reviews"
	expect_abort 'work of both models' 'mixed new build-out work stays refused' 7 "$HEAD_SHA"
	git -C "$REPO" push -q --force "$upstream" "$PLAN_SHA:refs/heads/main" || exit 1
	setup "$GOOD_BODY" "$reviews"
	expect_abort 'not reachable from upstream main' 'merge helper refuses a side-branch tag despite cached main' 7 "$HEAD_SHA"
	git -C "$REPO" push -q "$upstream" "$starter:refs/heads/main" || exit 1
	PR_HEAD_REF=starter/update-v1.2.3-test.1
	setup "$GOOD_BODY" "$reviews"
	expect_abort 'not a verified starter update' 'merge helper retains the stable route refusal of test pre-tags' 7 "$HEAD_SHA"
	git -C "$REPO" push -q --force origin "$MERGE_SHA:refs/pull/7/head" || exit 1
	git -C "$REPO" remote remove upstream || exit 1
}
starter_update_merges

# --- Review trail (#3, item 2a) -------------------------------------------------------------------------------
review_log "$OTHER" "$LATER" "$THREAD" APPROVED
setup
expect_abort "does not apply to head" "response file with differing SHA" 7 "$HEAD_SHA"
review_log "$HEAD_SHA" "$EARLIER" "$THREAD" APPROVED
setup
expect_abort "is not after the last commit" "response file with earlier timestamp" 7 "$HEAD_SHA"
review_log "$HEAD_SHA" "$LATER" "other-thread" APPROVED
setup
expect_abort "Codex thread in the review and in" "response file with different Codex thread" 7 "$HEAD_SHA"
review_log "$HEAD_SHA" "$LATER" "$THREAD" REQUEST_CHANGES
setup
expect_abort "does not name APPROVED" "response file with different verdict" 7 "$HEAD_SHA"
mv "$REPO/ai-log/20261024-200000-codex-claude-code.md" "$T_DIR/review-log.bak"
setup
expect_abort "Review log file is missing" "response file missing" 7 "$HEAD_SHA"
mv "$T_DIR/review-log.bak" "$REPO/ai-log/20261024-200000-codex-claude-code.md"
review_log "$HEAD_SHA" "$LATER" "$THREAD" APPROVED
# In a worktree both logs come from the main checkout, because Git ignores ai-log/ (#2611): an update is merged with the script of its branch.
git -C "$REPO" worktree add -q --detach "$T_DIR/worktree" HEAD
rm -r "$T_DIR/worktree/ai-log"
setup
BASIC_ROOT="$T_DIR/worktree" run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 'the script of a worktree finds both logs in the main checkout'
assert_not_contains "$STUB_API_DIR/requests.log" 'contents/ai-log' 'and asks the server for none of them'
for log in 20261024-185645-adam-claude-code.md 20261024-200000-codex-claude-code.md; do
	mv "$REPO/ai-log/$log" "$T_DIR/log.bak"
	setup
	BASIC_ROOT="$T_DIR/worktree" run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 1 "a log that is in neither checkout still stops the merge: $log"
	mv "$T_DIR/log.bak" "$REPO/ai-log/$log"
done
git -C "$REPO" worktree remove --force "$T_DIR/worktree"
# Both logs in their day folders (issue 2704): the footer and the review keep naming ai-log/<name>.
mkdir -p "$REPO/ai-log/2026/10/24"
mv "$REPO"/ai-log/20261024-*.md "$REPO/ai-log/2026/10/24/"
setup
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 'logs in their day folder are found'
assert_not_contains "$STUB_API_DIR/requests.log" 'contents/ai-log' 'without asking the server'
# The same with the log folder as a link: one entry in its day folder, one at the top.
mv "$REPO/ai-log/2026/10/24/20261024-200000-codex-claude-code.md" "$REPO/ai-log/"
link_log "$REPO/ai-log"
setup
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_eq '0 0' "$T_RC $(grep -c 'contents/ai-log' "$STUB_API_DIR/requests.log")" 'linked log folder: both logs are found locally'
unlink_log "$REPO/ai-log"
mv "$REPO"/ai-log/2026/10/24/*.md "$REPO/ai-log/"
# A link to a log outside is no log, in either place; neither is a link that the server holds.
for log in 20261024-185645-adam-claude-code.md 20261024-200000-codex-claude-code.md; do
	mv "$REPO/ai-log/$log" "$T_DIR/canary.md"
	for place in "$REPO/ai-log" "$REPO/ai-log/2026/10/24"; do
		ln -s "$T_DIR/canary.md" "$place/$log"
		setup
		run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
		assert_rc 1 "a linked log is not read: ${place#"$REPO/"}/$log"
		rm -f "${place:?}/${log:?}"
	done
	mv "$T_DIR/canary.md" "$REPO/ai-log/$log"
done
mv "$REPO/ai-log/20261024-185645-adam-claude-code.md" "$T_DIR/log.bak"
setup
STUB_LINK='{"type":"symlink","content":null,"target":"elsewhere"}'
sed -i.bak '/contents/d' "$STUB_API_DIR/routes"
stub_route GET "^$R/contents/" 200 "$STUB_LINK"
expect_abort "points to missing file" "a link on the server is no log" 7 "$HEAD_SHA"
mv "$T_DIR/log.bak" "$REPO/ai-log/20261024-185645-adam-claude-code.md"

# --- Evidence -----------------------------------------------------------------------------------------------------
setup "$(printf '%s' "$GOOD_BODY" | sed 's/^## Evidence$/## Proofs/')"
expect_abort "has no section ## Evidence" "without ## Evidence" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | grep -v '^| AK-10-02 ')"
expect_abort "has no row for AK-10-02" "AK from the plan missing although the issue does not name it" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | sed 's/^| AK-10-01 | .*$/| AK-10-01 | | |/')"
expect_abort "has no evidence or result" "AK row without evidence" 7 "$HEAD_SHA"

# Issue fetch fails: no silent omission of evidence
setup
stub_api_init
stub_route_seq GET "^$R/pulls/7\$" 200 "$(pr_json "$HEAD_SHA" "$GOOD_BODY")"
stub_route GET "^$R/issues/2\$" 404 '{"message":"Not Found"}'
stub_route POST "^$R/pulls/7/merge\$" 200 '{}'
expect_abort "Issue #2 not readable" "issue fetch with HTTP error" 7 "$HEAD_SHA"
stub_api_init
stub_route_seq GET "^$R/pulls/7\$" 200 "$(pr_json "$HEAD_SHA" "$GOOD_BODY")"
stub_route GET "^$R/issues/2\$" 200 '{"message":"Not Found"}'
stub_route POST "^$R/pulls/7/merge\$" 200 '{}'
expect_abort "is not an issue with a body" "issue response with wrong schema" 7 "$HEAD_SHA"
# Release AK in the issue is not required
ISSUE_SAVE=$ISSUE_BODY
ISSUE_BODY="$ISSUE_BODY
| AK-10-03 (Release) | only at release |
| **AK-10-04 (Release)** | likewise |"
setup
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 "release AK in the issue is not required"
assert_contains "$T_OUT" "## Evidence covers 2 AK" "only the two mandatory AK required"
ISSUE_BODY=$ISSUE_SAVE

# Plan details in the issue (finding of review #4, round 3)
ISSUE_SAVE=$ISSUE_BODY
ISSUE_BODY="Plan state SHA: \`${PLAN_SHA:0:12}\`, document \`plan/10-foundation/10-tooling.md\`."
setup "$(printf '%s' "$GOOD_BODY" | grep -v '^| AK-10-02 ')"
expect_abort "has no row for AK-10-02" "short SHA is resolved, AK of the plan stay mandatory" 7 "$HEAD_SHA"
ISSUE_BODY="Document \`plan/10-foundation/10-tooling.md\`, AK-10-01"
setup
expect_abort "without a plan-state SHA" "step document without plan state blocks" 7 "$HEAD_SHA"
ISSUE_BODY="Plan state \`deadbee\`, document \`plan/10-foundation/10-tooling.md\`."
setup
expect_abort "cannot be resolved uniquely" "unresolvable plan state blocks" 7 "$HEAD_SHA"
ISSUE_BODY="Plan state \`$PLAN_SHA\`, AK-10-01"
setup
expect_abort "without a step document" "plan state without step document blocks" 7 "$HEAD_SHA"
ISSUE_BODY=$ISSUE_SAVE

# --- Security ----------------------------------------------------------------------------------------------------
setup "$(printf '%s' "$GOOD_BODY" | awk '/^## Security$/ { skip = 1 } /^Refs #2$/ { skip = 0 } !skip')"
expect_abort "has no section ## Security" "without ## Security" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | grep -vE '^\| (Security-R|---|R-10-04|R-95-62) ')"
expect_abort "has no mapping table" "## Security without mapping table" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | sed 's/^### Threats$/### Risks/')"
expect_abort "has no subsection ### Threats" "## Security without threats" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | sed 's#^| R-95-62 | .*$#| R-95-62 | n/a | n/a |#')"
expect_abort "no valid identifier or no test" "\"n/a\" without reason" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | sed 's/^| R-10-04 |/| Masking |/')"
expect_abort "no valid identifier" "row without security identifier" 7 "$HEAD_SHA"

# --- Footer and title ----------------------------------------------------------------------------------------------
setup "$(printf '%s' "$GOOD_BODY" | grep -v '^AI-Log: ')"
expect_abort "has no footer AI-Log" "without footer AI-Log" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | sed 's#^AI-Log: .*#AI-Log: ai-log/20261024-000000-adam-claude-code.md#')"
expect_abort "missing file" "footer pointing to missing file" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | sed 's#^AI-Log: .*#AI-Log: ai-log/../.env#')"
expect_abort "is not a file ai-log/" "footer with path traversal" 7 "$HEAD_SHA"
setup "$(printf '%s' "$GOOD_BODY" | grep -v '^Refs #2$')"
expect_abort "names no issue" "without issue footer" 7 "$HEAD_SHA"
long_title="chore(plan): $(printf 'x%.0s' $(seq 1 70))"
PR_BASE=develop setup "$GOOD_BODY" '' '' '' "feat: Tooling"
expect_abort "scope required" "feat without scope into develop" 7 "$HEAD_SHA"
PR_BASE=develop setup "$GOOD_BODY" '' '' '' "$long_title"
expect_abort "at most 72" "title over 72 characters into develop" 7 "$HEAD_SHA"
for title in 'feat: Tooling' "$long_title" 'Hotfix for the contact form'; do
	setup "$GOOD_BODY" '' '' '' "$title"
	run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 0 "into main the title of the pull request does not matter: ${title:0:30}"
	assert_contains "$T_OUT" "Merge title: Merge branch 'hotfix/2-tooling'" "the merge has the title of its branch"
done
for ref in feature/2-tooling chore/2-tooling hotfix/tooling "hotfix/2-it's" develop; do
	PR_HEAD_REF=$ref setup
	expect_abort 'needs a head branch release/vX.Y.Z or hotfix/<issue>-<short-name>' "$ref does not go into main" 7 "$HEAD_SHA"
done

# --- Status checks and protection stage ---------------------------------------------------------------------------------
setup "$GOOD_BODY" '' '{"statuses":[{"id":1,"context":"ci / scripts","status":"failure"}]}' \
	'{"enable_status_check":true,"status_check_contexts":["ci / scripts"],"required_approvals":1}'
expect_abort "Status checks not green" "required check red" 7 "$HEAD_SHA"
setup "$GOOD_BODY" '' "$(no_statuses "$HEAD_SHA")" '{"enable_status_check":true,"status_check_contexts":["ci / scripts"],"required_approvals":1}'
expect_abort "ci / scripts=missing" "required check missing" 7 "$HEAD_SHA"
setup "$GOOD_BODY" '' '{"statuses":[{"id":1,"context":"ci / scripts","status":"failure"},{"id":2,"context":"ci / scripts","status":"success"}]}' \
	'{"enable_status_check":true,"status_check_contexts":["ci / scripts"],"required_approvals":1}'
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 "latest status of a context counts"
setup "$GOOD_BODY" '' '{"statuses":[{"id":1,"context":"lint","status":"pending"}]}'
expect_abort "Reported status checks not green" "stage 1: pending check blocks" 7 "$HEAD_SHA"
# more contexts than one page of the API holds (#2882)
paged() { # paged <rows> [protection]: the rows in pages of 50
	local page
	STATUS_PAGES=()
	for page in 2 3; do
		[ "$(printf '%s' "$1" | jq length)" -le $(((page - 1) * 50)) ] || STATUS_PAGES+=("$(status_page "$1" "$page")")
	done
	setup "$GOOD_BODY" '' "$(status_page "$1" 1)" "${2:-}"
	STATUS_PAGES=()
}
for n in 50 100; do
	for state in failure pending; do
		paged "$(status_rows "$n" lint "$state")"
		expect_abort "lint=$state" "stage 1: $state after $n green contexts" 7 "$HEAD_SHA"
	done
	paged "$(status_rows "$n" lint success)"
	run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 0 "stage 1: $((n + 1)) green contexts"
done
paged "$(status_rows 50 lint success)"
# the second page, which the route of page 2 would serve, cannot be read
sed -i.bak '/page=2/s/ 200 / 500 /' "$STUB_API_DIR/routes"
expect_abort 'page 2 of the status' 'an unreadable second page' 7 "$HEAD_SHA"
mkdir -p "$REPO/.gitea/workflows"
printf 'name: ci\n' >"$REPO/.gitea/workflows/ci.yml"
git -C "$REPO" add .gitea
git -C "$REPO" commit -q -m ci
git -C "$REPO" push -q origin HEAD:main
setup
expect_abort "Protection deviation" "stage 2 with disabled status protection" 7 "$HEAD_SHA"

good='{"enable_status_check":true,"status_check_contexts":["ci / scripts"],"required_approvals":1}'
green='{"statuses":[{"id":1,"context":"ci / scripts","status":"success"}]}'
setup "$GOOD_BODY" '' "$green" "$good"
expect_abort 'cannot read ci-contexts.txt' 'stage 2 without a context list on main' 7 "$HEAD_SHA"
mkdir -p "$REPO/.agents/codex"
contexts=.agents/codex/ci-contexts.txt
: >"$REPO/$contexts"
git -C "$REPO" add "$contexts"
git -C "$REPO" commit -q -m 'empty contexts'
git -C "$REPO" push -q origin HEAD:main
setup "$GOOD_BODY" '' "$green" "$good"
expect_abort 'nonempty ci-contexts.txt' 'stage 2 refuses an empty list on main' 7 "$HEAD_SHA"
printf 'ci / scripts\nmain: ci / docs\noptional: ci / audit\n' >"$REPO/$contexts"
git -C "$REPO" commit -qm 'required contexts' -- "$contexts"
git -C "$REPO" push -q origin HEAD:main
setup "$GOOD_BODY" '' "$green" "$good"
expect_abort 'require every context' 'server omits one main context' 7 "$HEAD_SHA"
good=$(printf '%s' "$good" | jq '.status_check_contexts += ["ci / docs"]')
green=$(printf '%s' "$green" | jq '.statuses += [{id:2,context:"ci / docs",status:"success"}]')
extra_rule=$(printf '%s' "$good" | jq '.status_check_contexts += ["ci / extra"]')
# an answer without content is no green status
for answer in ' ' null '{}'; do
	PR_BASE=develop setup "$GOOD_BODY" '' "$answer" "$good"
	expect_abort 'cannot be evaluated' "statuses: ${answer:0:20}" 7 "$HEAD_SHA"
done
for answer in ' ' null '{}'; do
	PR_BASE=develop setup "$GOOD_BODY" "$answer" "$green" "$good"
	expect_abort 'Reviews of PR #7 not readable' "reviews: $answer" 7 "$HEAD_SHA"
done
PR_BASE=develop setup "$GOOD_BODY" '' "$green" "$extra_rule"
expect_abort 'ci / extra=missing' 'extra server check still required' 7 "$HEAD_SHA"
PR_BASE=develop setup "$GOOD_BODY" '' "$(printf '%s' "$green" | jq '.statuses += [{id:3,context:"ci / extra",status:"success"}]')" "$extra_rule"
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 'stage 2 accepts an additional green server context'
# more contexts than one page of the API holds (#2882): the required one that is not green stands on the last page
for n in 50 100; do
	for state in failure pending skipped; do
		PR_BASE=develop paged "$(status_rows "$n" 'ci / scripts' "$state" | jq -c '[{id: 1001, context: "ci / docs", status: "success"}] + .')" "$good"
		expect_abort "ci / scripts=$state" "stage 2: required check $state after $n other contexts" 7 "$HEAD_SHA"
	done
	PR_BASE=develop paged "$(status_rows "$n" 'ci / scripts' success | jq -c '[{id: 1001, context: "ci / docs", status: "success"}] + .')" "$good"
	run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 0 "stage 2: green with the required check after $n other contexts"
done
# branch protection on: a context that is not required stops the merge when it is red or pending, a skipped one does not
for n in 0 50; do
	for state in failure error pending warning; do
		PR_BASE=develop paged "$(status_rows "$n" 'ci / other' "$state" | jq -c '[{id: 1001, context: "ci / docs", status: "success"}, {id: 1002, context: "ci / scripts", status: "success"}] + .')" "$good"
		expect_abort "ci / other=$state" "stage 2: all required green, another $state after $((n + 2)) contexts" 7 "$HEAD_SHA"
	done
	PR_BASE=develop paged "$(status_rows "$n" 'ci / other' skipped | jq -c '[{id: 1001, context: "ci / docs", status: "success"}, {id: 1002, context: "ci / scripts", status: "success"}] + .')" "$good"
	run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
	assert_rc 0 "stage 2: all required green, another skipped after $((n + 2)) contexts"
done
# a job that only reports about the run is not waited for (#3068); bin/tests/pr-automerge.test.sh holds the counter-examples
PR_BASE=develop paged "$(status_rows 1 'CI / Pipeline · Budget (pull_request)' pending | jq -c '[{id: 1001, context: "ci / docs", status: "success"}, {id: 1002, context: "ci / scripts", status: "success"}] + .')" "$good"
run "$SCRIPT" --dry-run 7 "$HEAD_SHA"
assert_rc 0 'stage 2: all required green, the budget still waits for its runner'
# only what the server answers behind the last page ends the list
PR_BASE=develop setup "$GOOD_BODY" '' "$green" "$good"
printf '%s' '{"statuses":[],"total_count":1,"state":"failure"}' >"$STUB_API_DIR/contradiction.json"
awk -v f="$STUB_API_DIR/contradiction.json" '/page=2/ { $4 = f } { print }' "$STUB_API_DIR/routes" >"$STUB_API_DIR/routes.new" && mv "$STUB_API_DIR/routes.new" "$STUB_API_DIR/routes"
expect_abort 'page 2 of the status' 'a page behind the last that contradicts itself' 7 "$HEAD_SHA"
BRANCH_STATUS=403 setup "$GOOD_BODY" '' "$green" "$good"
expect_abort 'Protection unreadable' 'branch endpoint 403 is unreadable' 7 "$HEAD_SHA"
for field in protected user_can_merge status_check_contexts required_approvals; do
	case "$field" in
	protected) value=false; reason='Protection missing' ;;
	user_can_merge) value=false; reason='user cannot merge' ;;
	status_check_contexts) value='[]'; reason='required contexts' ;;
	required_approvals) value=0; reason='approval requirement' ;;
	esac
	setup "$GOOD_BODY" '' "$green" "$(printf '%s' "$good" | jq --arg k "$field" --argjson v "$value" '.[$k]=$v')"
	expect_abort "$reason" "stage 2 rejects $field=$value" 7 "$HEAD_SHA"
	setup "$GOOD_BODY" '' "$green" "$(printf '%s' "$good" | jq --arg k "$field" '.[$k]=null')"
	expect_abort 'Protection unreadable' "incomplete $field fails closed" 7 "$HEAD_SHA"
done
PR_HEAD_REF=hotfix/7-edge setup "$GOOD_BODY" '' "$green" "$good"
expect_abort 'up to date' 'ordinary hotfix must contain current main' 7 "$HEAD_SHA"

. "$T_ROOT/bin/tests/release-cases.sh"

echo '# a hotfix needs the proof of a complete run, not only green statuses (#3068)'
KEEP_HEAD=$HEAD_SHA
git -C "$REPO" fetch -q origin main
HOT_MAIN=$(git -C "$REPO" rev-parse origin/main)
HOT_BLOB=$(printf 'repaired\n' | git -C "$REPO" hash-object -w --stdin)
HOT_TREE=$(release_tree "$HOT_MAIN" 100644 hotfix.txt '' "$HOT_BLOB")
HEAD_SHA=$(release_commit claude-bot "$HOT_TREE" hotfix "$HOT_MAIN")
HOT_SAME=$(release_commit claude-bot "$HOT_TREE" 'the same files before the rebase' "$PLAN_SHA")
git -C "$REPO" push -q -f origin "$HEAD_SHA:refs/pull/7/head"
# hot <scenario> [description line] [commit of run 6200] [proof of run 6200]: pr-merge.sh on the hotfix
hot() {
	review_log "$HEAD_SHA" "$(jq -rn 'now + 120 | floor | todate')" "$THREAD" APPROVED
	setup "$GOOD_BODY${2:+$'\n'$2}" "[$(review codex-bot APPROVED "$HEAD_SHA" 5)]" "$green" "$good"
	# the first route of an address answers: the list of the runs of the head holds the named run when that run tested the head
	[ "${3:-}" != "$HEAD_SHA" ] || release_run_routes covered "$3" "${4:-success}" "$HOT_MAIN"
	own_run_routes "$1" "$HEAD_SHA"
	[ -z "${3:-}" ] || release_run_routes covered "$3" "${4:-success}" "$HOT_MAIN"
}
hot own
run "$SCRIPT" 7 "$HEAD_SHA"
assert_rc 0 'the newest run of the hotfix proves its head'
assert_contains "$T_OUT" 'the hotfix names no full run; run 6212 of this pull request tested its head completely' 'the log names the run'
hot ownnone
expect_abort 'The hotfix names no full run, and its head has no run of the pipeline' 'green statuses without a run' 7 "$HEAD_SHA"
hot ownother
expect_abort 'its head has no run of the pipeline' 'only another pull request ran on this head' 7 "$HEAD_SHA"
hot ownshort
expect_abort 'run 6212 does not prove a complete test' 'every status is green, but the proof was skipped: the jobs relied on a run whose line is gone' 7 "$HEAD_SHA"
hot ownred
expect_abort 'a newer full run of the same files is red: 6214 (Release · Proof failed)' 'a newer manual run of this head is red' 7 "$HEAD_SHA"
for commit in "$HEAD_SHA" "$HOT_SAME"; do
	hot ownnone 'Full-Run: 6200' "$commit"
	run "$SCRIPT" 7 "$HEAD_SHA"
	assert_rc 0 "a named run of the same files at ${commit:0:7}"
	assert_contains "$T_OUT" 'full run 6200 is green, the head is' 'the log names it'
done
assert_contains "$T_OUT" "which has the same tree as the tested ${HOT_SAME:0:12}" 'and the other commit'
hot own 'Full-Run: 6200' "$HOT_MAIN"
expect_abort 'the two do not hold the same files' 'a named run of other files, although the own run is green' 7 "$HEAD_SHA"
hot own 'Full-Run: 6200' "$HOT_SAME" skipped
expect_abort 'run 6200 does not prove a complete test' 'a named run without the proof' 7 "$HEAD_SHA"
hot own $'Full-Run: 6200\nFull-Run: 6201' "$HOT_SAME"
expect_abort 'names more than one full run' 'two named runs' 7 "$HEAD_SHA"
git -C "$REPO" push -q -f origin "$KEEP_HEAD:refs/pull/7/head"
HEAD_SHA=$KEEP_HEAD
release_cases merge 7 claude-bot codex-bot
release_cases merge 7 codex-bot claude-bot
finish
