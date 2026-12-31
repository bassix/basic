#!/bin/bash
# Exact-head scheduling and cancellation with a fake gitea_api.
. "$(dirname "$0")/flow-fixture.sh"
setup_flow
approval
run "$SCRIPT" 5
assert_rc 0 'approved exact head schedules auto-merge'
assert_eq squash "$(jq -r .Do "$BASIC_ROOT/merge.json")" 'squash API field'
assert_eq true "$(jq -r .merge_when_checks_succeed "$BASIC_ROOT/merge.json")" 'Gitea waits for CI'
assert_eq "$SHA" "$(jq -r .head_commit_id "$BASIC_ROOT/merge.json")" 'server-side exact head'
run "$SCRIPT" --cancel 5
assert_rc 0 'cancel succeeds'
assert_contains "$BASIC_ROOT/api.calls" 'DELETE /repos/test/basic/pulls/5/merge' 'cancel API'

setup_flow
approval
mutate pr '.body="Refs #9 and Fixes #10"'
mutate issue '.body="**Story points (developer):** 3 — small change"'
run "$SCRIPT" 5
assert_rc 0 'estimate in the first linked issue body allows scheduling'
assert_not_contains "$BASIC_ROOT/api.calls" '/issues/9/comments' 'body estimate avoids comment lookup'

setup_flow
approval
mutate issue '.body="Story points: to be estimated"'
mutate comments '[range(1;52) | {id:.,body:(if . == 51 then "5 story points (developer)." else "Pending" end)}]'
run "$SCRIPT" 5
assert_rc 0 'estimate on second comment page allows scheduling'
assert_contains "$BASIC_ROOT/api.calls" '/issues/9/comments?limit=50&page=2' 'second page fetched'

setup_flow
approval
mutate issue '.body="Story points: to be estimated" | .labels=[{name:"no-estimate"}]'
mutate comments '[{id:1,body:"If over 13 story points, split"}]'
run "$SCRIPT" 5
assert_rc 1 'missing estimate blocks even with an exemption on the issue'
assert_contains "$T_ERR" 'Issue #9' 'refusal names the issue'
assert_contains "$T_ERR" 'Story points: N' 'refusal explains the declaration'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'missing estimate never schedules'

mutate pr '.labels=[{name:"no-estimate"}]'
run "$SCRIPT" 5
assert_rc 0 'no-estimate on the PR exempts it'
assert_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/merge' 'exempt PR schedules'

for filter in '.=[]' '.[0].commit_id="old"' 'del(.[0].commit_id)' '.[0].dismissed=true' '.[0].stale=true' '.[0].user.login="stakeholder"' '. += [.[0] | .id=2 | .state="REQUEST_CHANGES"]'; do
	setup_flow
	approval
	mutate reviews "$filter"
	run "$SCRIPT" 5
	assert_rc 1 "reject unusable approval: $filter"
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'no merge mutation on rejection'
done
setup_flow
approval "$OTHER"
run "$SCRIPT" 5
assert_rc 1 'approval of a different full SHA rejected'
# origin/develop of the fixture repository carries the contexts file the script reads.
mkdir -p "$BASIC_ROOT/.agents/codex"
cp "$T_ROOT/.agents/codex/ci-contexts.txt" "$BASIC_ROOT/.agents/codex/ci-contexts.txt"
git -C "$BASIC_ROOT" add .agents
git -C "$BASIC_ROOT" -c user.name=Test -c user.email=test@example.invalid -c commit.gpgsign=false commit -qm contexts
git -C "$BASIC_ROOT" update-ref refs/remotes/origin/develop HEAD
setup_flow
approval
FAKE_SKIPPED=1 run "$SCRIPT" 5
assert_rc 0 'a skipped context that develop does not require (E2E admin on a PR to develop) does not block'
setup_flow
approval
FAKE_SKIPPED=1 FAKE_SKIPPED_CONTEXT='CI / Frontend · Visual (pull_request)' run "$SCRIPT" 5
assert_rc 0 'a skipped Visual job does not block either'
setup_flow
approval
FAKE_SKIPPED=1 FAKE_SKIPPED_CONTEXT='CI / Tooling · Tests (pull_request)' run "$SCRIPT" 5
assert_rc 1 'a skipped context that develop requires blocks'
setup_flow
approval
FAKE_SKIPPED=1 FAKE_SKIPPED_CONTEXT='CI / Something new (pull_request)' run "$SCRIPT" 5
assert_rc 0 'a skipped context nobody requires does not block'
git -C "$BASIC_ROOT" update-ref -d refs/remotes/origin/develop
setup_flow
approval
FAKE_SKIPPED=1 run "$SCRIPT" 5
assert_rc 1 'without a readable list of required contexts no skipped context is accepted'
git -C "$BASIC_ROOT" update-ref refs/remotes/origin/develop HEAD
setup_flow
approval
FAKE_CI=failure FAKE_SKIPPED=1 run "$SCRIPT" 5
assert_rc 1 'a failed context still blocks next to a skipped one'

echo '# more contexts than one page of the API holds (#2882)'
many() { # many <count> [context state]: a fresh flow with these contexts
	setup_flow
	approval
	status_rows "$@" >"$BASIC_ROOT/statuses.json"
}
refused() { # refused <description>
	assert_rc 1 "$1"
	assert_contains "$T_ERR" 'Exact-head CI is not' "$1: the reason is the pipeline"
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' "$1: nothing is scheduled"
}
for n in 50 100; do
	for state in failure pending error; do
		many "$n" 'CI / last one' "$state"
		run "$SCRIPT" 5
		refused "$((n + 1)) contexts, the last one $state"
	done
	many "$n" 'CI / Tooling · Tests (pull_request)' skipped
	run "$SCRIPT" 5
	refused "$((n + 1)) contexts, the last one required and skipped"
	many "$n" 'CI / last one' success
	run "$SCRIPT" 5
	assert_rc 0 "$((n + 1)) green contexts schedule"
done

echo '# a job that only reports about the run holds no merge (#3068)'
unawaited=$(. "$T_ROOT/bin/lib/common.sh" && printf '%s' "$GITEA_STATUS_UNAWAITED" | jq -r '.[]')
assert_eq 'CI / Pipeline · Budget (pull_request)
CI / Nightly · Notify (pull_request)' "$unawaited" 'exactly these two'
while IFS= read -r context; do
	assert_contains "$T_ROOT/.agents/codex/ci-contexts.txt" "optional: $context" "$context is required nowhere"
	name=${context#CI / } && name=${name% (pull_request)}
	assert_eq 1 "$(grep -cxF "    name: $name" "$T_ROOT/.gitea/workflows/ci.yml")" "$name is a job of ci.yml"
	for n in 1 50; do
		many "$n" "$context" pending
		run "$SCRIPT" 5
		assert_rc 0 "$context may wait for its runner after $n green contexts"
		assert_contains "$BASIC_ROOT/api.calls" 'POST ' 'and the merge is scheduled'
	done
	for state in failure error warning; do
		many 1 "$context" "$state"
		run "$SCRIPT" 5
		refused "$context $state"
	done
	many 0 "$context" pending
	run "$SCRIPT" 5
	refused "$context alone proves nothing"
	many 1 "$context" pending
	jq -c '. + [{id: 990, context: "CI / Frontend · Visual library (pull_request)", status: "pending"}]' "$BASIC_ROOT/statuses.json" >"$BASIC_ROOT/more.json" && mv "$BASIC_ROOT/more.json" "$BASIC_ROOT/statuses.json"
	run "$SCRIPT" 5
	refused "next to $context another context is pending"
done <<<"$unawaited"
for context in 'CI / Release · Proof (pull_request)' 'CI / Tooling · Tests (pull_request)' 'CI / Audit (pull_request)' 'CI / Pipeline · Budget (schedule)' 'CI / Pipeline · Budget'; do
	many 1 "$context" pending
	run "$SCRIPT" 5
	refused "$context pending"
done
many 50 'CI / last one' success
FAKE_BAD_PAGE=2 run "$SCRIPT" 5
refused 'a second page that cannot be read'
assert_contains "$T_ERR" 'page 2 of the status' 'and it is named'
many 50 'CI / last one' success
FAKE_MOVED=once run "$SCRIPT" 5
assert_rc 0 'a list that moved during the reading is read again'
assert_eq 2 "$(grep -c '/status?limit=50&page=1$' "$BASIC_ROOT/api.calls")" 'from the first page'
many 50 'CI / last one' success
FAKE_MOVED=always run "$SCRIPT" 5
refused 'a list that moves during every reading'
many 0
run "$SCRIPT" 5
refused 'no context at all'
# only what the server answers behind the last page ends the list
for end in '{"statuses":[],"total_count":1,"state":"failure"}' \
	"{\"statuses\":null,\"total_count\":false,\"state\":\"pending\",\"sha\":\"$SHA\"}" \
	"{\"statuses\":null,\"total_count\":1,\"state\":\"pending\",\"sha\":\"$SHA\"}" \
	"{\"statuses\":null,\"state\":\"pending\",\"sha\":\"$SHA\"}" \
	"{\"statuses\":null,\"total_count\":0,\"state\":\"failure\",\"sha\":\"$SHA\"}" \
	"{\"statuses\":[],\"total_count\":0,\"state\":\"pending\",\"sha\":\"$SHA\"}" \
	"{\"statuses\":null,\"total_count\":0,\"state\":\"pending\",\"sha\":\"$OTHER\"}" \
	'{"message":"busy"}'; do
	many 50 'CI / last one' success
	FAKE_END=$end run "$SCRIPT" 5
	refused "a page behind the last as ${end%,\"sha*}"
done

# The required contexts of develop that the script reads equal the nine that docs/ci.md lists.
doc=$(grep -m1 'A PR to `develop` produces' "$T_ROOT/docs/ci.md" | grep -o '`CI / [^`]*`' | tr -d '`' | grep -v ' Audit ' | sort)
listed=$(grep -v -e '^main: ' -e '^optional: ' -e '^#' -e '^[[:space:]]*$' "$T_ROOT/.agents/codex/ci-contexts.txt" | sort)
assert_eq "$doc" "$listed" 'ci-contexts.txt required lines equal the develop contexts of docs/ci.md'
assert_eq 9 "$(printf '%s\n' "$listed" | grep -c .)" 'nine required contexts on develop'
setup_flow
approval
FAKE_MERGE_FAIL=1 run "$SCRIPT" 5
assert_rc 1 'Gitea scheduling refusal returns nonzero'
assert_contains "$T_ERR" 'Gitea refused auto-merge scheduling for PR #5' 'scheduling refusal explained'
assert_not_contains "$T_ERR" 'Auto-merge scheduled' 'failure never reported as success'
setup_flow
approval
FAKE_LOGIN=stakeholder run "$SCRIPT" 5
assert_rc 1 'stakeholder identity refused'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'stakeholder token cannot schedule'
FAKE_ADMIN=true run "$SCRIPT" 5
assert_rc 1 'administrator bot refused'
GITEA_TOKEN_CODEX='' run "$SCRIPT" 5
assert_rc 0 'Claude bot environment token also works'
setup_flow
approval
mutate pr '.base.ref="main"'
run "$SCRIPT" 5
assert_rc 1 'release target is not squashed'
setup_flow
approval
mutate pr '.head.ref="release/v1.0.0"'
run "$SCRIPT" 5
assert_rc 1 'back-merge is not squashed'
setup_flow
approval
mutate pr '.mergeable=false'
run "$SCRIPT" 5
assert_rc 1 'conflicts cannot schedule'
run "$SCRIPT" invalid
assert_rc 1 'invalid PR number rejected'
for model in codex claude; do
	for source in commits opener; do
		setup_flow
		commit_model human
		approval
		mutate reviews ".[0].user.login=\"$model-bot\""
		if [ "$source" = commits ]; then commit_model "$model-bot"
		else mutate pr ".user.login=\"$model-bot\""; fi
		run "$SCRIPT" 5
		assert_rc 1 "$model approval refused for author in $source"
		assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'author approval cannot schedule'
	done
done
setup_flow
approval
mutate files '.[0].filename="mcr/dashboard.js"'
run "$SCRIPT" 5
assert_rc 1 'MCR-only PR refuses auto-merge'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'MCR cannot schedule'
setup_flow
approval
mutate pr '.labels=[{name:"epic:#439"}]'
run "$SCRIPT" 5
assert_rc 0 'MCR label on product paths does not prevent merge'
setup_flow
approval
mutate files '.[0]={filename:"mcr/dashboard.js",previous_filename:"frontend/page.ts"}'
run "$SCRIPT" 5
assert_rc 0 'rename from product is not MCR-only'
setup_flow
approval
mutate files '.=[]'
run "$SCRIPT" 5
assert_rc 0 'empty paths are not MCR-only'
# Human approvals are scoped to configured identities; all current rejections count.
for filter in '.[0].user.login="bassix"' '.[0].user.login="reviewer"'; do
	setup_flow
	approval
	mutate reviews "$filter"
	AI_REVIEW_HUMAN_APPROVERS=bassix,reviewer run "$SCRIPT" 5
	assert_rc 0 "authorized human approval accepted: $filter"
done
for filter in '. += [.[0] | .id=2 | .state="REQUEST_CHANGES"]' '. += [.[0] | .id=2 | .state="COMMENT"]' '. += [.[0] | .id=2 | .dismissed=true]' '. += [.[0] | .id=2 | .stale=true]' '. += [.[0] | .id=2 | .user.login="visitor" | .state="REQUEST_CHANGES"]'; do
	setup_flow
	approval
	mutate reviews '.[0].user.login="bassix"'
	mutate reviews "$filter"
	run "$SCRIPT" 5
	assert_rc 1 "latest human state/current rejection blocks: $filter"
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'unusable human approval never schedules'
done
setup_flow
approval
mutate reviews '.[0].user.login="bassix"'
mutate pr '.user.login="bassix"'
run "$SCRIPT" 5
assert_rc 1 'authorized human cannot approve own PR'
setup_flow
approval
mutate reviews '.[0].user.login="bassix"'
commit_model bassix
run "$SCRIPT" 5
assert_rc 1 'authorized human commit author cannot approve'
for filter in '.draft=true' '.title="WIP: feature"' '.title="Draft: feature"'; do
	setup_flow
	approval
	mutate pr "$filter"
	run "$SCRIPT" 5
	assert_rc 1 "Draft blocks: $filter"
done
setup_flow
approval
FAKE_HEAD_RACE=1 run "$SCRIPT" 5
assert_rc 1 'head race blocks before POST'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'changed head never scheduled'
for ci in failure pending; do
	setup_flow
	approval
	FAKE_CI=$ci run "$SCRIPT" 5
	assert_rc 1 "$ci CI prevents scheduling"
done
setup_flow
approval
mutate reviews '. += [.[0] | .id=2 | .user.login="bassix" | .state="PENDING"]'
run "$SCRIPT" 5
assert_rc 1 'pending native review blocks an otherwise approved head'
setup_flow
approval
mkdir -p "$BASIC_ROOT/.cache/ai-codex/review-9.lock"
printf '%s\n' "$$" >"$BASIC_ROOT/.cache/ai-codex/review-9.lock/pid"
run "$SCRIPT" 5
assert_rc 1 'active issue reviewer blocks merge even with prior approval'
setup_flow
approval
mutate reviews '.[0].user.login="bassix"'
mutate files '.[0].filename="mcr/server.js"'
FAKE_ABA_FILES=1 run "$SCRIPT" 5
assert_rc 1 'ABA product-path response cannot bypass MCR stage for immutable head A'
assert_not_contains "$BASIC_ROOT/api.calls" '/pulls/5/files' 'MCR gate never reads mutable PR paths'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'human approval without technical stage cannot merge MCR'
setup_flow
approval
commit_model codex-bot
FAKE_ABA_AUTHORS=1 run "$SCRIPT" 5
assert_rc 1 'ABA human-author response cannot bypass source author gate for head A'
assert_not_contains "$BASIC_ROOT/api.calls" '/pulls/5/commits' 'author gate never reads mutable PR commits'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST ' 'immutable source author approval cannot merge'

# Real local graph evidence, with inherited Codex work and a Claude conflict resolution.
setup_flow
repo() { git -C "$BASIC_ROOT" "$@"; }
empty=$(repo mktree </dev/null) || exit 1
root=$(printf root | repo -c user.name=Test -c user.email=test@example.invalid commit-tree "$empty") || exit 1
new_tree() {
	local blob
	blob=$(printf '%s' "$1" | repo hash-object -w --stdin) || return 1
	printf '100644 blob %s\tconflict.txt\n' "$blob" | repo mktree
}
commit_tree() {
	local tree=$1 message=$2
	shift 2
	printf '%s' "$message" | repo -c user.name=Test -c user.email=test@example.invalid commit-tree "$tree" "$@"
}
release_tree=$(new_tree main) || exit 1
release=$(commit_tree "$release_tree" release -p "$root") || exit 1
main=$(commit_tree "$release_tree" "Merge branch 'release/v1.0.0' into main" -p "$root" -p "$release") || exit 1
develop_tree=$(new_tree develop) || exit 1
develop=$(commit_tree "$develop_tree" develop -p "$root") || exit 1
SHA=$(commit_tree "$develop_tree" resolution -p "$develop" -p "$main") || exit 1
repo update-ref refs/heads/main "$main"
repo update-ref refs/heads/develop "$develop"
repo update-ref refs/pull/5/head "$SHA"
repo remote add origin "$BASIC_ROOT"
mutate pr ".head.sha=\"$SHA\" | .base.sha=\"$develop\" | .head.ref=\"chore/1452-backmerge-v1.0.0\" | .user.login=\"codex-bot\""
repo rev-list "$SHA" "^$develop" | jq -Rs --arg s "$SHA" 'split("\n") | map(select(length > 0) |
	{sha:.,commit:{author:{name:(if . == $s then "claude-bot" else "codex-bot" end),email:"test@example.invalid"},
	committer:{name:"Test",email:"test@example.invalid"},message:"work"}})' >"$BASIC_ROOT/commits.json"
approval
run "$SCRIPT" 5
assert_rc 0 'verified foreign resolution schedules without human or admin override'
assert_not_contains "$BASIC_ROOT/api.calls" '/issues/9' 'verified back-merge skips estimates'
assert_eq merge "$(jq -r .Do "$BASIC_ROOT/merge.json")" 'back-merge uses merge API field (feature assertion above keeps squash)'
assert_eq "Merge branch 'main' into develop" "$(jq -r .merge_title_field "$BASIC_ROOT/merge.json")" 'back-merge title API field'
assert_not_contains "$T_ERR" 'bin/ai-claude-review.sh review-pr' 'approved back-merge needs no mechanical approval hint'
# #1554: scheduling can precede the mechanical approval required by Gitea; no model review is needed.
mutate reviews '.=[]'
run "$SCRIPT" 5
assert_rc 0 'verified back-merge schedules before the mechanical approval'
assert_eq merge "$(jq -r .Do "$BASIC_ROOT/merge.json")" 'back-merge awaiting mechanical approval still uses the merge field'
assert_contains "$T_ERR" "bin/ai-claude-review.sh review-pr 5 $SHA APPROVED <file>" 'unapproved verified back-merge names the mechanical approval command'
assert_contains "$T_ERR" 'verified back-merge, CI only, #1554' 'mechanical approval hint names the evidence line'
assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' 'scheduling never posts a mechanical approval'
mutate reviews '[{id:1,state:"REQUEST_CHANGES",commit_id:"'"$SHA"'",user:{login:"stakeholder"}}]'
run "$SCRIPT" 5
assert_rc 1 'standing REQUEST_CHANGES still blocks a back-merge'
mutate reviews '.=[]'
moved=$(commit_tree "$develop_tree" moved -p "$develop") || exit 1
repo update-ref refs/heads/develop "$moved"
run "$SCRIPT" 5
assert_rc 1 'unverified back-merge (stale tips) is refused without approval'
repo update-ref refs/heads/develop "$develop"
mutate pr '.head.ref="feature/1554-x"'
run "$SCRIPT" 5
assert_rc 1 'feature PR without approval is still refused'
finish
