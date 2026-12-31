#!/bin/bash
# Back-merge author guard (#743/#1452), using local bare Git repos and the API stub only.
. "$(dirname "$0")/lib.sh"
set -o pipefail

SCRIPT="$T_ROOT/bin/ai-claude-review.sh"
REMOTE="$T_DIR/origin.git"
export BASIC_ROOT="$T_DIR/reviewer.git" GITEA_ENV_ONLY=1
export GITEA_URL=https://gitea.test GITEA_OWNER=bassix GITEA_REPO=basic
export GITEA_TOKEN=claude-test-token GITEA_TOKEN_CODEX=codex-test-token
git init -q --bare "$REMOTE" || exit 1
git init -q --bare "$BASIC_ROOT" || exit 1
git -C "$REMOTE" config user.name claude-bot
git -C "$REMOTE" config user.email claude@example.invalid
git -C "$BASIC_ROOT" remote add origin "$REMOTE"
printf 'Blocker IDs: none\n' >"$T_DIR/body.md"

repo() { git -C "$REMOTE" "$@"; }
tree_file() {
	local blob
	blob=$(printf '%s\n' "$3" | repo hash-object -w --stdin) || return 1
	{ repo ls-tree "$1" | awk -v file="$2" '$4 != file'; printf '100644 blob %s\t%s\n' "$blob" "$2"; } | repo mktree
}
commit_tree() {
	local tree=$1 message=$2
	shift 2
	printf '%s\n' "$message" | repo commit-tree "$tree" "$@"
}
empty=$(repo mktree </dev/null) || exit 1
root=$(commit_tree "$empty" initial) || exit 1
feature_tree=$(tree_file "$root" feature.txt feature) || exit 1
feature=$(commit_tree "$feature_tree" feature -p "$root") || exit 1
release_tree=$(tree_file "$feature" release.txt release) || exit 1
release=$(commit_tree "$release_tree" release -p "$feature") || exit 1
main=$(commit_tree "$release_tree" "Merge branch 'release/v1.2.3' into main (#123)" -p "$root" -p "$release") || exit 1
develop_tree=$(tree_file "$feature" develop.txt develop) || exit 1
develop=$(commit_tree "$develop_tree" develop -p "$feature") || exit 1
merge_tree=$(repo merge-tree --write-tree "$develop" "$main") || exit 1
merge=$(commit_tree "$merge_tree" backmerge -p "$develop" -p "$main") || exit 1
repo update-ref refs/heads/main "$main"
repo update-ref refs/heads/develop "$develop"

setup() {
	local head=${1:-$merge} base=${2:-develop} branch=${3:-chore/743-backmerge-v1.2.3}
	repo update-ref refs/pull/5/head "$head" || exit 1
	PR_JSON=$(jq -nc --arg s "$head" --arg b "$base" --arg h "$branch" \
		'{number:5,state:"open",user:{login:"claude-bot"},head:{sha:$s,ref:$h},base:{ref:$b},body:"Closes #9"}')
	# Metadata marks every commit as Claude-authored; only verified merges can bypass #463.
	COMMITS=$(repo rev-list "$head" "^$develop" | jq -Rsc 'split("\n") | map(select(length > 0) |
		{sha:.,commit:{author:{name:"claude-bot",email:"c@example.invalid"},
		committer:{name:"claude-bot",email:"c@example.invalid"},message:"Claude work"}})') || exit 1
	stub_api_init
	stub_route GET '^/api/v1/user$' 200 '{"login":"claude-bot","is_admin":false}'
	stub_route GET '^/api/v1/repos/bassix/basic/pulls/5$' 200 "$PR_JSON"
	stub_route GET '^/api/v1/repos/bassix/basic/pulls/5/commits' "${COMMITS_STATUS:-200}" "${COMMITS_JSON:-$COMMITS}"
	stub_route GET '^/api/v1/repos/bassix/basic/pulls/5/reviews' 200 '[]'
	stub_route GET '^/api/v1/repos/bassix/basic/issues/9/comments' 200 '[]'
	stub_route POST '^/api/v1/repos/bassix/basic/issues/9/comments$' 201 '{"id":1}'
	stub_route POST '^/api/v1/repos/bassix/basic/pulls/5/reviews$' 200 '{"id":7}'
}
review() { run "$SCRIPT" review-pr 5 "${1:-$merge}" APPROVED "$T_DIR/body.md"; }
refused() {
	assert_rc 5 "$1"
	assert_eq 0 "$(requests_matching '^POST ')" 'refusal posts neither round nor review'
}

# Complete an unrelated fetch before the review can read its result (#2819).
interleaved_review() (
	. "$T_ROOT/bin/lib/review-authors.sh"
	git() {
		command git "$@" || return 1
		case "$*" in
			*"fetch "*"refs/pull/5/head"*)
				command git -C "$BASIC_ROOT" fetch -q origin refs/heads/main || return 1
				command git -C "$BASIC_ROOT" rev-parse FETCH_HEAD >&2
				;;
		esac
	}
	verify_review_head 5 "$1"
)

setup
run interleaved_review "$merge"
assert_rc 0 'the review verifies its PR despite a second fetch'
assert_contains "$T_ERR" "$main" 'the second fetch replaced the shared fetch result'
assert_eq "" "$(git -C "$BASIC_ROOT" for-each-ref refs/reviews/)" 'successful verification removes its ref'
run interleaved_review "$main"
assert_rc 1 'the unrelated fetch cannot make a different PR head pass'
assert_eq "" "$(git -C "$BASIC_ROOT" for-each-ref refs/reviews/)" 'failed verification removes its ref'

setup
review
assert_rc 0 'PO can approve a pure release back-merge despite opener and commit authors'
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/bassix/basic/pulls/5/reviews$')" 'accepted back-merge posts its formal review'
assert_eq "$main" "$(git -C "$BASIC_ROOT" rev-parse refs/remotes/origin/main)" 'origin was fetched'

for change in '.base.ref="main"' '.head.ref="feature/99-other"'; do
	setup
	# Replace the PR route with a sequence: valid when checking authors, changed just before posting.
	sed '/GET .*pulls\/5\$/d' "$STUB_API_DIR/routes" >"$T_DIR/routes"
	mv "$T_DIR/routes" "$STUB_API_DIR/routes"
	stub_route_seq GET '^/api/v1/repos/bassix/basic/pulls/5$' 200 "$PR_JSON" "$(printf '%s' "$PR_JSON" | jq -c "$change")"
	review
	assert_rc 5 "same-head PR retargeting fails closed: $change"
	assert_eq 0 "$(requests_matching '^POST /api/v1/repos/bassix/basic/pulls/5/reviews$')" 'retargeting never posts an approval'
done

extra_tree=$(tree_file "$merge" extra.txt extra) || exit 1
extra=$(commit_tree "$extra_tree" extra -p "$merge") || exit 1
setup "$extra"
review "$extra"
refused 'an extra commit after the merge is refused'

extra_before=$(commit_tree "$develop_tree" extra-before -p "$develop") || exit 1
extra_merge=$(commit_tree "$merge_tree" backmerge -p "$extra_before" -p "$main") || exit 1
setup "$extra_merge"
review "$extra_merge"
refused 'an extra commit before the merge is refused even with no patch change'

evil_merge=$(commit_tree "$extra_tree" backmerge-extra-file -p "$develop" -p "$main") || exit 1
setup "$evil_merge"
review "$evil_merge"
refused 'an extra file in the merge tree is refused'

nonrelease=$(commit_tree "$release_tree" "Merge branch 'feature/99-extra' into main (#99)" -p "$root" -p "$release") || exit 1
nonrelease_merge=$(commit_tree "$merge_tree" backmerge -p "$develop" -p "$nonrelease") || exit 1
repo update-ref refs/heads/main "$nonrelease"
setup "$nonrelease_merge"
review "$nonrelease_merge"
refused 'a non-release merge on main is refused'

# The release tag of the server on exactly this merge says what its title does not (#2611).
other_title=$(commit_tree "$release_tree" 'fix(frontend): contact journeys pass (#99)' -p "$root" -p "$release") || exit 1
other_title_merge=$(commit_tree "$merge_tree" backmerge -p "$develop" -p "$other_title") || exit 1
repo update-ref refs/heads/main "$other_title"
titled() { # titled <accepted | refused> <description>
	setup "$other_title_merge"
	review "$other_title_merge"
	if [ "$1" = accepted ]; then assert_rc 0 "$2"; else refused "$2"; fi
}
titled refused 'a merge on main with another title and no tag is refused'
assert_contains "$T_ERR" "main holds the merge ${other_title:0:12} without the title of a release or hotfix and without a release tag" 'the refusal names the commit'
for tag in v1.2.5-test.1 v1.2 release-v1.2.5 v1.2.5.1; do
	repo tag -a "$tag" -m test "$other_title"
	titled refused "the tag $tag is no release tag"
	repo tag -d "$tag" >/dev/null
done
repo tag v1.2.5 "$other_title"
titled refused 'a tag without annotation was not set by the release step'
repo tag -d v1.2.5 >/dev/null
for place in "$release" "$main" "$other_title_merge"; do
	repo tag -a v1.2.5 -m test "$place"
	titled refused "a release tag on another commit (${place:0:7}) is refused"
	repo tag -d v1.2.5 >/dev/null
done
git -C "$BASIC_ROOT" -c user.name=x -c user.email=x@example.invalid tag -a v1.2.5 -m local "$other_title"
titled refused 'a tag that only the reviewing clone has is refused'
git -C "$BASIC_ROOT" tag -d v1.2.5 >/dev/null
repo tag -a v1.2.5 -m test "$other_title"
titled accepted 'the merge with the release tag is accepted'
repo tag -d v1.2.5 >/dev/null

direct=$(commit_tree "$release_tree" direct-main-commit -p "$root") || exit 1
direct_merge=$(commit_tree "$merge_tree" backmerge -p "$develop" -p "$direct") || exit 1
repo update-ref refs/heads/main "$direct"
setup "$direct_merge"
review "$direct_merge"
refused 'a direct main commit is refused'
repo tag -a v1.2.5 -m test "$direct"
setup "$direct_merge"
review "$direct_merge"
refused 'a release tag does not make a direct commit a merge'
repo tag -d v1.2.5 >/dev/null

hotfix=$(commit_tree "$release_tree" "Merge branch 'hotfix/99-fix'" -p "$root" -p "$release") || exit 1
hotfix_merge=$(commit_tree "$merge_tree" backmerge -p "$develop" -p "$hotfix") || exit 1
repo update-ref refs/heads/main "$hotfix"
setup "$hotfix_merge"
review "$hotfix_merge"
assert_rc 0 'a pure hotfix back-merge is accepted'
repo update-ref refs/heads/main "$main"

hidden=$(commit_tree "$release_tree" "Merge branch 'release/v1.2.3'" -p "$direct" -p "$release") || exit 1
hidden_merge=$(commit_tree "$merge_tree" backmerge -p "$develop" -p "$hidden") || exit 1
repo update-ref refs/heads/main "$hidden"
setup "$hidden_merge"
review "$hidden_merge"
refused 'a release merge cannot hide a direct commit earlier on main'
repo update-ref refs/heads/main "$main"

setup "$merge" main
review
refused 'a PR into main is never exempt'
setup "$merge" develop feature/743-backmerge-v1.2.3
review
refused 'an ordinary feature branch is never exempt'

COMMITS_STATUS=500 setup
review
refused 'an API error fails closed'
COMMITS_JSON='[]' setup
review
refused 'missing API commit metadata fails closed'
COMMITS_JSON='[{"sha":"bad"}]' setup
review
refused 'malformed API metadata fails closed'
COMMITS_JSON=$(printf '%s' "$COMMITS" | jq -c '.[0:1]') setup
review
refused 'an incomplete API commit list fails closed'

setup
repo update-ref refs/pull/5/head "$extra"
review
refused 'a fetched PR head different from the API head fails closed'

setup
repo update-ref -d refs/heads/main
review
refused 'fetch failure refuses even with a cached origin/main'
repo update-ref refs/heads/main "$main"

setup
# Advance develop without changing the API head or the old back-merge.
repo update-ref refs/heads/develop "$extra_before"
review
refused 'a back-merge on an outdated develop tip is refused'
repo update-ref refs/heads/develop "$develop"

setup
# Both formal review paths use the same guard and evidence.
run bash -c '
	. "$1/bin/lib/common.sh"
	. "$1/bin/lib/review-rounds.sh"
	. "$1/bin/lib/review-authors.sh"
	REVIEWER_TOKEN_VAR=GITEA_TOKEN_CODEX
	refuse_authored 5 "$2" codex-bot codex other
' _ "$T_ROOT" "$(printf '%s' "$PR_JSON" | jq -c '.user.login="codex-bot"')"
assert_rc 0 'Codex also accepts the verified clean back-merge'

# Develop independently carries part of main, so its back-merge patch differs from main's patch (#1608).
original_develop=$develop
overlap_tree=$(tree_file "$develop" release.txt release) || exit 1
develop=$(commit_tree "$overlap_tree" independent-release-change -p "$develop") || exit 1
overlap_release_tree=$(tree_file "$release" main-only.txt main) || exit 1
overlap_release=$(commit_tree "$overlap_release_tree" release-extra -p "$release") || exit 1
overlap_main=$(commit_tree "$overlap_release_tree" "Merge branch 'release/v1.2.4' into main (#124)" -p "$main" -p "$overlap_release") || exit 1
overlap_merge_tree=$(repo merge-tree --write-tree "$develop" "$overlap_main") || exit 1
overlap_merge=$(commit_tree "$overlap_merge_tree" backmerge -p "$develop" -p "$overlap_main") || exit 1
repo update-ref refs/heads/develop "$develop"
repo update-ref refs/heads/main "$overlap_main"
setup "$overlap_merge"
review "$overlap_merge"
assert_rc 0 'Claude accepts a clean back-merge when develop already carries part of main'
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/bassix/basic/pulls/5/reviews$')" 'overlapping back-merge posts its formal review'
run bash -c '
	. "$1/bin/lib/common.sh"
	. "$1/bin/lib/review-rounds.sh"
	. "$1/bin/lib/review-authors.sh"
	REVIEWER_TOKEN_VAR=GITEA_TOKEN_CODEX
	refuse_authored 5 "$2" codex-bot codex other
' _ "$T_ROOT" "$(printf '%s' "$PR_JSON" | jq -c '.user.login="codex-bot"')"
assert_rc 0 'Codex accepts a clean back-merge when develop already carries part of main'
develop=$original_develop
repo update-ref refs/heads/develop "$develop"
repo update-ref refs/heads/main "$main"

# Add/add conflict: only the merge resolution is new authorship, inherited main work is ignored.
conflict_tree=$(tree_file "$develop" release.txt develop) || exit 1
conflict_develop=$(commit_tree "$conflict_tree" conflict-develop -p "$develop") || exit 1
resolved_tree=$(tree_file "$conflict_develop" release.txt resolved) || exit 1
resolved=$(commit_tree "$resolved_tree" resolution -p "$conflict_develop" -p "$main") || exit 1
develop=$conflict_develop
repo update-ref refs/heads/develop "$develop"
for model in claude codex; do
	# Inherited main commits carry the reviewing model; the new merge carries the other model.
	foreign=codex; [ "$model" != codex ] || foreign=claude
	setup "$resolved"
	COMMITS_JSON=$(printf '%s' "$COMMITS" | jq -c --arg s "$resolved" --arg m "$model-bot" --arg f "$foreign-bot" \
		'map(.commit.author.name=(if .sha == $s then $f else $m end) | .commit.committer.name=.commit.author.name)') setup "$resolved"
	run bash -c '
		. "$1/bin/lib/common.sh"
		. "$1/bin/lib/review-rounds.sh"
		. "$1/bin/lib/review-authors.sh"
		REVIEWER_TOKEN_VAR=GITEA_TOKEN
		refuse_authored 5 "$2" "$3-bot" "$3" other "$4/evidence"
		backmerge_assignment "$4/evidence"
	' _ "$T_ROOT" "$PR_JSON" "$model" "$T_DIR"
	assert_rc 0 "$model can review a resolution by the other model despite inherited authors"
	assert_contains "$T_OUT" 'Conflicted files: ["release.txt"]' 'assignment explicitly lists conflicts'
	assert_contains "$T_OUT" '-<<<<<<<' 'assignment contains the automatic conflict markers'
	assert_contains "$T_OUT" '+resolved' 'assignment contains the resolution diff'
	COMMITS_JSON=$(printf '%s' "$COMMITS" | jq -c --arg m "$model-bot" 'map(.commit.author.name=$m | .commit.committer.name=$m)') setup "$resolved"
	run bash -c '
		. "$1/bin/lib/common.sh"
		. "$1/bin/lib/review-rounds.sh"
		. "$1/bin/lib/review-authors.sh"
		REVIEWER_TOKEN_VAR=GITEA_TOKEN
		refuse_authored 5 "$2" "$3-bot" "$3" other "$4/evidence"
	' _ "$T_ROOT" "$PR_JSON" "$model" "$T_DIR"
	refused "$model cannot review its own resolution"
done
setup "$resolved"
review "$resolved"
refused 'Claude formal wrapper refuses its own resolution'
COMMITS_JSON=$(printf '%s' "$COMMITS" | jq -c --arg s "$resolved" 'map(if .sha == $s then .commit.author.name="codex-bot" | .commit.committer.name="codex-bot" else . end)') setup "$resolved"
review "$resolved"
assert_rc 0 'Claude formal wrapper accepts a foreign resolution'

setup "$resolved"
repo update-ref refs/heads/main "$hotfix"
review "$resolved"
refused 'a stale main parent is refused'
repo update-ref refs/heads/main "$main"

# Resolution edits: conflicted paths and paths that main or develop changed (semantic edits) are allowed for a foreign author;
# an untouched existing file and a new file are refused (#1452).
foreign_head() {
	setup "$1" # computes COMMITS of this head, then only the head commit gets the foreign author
	COMMITS_JSON=$(printf '%s' "$COMMITS" | jq -c --arg s "$1" \
		'map(if .sha == $s then .commit.author.name="codex-bot" | .commit.committer.name="codex-bot" else . end)') setup "$1"
	review "$1"
}
semantic_head() { # <file> <parent-main>
	local tree head
	tree=$(tree_file "$resolved" "$1" smuggled) || exit 1
	head=$(commit_tree "$tree" resolution -p "$conflict_develop" -p "${2:-$main}") || exit 1
	printf '%s' "$head"
}
for extra in feature.txt new.txt; do
	extra_head=$(semantic_head "$extra")
	foreign_head "$extra_head"
	refused "a resolution editing $extra, which neither side changed, is refused"
done
extra_head=$(semantic_head develop.txt)
foreign_head "$extra_head"
assert_rc 0 'a semantic edit of a file only develop changed is allowed'
run bash -c '
	. "$1/bin/lib/common.sh"
	. "$1/bin/lib/review-rounds.sh"
	. "$1/bin/lib/review-authors.sh"
	REVIEWER_TOKEN_VAR=GITEA_TOKEN
	refuse_authored 5 "$2" claude-bot claude other "$3/semantic-evidence"
	backmerge_assignment "$3/semantic-evidence"
' _ "$T_ROOT" "$PR_JSON" "$T_DIR"
assert_contains "$T_OUT" 'Semantic resolution edits (not conflicts; look at these deliberately): ["develop.txt"]' 'the reviewer is told which edits are semantic'
# A binary file in the resolution (a regenerated reference) is named, never inlined as a binary patch (prompt size).
bin_blob=$(printf 'a\0b\n' | repo hash-object -w --stdin) || exit 1
bin_tree=$({ repo ls-tree "$resolved" | awk '$4 != "develop.txt"'; printf '100644 blob %s\tdevelop.txt\n' "$bin_blob"; } | repo mktree) || exit 1
bin_head=$(commit_tree "$bin_tree" resolution -p "$conflict_develop" -p "$main") || exit 1
foreign_head "$bin_head"
run bash -c '
	. "$1/bin/lib/common.sh"
	. "$1/bin/lib/review-rounds.sh"
	. "$1/bin/lib/review-authors.sh"
	REVIEWER_TOKEN_VAR=GITEA_TOKEN
	refuse_authored 5 "$2" claude-bot claude other "$3/binary-evidence"
	backmerge_assignment "$3/binary-evidence"
' _ "$T_ROOT" "$PR_JSON" "$T_DIR"
assert_contains "$T_OUT" 'Binary files' 'a binary resolution edit is named in the assignment'
assert_not_contains "$T_OUT" 'GIT binary patch' 'and its binary patch is not inlined'
# A file only main changed: main gets a second release merge that adds main-only.txt.
release2=$(commit_tree "$(tree_file "$release" main-only.txt main)" release2 -p "$release") || exit 1
main2=$(commit_tree "$(tree_file "$main" main-only.txt main)" "Merge branch 'release/v1.2.4' into main (#124)" -p "$main" -p "$release2") || exit 1
repo update-ref refs/heads/main "$main2"
resolved2_tree=$(tree_file "$resolved" main-only.txt main) || exit 1
resolved2=$(commit_tree "$resolved2_tree" resolution -p "$conflict_develop" -p "$main2") || exit 1
foreign_head "$resolved2"
assert_rc 0 'the unedited resolution with a second release on main is accepted'
edited2=$(commit_tree "$(tree_file "$resolved2_tree" main-only.txt edited)" resolution -p "$conflict_develop" -p "$main2") || exit 1
foreign_head "$edited2"
assert_rc 0 'a semantic edit of a file only main changed is allowed'
repo update-ref refs/heads/main "$main"

# Back-merge evidence of one PR never leaks into the next PR handled in the same dispatcher pass (#1452).
run bash -c '
	. "$1/bin/lib/common.sh"
	. "$1/bin/lib/review-authors.sh"
	. "$1/bin/lib/flow.sh"
	WORK=$2/flow-work; mkdir -p "$WORK"; PR=7
	mkdir -p "$WORK/backmerge"; printf "[]" >"$WORK/backmerge/authored.json"
	printf "{\"head\":{\"ref\":\"feature/7-x\"}}" >"$WORK/pr.json"
	flow_backmerge
	[ ! -e "$WORK/backmerge/authored.json" ]
' _ "$T_ROOT" "$T_DIR"
assert_rc 0 'a feature PR after a back-merge in one pass starts without back-merge evidence'

# Starter updates inherit both bots' history, but retain all build-out commits as new work (#1995).
develop=$root
repo update-ref refs/heads/develop "$develop"
repo update-ref refs/tags/v1.2.3 "$main"
git -C "$BASIC_ROOT" remote add upstream "$REMOTE"
repo config user.name codex-bot
repo config user.email codex@example.invalid
project_tree=$(tree_file "$root" project.txt foundation) || exit 1
project=$(commit_tree "$project_tree" foundation -p "$root") || exit 1
update_tree=$(repo merge-tree --write-tree "$project" "$main") || exit 1
lock=$(jq -nc --arg s "$main" '{upstreamTag:"v1.2.3",upstreamCommit:$s,overrides:[]}')
update_tree=$(tree_file "$update_tree" .starter.lock "$lock") || exit 1
update=$(commit_tree "$update_tree" adopt -p "$project" -p "$main") || exit 1
update_head=$(commit_tree "$(tree_file "$update" project.txt adapted)" adaptation -p "$update") || exit 1

setup_update() {
	local head=${1:-$update_head} base=${2:-develop} branch=${3:-starter/update-v1.2.3} new
	setup "$head" "$base" "$branch"
	new=$(repo rev-list "$head" "^$develop" "^$main" | jq -Rsc 'split("\n") | map(select(length > 0))')
	UPDATE_COMMITS=$(printf '%s' "$COMMITS" | jq -c --argjson new "$new" --arg inherited "$feature" '
		map(.commit.author.name=(if (.sha as $s | $new | index($s)) != null or .sha == $inherited then "codex-bot" else "claude-bot" end)
		| .commit.committer.name=.commit.author.name)')
	COMMITS_JSON=$UPDATE_COMMITS setup "$head" "$base" "$branch"
}
update_guard() {
	run bash -c '
		. "$1/bin/lib/common.sh"
		. "$1/bin/lib/review-rounds.sh"
		. "$1/bin/lib/review-authors.sh"
		REVIEWER_TOKEN_VAR=GITEA_TOKEN_CODEX
		refuse_authored 5 "$2" codex-bot codex other
	' _ "$T_ROOT" "$PR_JSON"
}
setup_update
review "$update_head"
assert_rc 0 'Claude reviews a lightweight upstream tag despite inherited mixed authors and Claude opener'
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/bassix/basic/pulls/5/reviews$')" 'starter update posts a formal review'
update_guard
assert_rc 5 'Codex cannot review new Codex work in a verified starter update'

# Even a release-shaped tag advertised by the trusted remote must be on main (#2010).
repo update-ref refs/heads/main "$root"
setup_update
review "$update_head"
refused 'an advertised tag on a side branch is refused despite cached upstream main'
assert_contains "$T_ERR" 'v1.2.3 commit is not reachable from upstream main' 'side-branch refusal explains the failed proof'
repo update-ref refs/heads/main "$main"
later_main=$(commit_tree "$release_tree" later-main -p "$main") || exit 1
repo update-ref refs/heads/main "$later_main"
setup_update
review "$update_head"
assert_rc 0 'a release tag behind the current upstream main tip remains reviewable'
repo update-ref -d refs/heads/main
setup_update
review "$update_head"
refused 'failure to fetch upstream main refuses even with cached ancestry'
assert_contains "$T_ERR" 'upstream main could not be fetched' 'main fetch failure explains the failed proof'
repo update-ref refs/heads/main "$main"
setup_update "$update_head" develop starter/update-v1.2.3-test.1
review "$update_head"
refused 'test pre-tags keep the existing refusal of the stable update review route'

# A local tag and lock can agree on a forged parent containing the reviewer's work.
spoof=$(GIT_AUTHOR_NAME=claude-bot GIT_COMMITTER_NAME=claude-bot commit_tree "$release_tree" reviewer-work -p "$main") || exit 1
spoof_lock=$(jq -nc --arg s "$spoof" '{upstreamTag:"v1.2.3",upstreamCommit:$s,overrides:[]}')
spoof_tree=$(tree_file "$update_tree" .starter.lock "$spoof_lock") || exit 1
spoof_update=$(commit_tree "$spoof_tree" spoof-adoption -p "$project" -p "$spoof") || exit 1
git -C "$BASIC_ROOT" fetch -q --no-tags origin "$spoof" || exit 1
git -C "$BASIC_ROOT" update-ref refs/tags/v1.2.3 "$spoof" || exit 1
setup_update "$spoof_update"
spoof_commits=$(printf '%s' "$UPDATE_COMMITS" | jq -c --arg s "$spoof" '
	map(if .sha == $s then .commit.author.name="claude-bot" | .commit.committer.name="claude-bot" else . end)')
COMMITS_JSON=$spoof_commits setup "$spoof_update" develop starter/update-v1.2.3
review "$spoof_update"
refused 'a spoofed local tag cannot hide reviewer-authored work behind a matching lock and merge parent'

# The trusted upstream wins over a conflicting local tag, including for annotated releases.
repo tag -f -a v1.2.3 -m release "$main" >/dev/null || exit 1
setup_update
review "$update_head"
assert_rc 0 'an annotated upstream tag is dereferenced despite a conflicting local tag'
repo update-ref refs/tags/v1.2.3 "$main" || exit 1
git -C "$BASIC_ROOT" update-ref refs/tags/v1.2.3 "$main" || exit 1
git -C "$BASIC_ROOT" remote set-url upstream "$T_DIR/unreachable.git" || exit 1
setup_update
review "$update_head"
refused 'an unreachable starter source refuses even with a matching cached tag'
assert_contains "$T_ERR" 'starter source is unreachable' 'unreachable source refusal explains the failed proof'
git -C "$BASIC_ROOT" remote remove upstream || exit 1
setup_update
review "$update_head"
refused 'a missing starter source refuses even with a matching cached tag'
assert_contains "$T_ERR" 'upstream source is not configured' 'missing source refusal explains the required configuration'
git -C "$BASIC_ROOT" remote add upstream "$REMOTE" || exit 1

# The dispatcher uses the same filtered authors, without granting the CI-only back-merge exception.
printf '%s' "$PR_JSON" >"$T_DIR/update-pr.json"
run bash -c '
	. "$1/bin/lib/common.sh"
	. "$1/bin/lib/review-rounds.sh"
	. "$1/bin/lib/review-authors.sh"
	. "$1/bin/lib/flow.sh"
	WORK=$2/update-flow; mkdir -p "$WORK"; PR=5
	cp "$2/update-pr.json" "$WORK/pr.json"
	REVIEWER_TOKEN_VAR=GITEA_TOKEN
	reviewer_list "$(gitea_repo_path)/pulls/5/commits" >"$WORK/commits.json"
	flow_backmerge && flow_authored codex && ! flow_authored claude &&
		[ ! -e "$WORK/backmerge/authored.json" ] || exit 1
	reviews="[{\"user\":{\"login\":\"claude-bot\"},\"state\":\"APPROVED\"}]"
	flow_approvals_valid || exit 1
	printf "{\"head\":{\"ref\":\"feature/7-x\"}}" >"$WORK/pr.json"
	flow_backmerge && [ ! -e "$WORK/starter-update/authored.json" ]
' _ "$T_ROOT" "$T_DIR"
assert_rc 0 'dispatcher routes only new work and clears starter evidence between PRs'

for change in '.base.ref="main"' '.head.ref="feature/99-other"'; do
	setup_update
	sed '/GET .*pulls\/5\$/d' "$STUB_API_DIR/routes" >"$T_DIR/routes"
	mv "$T_DIR/routes" "$STUB_API_DIR/routes"
	stub_route_seq GET '^/api/v1/repos/bassix/basic/pulls/5$' 200 "$PR_JSON" "$(printf '%s' "$PR_JSON" | jq -c "$change")"
	review "$update_head"
	assert_rc 5 "starter update retargeting fails closed: $change"
	assert_eq 0 "$(requests_matching '^POST /api/v1/repos/bassix/basic/pulls/5/reviews$')" 'retargeting posts no approval'
done

no_parent=$(commit_tree "$update_tree" fake-adoption -p "$project") || exit 1
wrong_lock_tree=$(tree_file "$update" .starter.lock '{"upstreamTag":"v1.2.2"}') || exit 1
wrong_lock=$(commit_tree "$wrong_lock_tree" wrong-lock -p "$update") || exit 1
wrong_commit_tree=$(tree_file "$update" .starter.lock "$(jq -nc --arg s "$root" '{upstreamTag:"v1.2.3",upstreamCommit:$s}')") || exit 1
wrong_commit=$(commit_tree "$wrong_commit_tree" wrong-commit -p "$update") || exit 1
for head in "$no_parent" "$wrong_lock" "$wrong_commit"; do
	setup_update "$head"
	review "$head"
	refused 'missing tag parent or mismatched head lock refuses the starter exception'
done
setup_update "$update_head" main
review "$update_head"
refused 'starter updates into main are never exempt'
setup_update "$update_head" develop starter/update-v1.2.4
review "$update_head"
refused 'a branch version different from the adopted tag is refused'

# The foundation is new work too, whether attribution is direct or in a co-author trailer.
for attribution in '.commit.author.name="claude-bot"' '.commit.message="Co-Authored-By: Claude <c@example.invalid>"'; do
	setup_update
	mixed=$(printf '%s' "$UPDATE_COMMITS" | jq -c --arg s "$project" "map(if .sha == \$s then $attribution else . end)")
	COMMITS_JSON=$mixed setup "$update_head" develop starter/update-v1.2.3
	review "$update_head"
	refused "Claude attribution among new build-out commits blocks Claude review: $attribution"
done

setup_update
COMMITS_JSON=$(printf '%s' "$UPDATE_COMMITS" | jq -c '.[0:1]') setup "$update_head" develop starter/update-v1.2.3
review "$update_head"
refused 'starter evidence rejects an incomplete API commit set'
setup_update
repo update-ref refs/pull/5/head "$update"
review "$update_head"
refused 'starter evidence rejects a fetched head different from the API head'

# Conflicts in the update merge are listed with the resolution diff and attributed to its author.
conflicting=$(commit_tree "$(tree_file "$project" release.txt local)" local-change -p "$project") || exit 1
resolved_update_tree=$(tree_file "$update_tree" release.txt resolved-update) || exit 1
resolved_update=$(commit_tree "$resolved_update_tree" resolved-update -p "$conflicting" -p "$main") || exit 1
setup_update "$resolved_update"
run bash -c '
	. "$1/bin/lib/common.sh"
	. "$1/bin/lib/review-rounds.sh"
	. "$1/bin/lib/review-authors.sh"
	REVIEWER_TOKEN_VAR=GITEA_TOKEN
	refuse_authored 5 "$2" claude-bot claude other "$3/update-evidence"
	backmerge_assignment "$3/update-evidence"
' _ "$T_ROOT" "$PR_JSON" "$T_DIR"
assert_rc 0 'a foreign starter conflict resolution is reviewable'
assert_contains "$T_OUT" 'Starter-update resolution (trusted Git evidence, v1.2.3)' 'assignment names the verified starter version'
assert_contains "$T_OUT" 'Conflicted files: ["release.txt"]' 'starter conflict paths reach the reviewer'
assert_contains "$T_OUT" '+resolved-update' 'starter resolution diff reaches the reviewer'
update_guard
assert_rc 5 'the update merge author cannot review its own conflict resolution'

# The second release inherits the first resolution. Its own automatic merge cannot reveal it.
repo update-ref refs/heads/main "$later_main"
repo update-ref refs/tags/v1.2.4 "$later_main"
next_lock=$(jq -nc --arg s "$later_main" '{upstreamTag:"v1.2.4",upstreamCommit:$s}')
. "$T_ROOT/bin/lib/review-authors.sh"
for edits in first second both; do
	tree=$resolved_update_tree
	if [ "$edits" != second ]; then tree=$(tree_file "$tree" guard.txt manual-first) || exit 1; fi
	first=$(commit_tree "$tree" first -p "$conflicting" -p "$main") || exit 1
	tree=$(tree_file "$first" .starter.lock "$next_lock") || exit 1
	if [ "$edits" != first ]; then tree=$(tree_file "$tree" check.txt manual-second) || exit 1; fi
	second=$(commit_tree "$tree" second -p "$first" -p "$later_main") || exit 1
	setup_update "$second"
	printf '%s' "$UPDATE_COMMITS" >"$T_DIR/two-commits"
	proof="$T_DIR/proof-$edits"
	run starter_update_evidence 5 "$PR_JSON" "$T_DIR/two-commits" "$proof"
	assert_rc 0 "$edits: review both adoptions"
	assert_contains "$proof/conflicts.json" 'release.txt' "$edits: retain the first conflict"
	assert_contains "$proof/resolution.diff" '"conflicts":["release.txt"]' "$edits: identify the conflict under its tag"
	assert_eq 'v1.2.3 v1.2.4' "$(sed -n 's/^Adoption \(v[^ ]*\) .*/\1/p' "$proof/resolution.diff" | paste -sd ' ' -)" "$edits: oldest adoption first"
	for part in first second; do
		if [ "$edits" = "$part" ] || [ "$edits" = both ]; then
			path=guard.txt
			if [ "$part" = second ]; then path=check.txt; fi
			assert_contains "$proof/semantic.json" "$path" "$edits: semantic edit in $part merge"
			assert_contains "$proof/resolution.diff" "+manual-$part" "$edits: manual change in $part merge"
		fi
	done
done
finish
