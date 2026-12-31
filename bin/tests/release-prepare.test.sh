#!/bin/bash
# Test of bin/release-prepare.sh (#2611): the cut, the release files, the table, the drafts and every refusal. A real local origin,
# the curl stub of lib.sh for the API; no network.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/bin/release-prepare.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export GITEA_URL=https://gitea.test GITEA_OWNER=bassix GITEA_REPO=basic GITEA_TOKEN=prepare-canary-token
R=/api/v1/repos/bassix/basic
SEED="$T_DIR/seed" ORIGIN="$T_DIR/origin.git"
git init -q --bare "$ORIGIN"
git init -q -b main "$SEED"
git -C "$SEED" remote add origin "$ORIGIN"
mkdir -p "$SEED/changelog.d" "$SEED/upgrading.d" "$SEED/docs/qa" "$SEED/docs/extension-points" "$SEED/docs/api/topics" "$SEED/plan" "$SEED/src"
mkdir -p "$SEED/.gitea/workflows"
cp "$T_ROOT/.gitea/workflows/ci.yml" "$SEED/.gitea/workflows/"
printf '# Changelog\n\n## [Unreleased]\n\n## [3.7.0] - 2026-12-22\n\n- old\n' >"$SEED/CHANGELOG.md"
printf '# Upgrading\n\n## [3.7.0] - 2026-12-22\n\nold\n' >"$SEED/UPGRADING.md"
printf '.cache/\nai-log/\n' >"$SEED/.gitignore"
printf '# Slug\n\ntext\n' >"$SEED/docs/extension-points/slug.md"
printf '# Topic\n\ntext\n' >"$SEED/docs/api/topics/topic.md"
printf '# Overview\n\ntext\n' | tee "$SEED/docs/extension-points/overview.md" >"$SEED/docs/api/topics/overview.md"
cat >"$SEED/plan/README.md" <<'EOF'
# Plan

| Release | Goal | Milestone | Status |
|---|---|---|---|
| v3.6.0 | Old goal | v3.6.0 | released |
| v3.7.0 | First half | v3.7.0 | released |
| v3.8.0 | Second half | v3.8.0 | active |
| v3.9.0 | Module services | v3.9.0 | planned |
| v4.0.0 | Later | v4.0.0 | planned |

Text after the table.
EOF
commit() { git -C "$SEED" add -A && git -C "$SEED" commit -q -m "$1" && git -C "$SEED" rev-parse HEAD; }
MAIN=$(commit 'release v3.7.0')
git -C "$SEED" push -q origin main
git -C "$SEED" switch -q -c develop
printf -- '- A calendar shows every opening hour (#11).\n' >"$SEED/changelog.d/11.added.md"
printf -- '- The list is sorted by date (#12).\n' >"$SEED/changelog.d/12.changed.md"
printf -- '- A typo (#13).\n' >"$SEED/changelog.d/13.fixed.md"
printf -- '- Rename the setting (#12).\n' >"$SEED/changelog.d/12.upgrade.md"
printf '### Setting renamed (#12)\n\nRename it.\n' >"$SEED/upgrading.d/12.upgrade.md"
CUT=$(commit 'feat: the tested state (#101)')
printf 'x\n' >"$SEED/src/later.txt"
LATER=$(commit 'feat: after the nightly run (#102)')
git -C "$SEED" push -q origin develop
git -C "$SEED" switch -q --detach "$CUT"
mkdir -p "$SEED/src"
printf 'y\n' >"$SEED/src/side.txt"
SIDE=$(commit 'side')
git -C "$SEED" push -q origin "$SIDE:refs/heads/feature/9-side"
# the head of a pull request before its squash: another commit with the files of the cut, on the server but not in the clone (#3068)
SAME=$(git -C "$SEED" commit-tree "$CUT^{tree}" -p "$MAIN" -m 'before the squash')

run_of() { # run_of <id> <commit> <event> <conclusion>
	jq -nc --argjson i "$1" --arg c "$2" --arg e "$3" --arg r "$4" '{id:$i,path:"ci.yml@refs/heads/develop",event:$e,run_attempt:1,head_sha:$c,head_branch:"develop",status:"completed",conclusion:$r}'
}
# api [issue title] [id commit event conclusion]…: the runs newest first; the proof of each ended like its run, the v4 journeys were skipped.
# PROOF: another result of the proof than that of the run.
api() {
	local title=${1:-Release v3.8.0} runs='[]'
	shift
	stub_api_init
	while [ $# -gt 0 ]; do
		stub_route GET "^$R/actions/runs/$1\$" 200 "$(run_of "$1" "$2" "$3" "$4")"
		stub_route GET "^$R/actions/runs/$1/jobs\\?limit=50&page=1\$" 200 "$(jq -nc --arg c "$2" --argjson i "$1" --arg r "${PROOF:-$4}" '
			def jobs($result; $names): $names | map({id:1,run_id:$i,name:.,labels:["x"],run_attempt:1,head_sha:$c,head_branch:"develop",status:"completed",conclusion:$result,steps:[]});
			{jobs:(jobs("success"; ["Docs · Quality","Backend · Tests (mariadb)","Build-out · Profile"]) + jobs($r; ["Release · Proof"])
				+ jobs("skipped"; ["Frontend · German build-out (site)","Frontend · E2E content-v4","Frontend · E2E smoke","Pipeline · Budget","Nightly · Notify"]))}
			| .jobs |= [to_entries[] | .value + {id:(.key + 1)}] | .total_count = (.jobs | length)')"
		runs=$(jq -nc --argjson all "$runs" --argjson one "$(run_of "$1" "$2" "$3" "$4")" '$all + [$one]')
		shift 4
	done
	stub_route GET "^$R/actions/runs\\?event=schedule&limit=30\$" 200 "$(printf '%s' "$runs" | jq -c '{workflow_runs: map(select(.event == "schedule"))} | .total_count = (.workflow_runs | length)')"
	[ -z "${DISPATCH_ANSWER+x}" ] || stub_route GET "^$R/actions/runs\\?event=workflow_dispatch&limit=30\$" 200 "$DISPATCH_ANSWER"
	stub_route GET "^$R/actions/runs\\?event=workflow_dispatch&limit=30\$" 200 "$(printf '%s' "$runs" | jq -c --argjson hidden "${HIDDEN_RUNS:-0}" '{workflow_runs: map(select(.event == "workflow_dispatch"))} | .total_count = (.workflow_runs | length) + $hidden')"
	stub_route GET "^$R/actions/runs\\?event=pull_request&limit=50\$" 200 "$(printf '%s' "$runs" | jq -c '{workflow_runs: map(select(.event == "pull_request"))} | .total_count = (.workflow_runs | length)')"
	# the runs of one commit, of every kind, or an empty list; COMMIT_ANSWER: another answer
	local commit
	for commit in $(jq -r '.[].head_sha' <<<"$runs") $(git -C "$SEED" rev-list develop); do
		stub_route GET "^$R/actions/runs\\?head_sha=$commit&limit=50\$" 200 "${COMMIT_ANSWER-$(jq -c --arg c "$commit" '{workflow_runs: map(select(.head_sha == $c))} | .total_count = (.workflow_runs | length)' <<<"$runs")}"
	done
	# the commits of other branches, with their trees, as the API knows them; TREE_ANSWER: another answer
	for commit in "$SAME" "$SIDE"; do
		stub_route GET "^$R/git/commits/$commit\$" 200 "${TREE_ANSWER-$(jq -nc --arg c "$commit" --arg t "$(git -C "$SEED" rev-parse "$commit^{tree}")" '{sha:$c,commit:{tree:{sha:$t}}}')}"
	done
	stub_route GET "^$R/issues\\?" 200 "$(jq -nc --arg t "$title" '[{id:1,number:2700,title:$t,state:"open"},{id:2,number:2701,title:"Release v3.8.0: a finding",state:"open"}]')"
}
fresh() {
	rm -rf "$T_DIR/clone"
	git clone -q -b develop "$ORIGIN" "$T_DIR/clone"
	export BASIC_ROOT="$T_DIR/clone"
	mkdir -p "$BASIC_ROOT/ai-log"
	# The newest entry lies in its day folder, an older one at the top; newer links in both places are no entries.
	mkdir -p "$BASIC_ROOT/ai-log/2026/12/29" "$BASIC_ROOT/ai-log/2026/12/30"
	printf 'log\n' >"$BASIC_ROOT/ai-log/2026/12/29/20261229-020000-a-b.md"
	printf 'log\n' >"$BASIC_ROOT/ai-log/20261228-020000-a-b.md"
	printf 'canary\n' >"$T_DIR/canary.md"
	ln -s "$T_DIR/canary.md" "$BASIC_ROOT/ai-log/20261231-020000-a-b.md"
	ln -s "$T_DIR/canary.md" "$BASIC_ROOT/ai-log/2026/12/30/20261230-020000-a-b.md"
}
unchanged() {
	assert_eq develop "$(git -C "$BASIC_ROOT" symbolic-ref --short HEAD)" "$1: no branch is created"
	assert_eq '' "$(git -C "$BASIC_ROOT" status --porcelain)" "$1: nothing changes"
}

echo '# the newest green full run decides the cut'
fresh
api '' 6303 "$LATER" schedule failure 6302 "$SIDE" workflow_dispatch success 6301 "$CUT" schedule success 6300 "$MAIN" schedule success
run "$SCRIPT" v3.8.0 --dry-run
assert_rc 0 'dry run'
assert_contains "$T_ERR" 'run 6303 is not green (completed, ' 'the newer red run is named'
assert_contains "$T_ERR" 'runs of commits that are not on develop: 6302' 'a run beside develop is no cut'
assert_contains "$T_ERR" "Cut of v3.8.0: ${CUT:0:12}" 'the cut is the commit of the newest green run'
assert_contains "$T_ERR" 'feat: after the nightly run (#102)' 'the commits after the cut are listed'
unchanged 'dry run'

echo '# the same files are the same proof, under any commit (#3068)'
for event in pull_request workflow_dispatch; do
	fresh
	api '' 6302 "$SAME" "$event" success 6300 "$MAIN" schedule success
	run "$SCRIPT" v3.8.0 --dry-run
	assert_rc 0 "a complete $event run of the head before the squash counts"
	assert_contains "$T_ERR" "Cut of v3.8.0: ${CUT:0:12}" 'the cut is the commit of develop with these files'
	assert_contains "$T_ERR" 'actions/runs/6302' 'and the evidence is the run of the other commit'
done
run "$SCRIPT" v3.8.0
assert_rc 0 'the whole preparation with such a run'
assert_contains "$BASIC_ROOT/.cache/release/v3.8.0/pull-request.md" "is green on the cut ${CUT:0:12} (it ran on ${SAME:0:12}, which has the same tree)" 'the text names both commits'
assert_eq "$CUT" "$(git -C "$BASIC_ROOT" merge-base HEAD origin/develop)" 'the branch starts at the commit of develop'
fresh
api '' 6302 "$SIDE" pull_request success 6300 "$MAIN" schedule success
run "$SCRIPT" v3.8.0 --dry-run
assert_contains "$T_ERR" "Cut of v3.8.0: ${MAIN:0:12}" 'one file more is another tree'
run "$SCRIPT" v3.8.0 --dry-run --run 6302
assert_rc 1 'and --run does not take it either'
assert_contains "$T_ERR" 'is not on develop and holds other files' 'the reason is named'
PROOF=skipped api '' 6302 "$SAME" pull_request success
run "$SCRIPT" v3.8.0 --dry-run
assert_rc 1 'the same files in an ordinary pull request run, without the proof'
assert_contains "$T_ERR" 'No green full run of develop found' 'is no full run'
assert_not_contains "$T_ERR" '6302' 'and no news either'
run "$SCRIPT" v3.8.0 --dry-run --run 6302
assert_contains "$T_ERR" 'run 6302 does not prove a complete test' 'asked for by name, the reason is named'
for answer in '' null '{}' '{"sha":"1111111111111111111111111111111111111111","commit":{"tree":{"sha":"'"$(git -C "$SEED" rev-parse "$CUT^{tree}")"'"}}}'; do
	TREE_ANSWER=$answer api '' 6302 "$SAME" pull_request success
	run "$SCRIPT" v3.8.0 --dry-run
	assert_rc 1 "the tree cannot be read: ${answer:0:20}"
done
api '' 6303 "$CUT" schedule failure 6302 "$SAME" pull_request success
run "$SCRIPT" v3.8.0 --dry-run
assert_rc 1 'a newer red run of the commit on develop outweighs the green one before the squash'
assert_contains "$T_ERR" 'a newer full run of the same files is red: 6303' 'the reason is named'
# every kind of newer red run counts against every kind of candidate, or the merge would refuse what is chosen here
for candidate in schedule workflow_dispatch pull_request; do
	for event in schedule workflow_dispatch pull_request; do
		what="a red $event run after a green $candidate run"
		api '' 6303 "$CUT" "$event" failure 6302 "$CUT" "$candidate" success 6300 "$MAIN" schedule success
		run "$SCRIPT" v3.8.0 --dry-run
		assert_contains "$T_ERR" "Cut of v3.8.0: ${MAIN:0:12}" "$what: the next commit is the cut"
		assert_contains "$T_ERR" 'run 6302 is green, but a newer full run of the same files is red: 6303 (Release · Proof failed)' "$what: the reason is named"
		run "$SCRIPT" v3.8.0 --dry-run --run 6302
		assert_rc 1 "$what: --run does not take it either"
		assert_contains "$T_ERR" 'a newer full run of the same files is red: 6303 (Release · Proof failed)' "$what: --run names the reason"
	done
done
for answer in '' null '{}' '{"workflow_runs":[],"total_count":0}' '{"workflow_runs":[],"total_count":60}'; do
	COMMIT_ANSWER=$answer api '' 6301 "$CUT" schedule success
	run "$SCRIPT" v3.8.0 --dry-run
	assert_rc 1 "the runs of the commit are '$answer'"
	assert_contains "$T_ERR" 'The list of runs cannot be read back to run 6301' 'the reason is named'
done
fresh

# a list that leaves out runs newer than the named one could hide a red run
HIDDEN_RUNS=5 api '' 6303 "$LATER" workflow_dispatch failure 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0
assert_rc 1 'the list of runs ends before the named run'
assert_contains "$T_ERR" 'The list of runs cannot be read back to run 6301' 'the reason is named'
unchanged 'an incomplete list of runs'
for answer in '' null '{}' '{"workflow_runs":[],"total_count":3}'; do
	DISPATCH_ANSWER=$answer api '' 6301 "$CUT" schedule success
	run "$SCRIPT" v3.8.0
	assert_rc 1 "the list of the manual runs is '$answer'"
	assert_contains "$T_ERR" 'The list of runs cannot be read back to run 6301' 'the reason is named'
done
unchanged 'an answer without a list of runs'
HIDDEN_RUNS=5 api '' 6303 "$LATER" workflow_dispatch failure 6301 "$CUT" schedule success 6299 "$MAIN" workflow_dispatch success
run "$SCRIPT" v3.8.0 --dry-run
assert_rc 0 'older runs may be missing'
api '' 6303 "$LATER" schedule failure 6302 "$SIDE" workflow_dispatch success 6301 "$CUT" schedule success 6300 "$MAIN" schedule success

run "$SCRIPT" v3.8.0
assert_rc 0 'the release branch is prepared'
assert_eq release/v3.8.0 "$(git -C "$BASIC_ROOT" symbolic-ref --short HEAD)" 'the branch exists'
assert_eq "$CUT" "$(git -C "$BASIC_ROOT" rev-parse HEAD)" 'it starts at the cut and holds no commit yet'
assert_eq '' "$(git -C "$BASIC_ROOT" diff --name-only)" 'everything is staged'
assert_eq 'CHANGELOG.md UPGRADING.md changelog.d/11.added.md changelog.d/12.changed.md changelog.d/12.upgrade.md changelog.d/13.fixed.md docs/api/topics/index.md docs/extension-points/index.md docs/qa/v3.8.0.md plan/README.md upgrading.d/12.upgrade.md' \
	"$(git -C "$BASIC_ROOT" diff --cached --no-renames --name-only | tr '\n' ' ' | sed 's/ $//')" 'only release files change'
assert_contains "$BASIC_ROOT/CHANGELOG.md" 'A calendar shows every opening hour' 'the changelog is assembled'
assert_contains "$BASIC_ROOT/plan/README.md" '| v3.8.0 | Second half | v3.8.0 | released |' 'the table marks the release as released'
assert_contains "$BASIC_ROOT/plan/README.md" '| v3.9.0 | Module services | v3.9.0 | active |' 'the next release becomes active'
assert_contains "$BASIC_ROOT/plan/README.md" '| v4.0.0 | Later | v4.0.0 | planned |' 'only the next one'
assert_eq 1 "$(grep -c '| active |' "$BASIC_ROOT/plan/README.md")" 'exactly one release is active'
qa="$BASIC_ROOT/docs/qa/v3.8.0.md"
assert_contains "$qa" 'Release issue: #2700' 'the test definition names the release issue'
assert_contains "$qa" '- #11: A calendar shows every opening hour (#11).' 'it lists an addition'
assert_contains "$qa" '- #12: The list is sorted by date (#12).' 'it lists a change'
assert_not_contains "$qa" 'A typo' 'a fix needs no case of its own'
assert_contains "$qa" 'TODO(release) Add the missing version post' 'a missing feature post needs attention'
assert_contains "$qa" 'fixtures/demo/starter/content/version-3-8.de.md' 'the reminder names the German file'
assert_contains "$qa" 'TODO(release)' 'open places are marked'
text="$BASIC_ROOT/.cache/release/v3.8.0/pull-request.md"
assert_eq 'Full-Run: https://gitea.test/bassix/basic/actions/runs/6301' "$(grep '^Full-Run:' "$text")" 'the text names the run once, in the line the pipeline reads'
assert_contains "$text" 'holds 4 entries; `UPGRADING.md` holds 1 upgrade notes' 'the text counts entries and notes of this release only'
assert_contains "$text" 'Refs #2700' 'the text refers to the release issue'
assert_contains "$text" "- A newer full run was not green: [6303](https://gitea.test/bassix/basic/actions/runs/6303) ended with failure on \`${LATER:0:12}\`. TODO(release): the cause" 'the text names the newer red run and asks for its cause'
assert_eq 1 "$(grep -c 'A newer full run was not green' "$text")" 'only runs that were not green'
assert_contains "$text" '- Jobs that did not run in the full run: Frontend · E2E content-v4.' 'the text names the skipped jobs that a full run can hold'
assert_contains "$text" 'AI-Log: ai-log/20261229-020000-a-b.md' 'the text names the newest log'
# With the log folder as a link: the newest entry in its day folder, and without it the one at the top.
for newest in 20261229-020000-a-b.md 20261228-020000-a-b.md; do
	fresh
	[ "$newest" = 20261229-020000-a-b.md ] || rm "$BASIC_ROOT/ai-log/2026/12/29/20261229-020000-a-b.md"
	link_log "$BASIC_ROOT/ai-log"
	api '' 6301 "$CUT" schedule success
	run "$SCRIPT" v3.8.0
	assert_contains "$BASIC_ROOT/.cache/release/v3.8.0/pull-request.md" "AI-Log: ai-log/$newest" "linked log folder: $newest is named"
done
assert_not_contains "$STUB_API_DIR/argv.log" 'prepare-canary-token' 'the token is in no argument'
assert_eq 0 "$(grep -c -v '^GET ' "$STUB_API_DIR/requests.log")" 'Gitea is only read'
assert_eq '' "$(git -C "$ORIGIN" for-each-ref 'refs/heads/release/')" 'nothing is pushed'
(
	. "$T_ROOT/bin/lib/release-run.sh"
	full_run_named "$text" && echo "$FULL_RUN_ID"
) >"$T_DIR/named"
assert_eq 6301 "$(cat "$T_DIR/named")" 'the pipeline reads the run back from the text'

echo '# the place of the commit on develop decides, not the number of the run'
fresh
api '' 6305 "$CUT" workflow_dispatch success 6304 "$MAIN" workflow_dispatch success 6303 "$LATER" schedule success 6302 "$LATER" workflow_dispatch success
run "$SCRIPT" v3.8.0 --dry-run
assert_rc 0 'manual runs of older commits came later'
assert_contains "$T_ERR" "Cut of v3.8.0: ${LATER:0:12}" 'the newest tested commit is the cut'
assert_contains "$T_ERR" 'actions/runs/6303' 'and its newest run the evidence'
api '' 6305 "$CUT" workflow_dispatch success 6303 "$LATER" schedule failure
run "$SCRIPT" v3.8.0
assert_rc 0 'the newest commit is red, an older one was tested after it'
assert_contains "$BASIC_ROOT/.cache/release/v3.8.0/pull-request.md" "- A full run of a later commit was not green: [6303](https://gitea.test/bassix/basic/actions/runs/6303) ended with failure on \`${LATER:0:12}\`" 'the text names the red run of the later commit although its number is lower'
fresh
api '' 6304 "$LATER" workflow_dispatch failure 6303 "$LATER" schedule success 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0 --dry-run
assert_contains "$T_ERR" 'run 6303 is green, but a newer full run of the same files is red: 6304 (Release · Proof failed)' 'an old green run does not outweigh a newer red one of its commit'
assert_contains "$T_ERR" "Cut of v3.8.0: ${CUT:0:12}" 'the next commit is the cut'
api '' 6304 "$LATER" workflow_dispatch cancelled 6303 "$LATER" schedule success
run "$SCRIPT" v3.8.0 --dry-run
assert_contains "$T_ERR" 'actions/runs/6303' 'a newer run that was cancelled without a red job changes nothing'
# a hotfix that a back-merge brought in is an ancestor of develop, but it was never a state of develop
git -C "$SEED" switch -q --detach "$MAIN"
mkdir -p "$SEED/src" && printf 'repaired\n' >"$SEED/src/hotfix.txt"
HOTFIX=$(commit hotfix)
git -C "$SEED" switch -q develop
git -C "$SEED" merge -q --no-ff -m "Merge branch 'main' into develop" "$HOTFIX"
git -C "$SEED" push -q origin develop
fresh
api '' 6305 "$HOTFIX" workflow_dispatch success 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0 --dry-run
assert_contains "$T_ERR" "Cut of v3.8.0: ${CUT:0:12}" 'the tested hotfix is no cut'
run "$SCRIPT" v3.8.0 --dry-run --run 6305
assert_rc 1 'not even by name'
assert_contains "$T_ERR" "run 6305 tested ${HOTFIX:0:12}, which is not on develop" 'the reason is named'
git -C "$SEED" reset -q --hard "$LATER"
git -C "$SEED" push -q -f origin develop

echo '# develop takes a change back: A, B, C, and C holds the files of A again'
git -C "$SEED" switch -q develop
printf 'wrong\n' >"$SEED/src/wrong.txt"
WRONG=$(commit 'feat: a change that will be taken back (#103)')
git -C "$SEED" rm -q src/wrong.txt
BACK=$(commit 'revert: the change (#104)')
assert_eq "$(git -C "$SEED" rev-parse "$LATER^{tree}")" "$(git -C "$SEED" rev-parse "$BACK^{tree}")" 'C has the tree of A'
git -C "$SEED" push -q origin develop
fresh
for runs in "6303 $WRONG schedule success 6302 $LATER schedule success" "6303 $LATER schedule success 6302 $WRONG schedule success"; do
	api '' $runs 6301 "$CUT" schedule success
	run "$SCRIPT" v3.8.0 --dry-run
	assert_rc 0 "A and B are tested, the newest run is that of ${runs:5:7}"
	assert_contains "$T_ERR" "Cut of v3.8.0: ${BACK:0:12}" 'the cut is C, which the run of A has tested'
done
api '' 6303 "$WRONG" schedule success 6302 "$LATER" schedule success 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0 --dry-run --run 6302
assert_rc 0 'the run of A by name'
assert_contains "$T_ERR" "Cut of v3.8.0: ${BACK:0:12}" 'gives the cut C'
run "$SCRIPT" v3.8.0 --dry-run --run 6303
assert_rc 1 'the run of B by name is refused'
assert_contains "$T_ERR" "run 6303 tested ${WRONG:0:12}, but develop took that state back: ${BACK:0:12} holds the files of the older ${LATER:0:12} again" 'the reason names C and A'
api '' 6303 "$WRONG" schedule success 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0 --dry-run
assert_contains "$T_ERR" "Cut of v3.8.0: ${CUT:0:12}" 'only B is tested: an older commit is the cut, never B'
assert_contains "$T_ERR" 'passed over: run 6303 tested' 'and the log says why'
api '' 6304 "$BACK" schedule failure 6302 "$LATER" schedule success 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0 --dry-run
assert_contains "$T_ERR" "Cut of v3.8.0: ${CUT:0:12}" 'a newer red run of C outweighs the green one of A'
git -C "$SEED" reset -q --hard "$LATER"
git -C "$SEED" push -q -f origin develop

echo '# a red run with a green proof: a job outside of the proof failed, for example the German build-out'
fresh
PROOF=success api '' 6301 "$CUT" schedule failure
run "$SCRIPT" v3.8.0
assert_rc 1 'it is no cut'
assert_contains "$T_ERR" 'run 6301 is not green (completed, failure)' 'the reason is named'
fresh
PROOF=skipped api '' 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0
assert_rc 1 'a green run without the proof is no cut either'
assert_contains "$T_ERR" 'run 6301 does not prove a complete test' 'the missing proof is named'

echo '# a build-out without starter posts'
fresh
touch "$BASIC_ROOT/.starter.lock"
printf '.starter.lock\n' >>"$BASIC_ROOT/.git/info/exclude"
api '' 6301 "$CUT" schedule success
run "$SCRIPT" v3.8.0
assert_rc 0 'a build-out can prepare a feature release'
assert_not_contains "$BASIC_ROOT/docs/qa/v3.8.0.md" 'missing version post' 'a build-out has no starter post reminder'

echo '# choices'
fresh
api '' 6301 "$CUT" schedule success 6300 "$CUT" workflow_dispatch success
run "$SCRIPT" v3.8.0 --run 6300 --dry-run
assert_contains "$T_ERR" 'actions/runs/6300' '--run takes the named run'
git -C "$SEED" switch -q develop
sed -i.bak '/^| v3.8.0 /d' "$SEED/plan/README.md" && rm "$SEED/plan/README.md.bak"
mkdir -p "$SEED/fixtures/demo/starter/content"
printf 'German text\n' >"$SEED/fixtures/demo/starter/content/version-3-8.de.md"
printf '%s\n' '{"contents":[{"id":"version-3-7","publishedAt":"2026-12-22"},{"id":"version-3-8","publishedAt":"2000-01-01T08:00:00+00:00"}]}' >"$SEED/fixtures/demo/starter/set.json"
printf 'by hand\n' >"$SEED/docs/qa/v3.8.0.md"
NOROW=$(commit 'docs: no row, an own test definition')
git -C "$SEED" push -q origin develop
fresh
api '' 6304 "$NOROW" schedule success
run "$SCRIPT" v3.8.0
assert_rc 1 'a missing row needs a goal'
assert_contains "$T_ERR" '--goal' 'the refusal names the option'
fresh
mkdir -p "$T_DIR/clock"
cat >"$T_DIR/clock/date" <<'SH'
#!/bin/bash
if [ "$*" = '-u +%Y-%m-%dT%H:%M:%S+00:00' ]; then echo "$TEST_CUT"; else exec /bin/date "$@"; fi
SH
chmod +x "$T_DIR/clock/date"
run env TEST_CUT=2026-12-23T06:21:00+00:00 PATH="$T_DIR/clock:$PATH" "$SCRIPT" v3.8.0 --goal 'A better & faster start'
assert_rc 0 'with a goal the row is written'
assert_eq '| v3.7.0 | First half | v3.7.0 | released |
| v3.8.0 | A better & faster start | v3.8.0 | released |
| v3.9.0 | Module services | v3.9.0 | active |' "$(grep -A2 '^| v3.7.0' "$BASIC_ROOT/plan/README.md")" 'the row stands in its place'
assert_eq 2026-12-23T06:21:00+00:00 "$(jq -r '.contents[1].publishedAt' "$BASIC_ROOT/fixtures/demo/starter/set.json")" 'an early cut publishes immediately'
assert_eq 2026-12-22 "$(jq -r '.contents[0].publishedAt' "$BASIC_ROOT/fixtures/demo/starter/set.json")" 'the earlier date stays'
assert_eq 'by hand' "$(cat "$BASIC_ROOT/docs/qa/v3.8.0.md")" 'an existing test definition stays'

fresh
run env TEST_CUT=2026-12-23T10:21:00+00:00 PATH="$T_DIR/clock:$PATH" "$SCRIPT" v3.8.0 --goal 'A better & faster start'
assert_rc 0 'a later cut succeeds'
assert_eq 2026-12-23T08:00:00+00:00 "$(jq -r '.contents[1].publishedAt' "$BASIC_ROOT/fixtures/demo/starter/set.json")" 'a later cut keeps 08:00 UTC'

echo '# refusals change nothing'
refuse() { # refuse <text> <description> [arguments]
	local text=$1 what=$2
	shift 2
	run "$SCRIPT" "$@"
	assert_rc 1 "$what is refused"
	assert_contains "$T_ERR" "$text" "$what: the reason is named"
	unchanged "$what"
}
fresh
api '' 6301 "$CUT" schedule failure 6300 "$SIDE" schedule success
refuse 'No green full run of develop found' 'no green run' v3.8.0
refuse 'run 6301 is not green (completed, ' 'a named red run' v3.8.0 --run 6301
api 'Release v3.8.0: only a finding' 6301 "$CUT" schedule success
refuse 'No single open issue' 'a missing release issue' v3.8.0
api '' 6301 "$CUT" schedule success
for bad in v3.8.1 3.8.0 v3.8.0-test.1 ''; do refuse 'Usage' "the version '$bad'" "$bad"; done
refuse 'one table cell' 'a goal with a cell border' v3.8.0 --goal 'a | b'
git -C "$SEED" switch -q main
mkdir -p "$SEED/src"
printf 'hotfix\n' >"$SEED/src/hotfix.txt"
commit hotfix >/dev/null
git -C "$SEED" push -q origin main
refuse 'Finish the back-merge' 'a cut without the newest main' v3.8.0
git -C "$ORIGIN" update-ref refs/heads/main "$MAIN"
git -C "$ORIGIN" update-ref refs/heads/release/v3.8.0 "$CUT"
refuse 'exists on the server already' 'an existing release branch' v3.8.0
git -C "$ORIGIN" update-ref -d refs/heads/release/v3.8.0
printf 'dirty\n' >>"$BASIC_ROOT/CHANGELOG.md"
run "$SCRIPT" v3.8.0
assert_rc 1 'uncommitted changes are refused'
assert_contains "$T_ERR" 'uncommitted changes' 'the reason is named'

echo '# nothing that exists is overwritten'
fresh
api '' 6301 "$CUT" schedule success
draft="$BASIC_ROOT/.cache/release/v3.8.0"
mkdir -p "$draft"
for n in 1 2; do
	printf 'written by hand %s\n' "$n" >"$draft/pull-request.md"
	run "$SCRIPT" v3.8.0 --goal x
	assert_rc 0 "the branch is prepared again ($n)"
	assert_contains "$T_ERR" "The earlier text of the pull request is kept: $draft/pull-request.earlier-$n.md" 'it says where the earlier text is'
	assert_contains "$draft/pull-request.md" 'Full-Run: https://gitea.test/bassix/basic/actions/runs/6301' 'the new text is written'
	git -C "$BASIC_ROOT" reset -q --hard && git -C "$BASIC_ROOT" switch -q develop && git -C "$BASIC_ROOT" branch -q -D release/v3.8.0
done
assert_eq 'written by hand 1 written by hand 2' "$(cat "$draft/pull-request.earlier-1.md" "$draft/pull-request.earlier-2.md" | paste -sd ' ' -)" 'both earlier texts survive'
# An ignored file that the cut versions but develop no longer does: Git would replace it without a word.
git -C "$SEED" switch -q develop
SEED_TIP=$(git -C "$SEED" rev-parse HEAD)
git -C "$SEED" rm -q --cached src/later.txt
printf 'src/later.txt\n' >>"$SEED/.gitignore"
commit 'the file is local now (#103)' >/dev/null
git -C "$SEED" push -q origin develop
fresh
mkdir -p "$BASIC_ROOT/src"
printf 'only copy\n' >"$BASIC_ROOT/src/later.txt"
api '' 6301 "$LATER" schedule success
run "$SCRIPT" v3.8.0 --goal x
assert_rc 1 'an ignored file that the switch would replace is refused'
assert_eq 'only copy' "$(cat "$BASIC_ROOT/src/later.txt")" 'its content is untouched'
git -C "$SEED" reset -q --hard "$SEED_TIP"
git -C "$SEED" push -q -f origin develop

echo '# an untracked release file is refused and survives'
for loose in changelog.d/99.added.md upgrading.d/99.upgrade.md docs/qa/v3.8.0.md docs/qa/notes.txt docs/api/topics/draft.md docs/api/topics/index.md plan/README.md; do
	for ignored in no yes; do
		# ignored: one file that the assembly would delete and one that it would overwrite stand for the list
		[ "$ignored" = no ] || case "$loose" in changelog.d/* | */index.md) ;; *) continue ;; esac
		fresh
		git -C "$BASIC_ROOT" rm -q --cached "$loose" 2>/dev/null
		git -C "$BASIC_ROOT" -c user.name=t -c user.email=t@example.invalid commit -q -m 'not versioned' >/dev/null 2>&1
		printf 'only copy of %s\n' "$loose" >"$BASIC_ROOT/$loose"
		[ "$ignored" = no ] || printf '%s\n' "$loose" >>"$BASIC_ROOT/.git/info/exclude"
		run "$SCRIPT" v3.8.0
		assert_rc 1 "$loose (ignored: $ignored) is refused"
		assert_contains "$T_ERR" "untracked release files. Commit them on develop or move them away first: $loose" 'the refusal names it'
		assert_eq "only copy of $loose" "$(cat "$BASIC_ROOT/$loose" 2>/dev/null)" 'its content is untouched'
		assert_eq develop "$(git -C "$BASIC_ROOT" symbolic-ref --short HEAD)" 'no branch is created'
	done
done
fresh
printf 'x\n' >"$BASIC_ROOT/src/scratch.txt"
run "$SCRIPT" v3.8.0
assert_rc 0 'an untracked file that no release reads is no obstacle'
finish
