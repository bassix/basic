#!/bin/bash
# Tests for bin/git-tidy.sh: verifiably merged branches and their clean worktrees go, everything else stays and is named (#384).
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/git-tidy.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
ORIGIN="$T_DIR/origin.git"
REPO="$T_DIR/repo"
OTHER="$T_DIR/other"
TREES="$REPO/.cache/worktrees"
R=/api/v1/repos/bassix/basic
export BASIC_ROOT="$REPO" GITEA_URL=https://gitea.test GITEA_OWNER=bassix GITEA_REPO=basic GITEA_TOKEN=tidy-token-test

git init -q --bare "$ORIGIN"
git init -q -b develop "$REPO"
git -C "$REPO" config user.name test
git -C "$REPO" config user.email test@example.invalid
printf '.cache/\n.env\nnode_modules/\n' >"$REPO/.gitignore"
printf 'a\n' >"$REPO/a.txt"
git -C "$REPO" add -A
git -C "$REPO" commit -q -m init
git -C "$REPO" remote add origin "$ORIGIN"
git -C "$REPO" push -q -u origin develop develop:main
git -C "$REPO" fetch -q origin
git -C "$REPO" branch -q main origin/main
printf 'KEY=local\n' >"$REPO/.env"
git clone -q -b develop "$ORIGIN" "$OTHER"
git -C "$OTHER" config user.name test
git -C "$OTHER" config user.email test@example.invalid

# topic <branch> creates a local branch with one commit of its own on origin/develop and prints the tip.
topic() {
	local sha
	sha=$(git -C "$REPO" commit-tree -p refs/remotes/origin/develop -m "$1" 'refs/remotes/origin/develop^{tree}')
	git -C "$REPO" branch -q "$1" "$sha"
	printf '%s' "$sha"
}
# with_tree <branch> <issue> checks the branch out the way the steering session does: linked .env, installed packages.
with_tree() {
	git -C "$REPO" worktree add -q "$TREES/$2" "$1"
	ln -s ../../../.env "$TREES/$2/.env"
	mkdir -p "$TREES/$2/node_modules/pkg"
	printf 'x\n' >"$TREES/$2/node_modules/pkg/index.js"
}
# merge_on_origin <branch> merges with a merge commit on the server and deletes the branch there, as a release does.
merge_on_origin() {
	git -C "$REPO" push -q origin "$1"
	git -C "$OTHER" fetch -q origin
	git -C "$OTHER" merge -q --no-ff -m "merge $1" "origin/$1"
	git -C "$OTHER" push -q origin develop
	git -C "$OTHER" push -q origin --delete "$1"
}
# advance <name> moves origin/develop by one commit: the squash commit of some PR.
advance() {
	printf '%s\n' "$1" >"$OTHER/$1.txt"
	git -C "$OTHER" add "$1.txt"
	git -C "$OTHER" commit -q -m "$1"
	git -C "$OTHER" push -q origin develop
}
# prs <merged-sha…> answers page 1 of the PR list; $CLOSED_ONLY is the head of a PR closed without a merge.
prs() {
	stub_api_init
	stub_route GET "^$R/pulls\?state=closed&limit=50&page=1\$" 200 "$(jq -n --arg closed "${CLOSED_ONLY:-}" \
		'[($ARGS.positional[] | {merged: true, head: {sha: .}}), {merged: false, head: {sha: $closed}}]' --args "$@")"
}
state() {
	git -C "$REPO" for-each-ref --format='%(refname) %(objectname)'
	git -C "$REPO" worktree list --porcelain
	git -C "$REPO" status --porcelain
	ls -a "$REPO" "$TREES" 2>/dev/null
}
assert_gone() {
	if git -C "$REPO" rev-parse -q --verify "refs/heads/$1" >/dev/null; then fail "$2" "$1 still exists"; else pass "$2"; fi
}
# assert_kept <branch> <reason> <description>
assert_kept() {
	if git -C "$REPO" rev-parse -q --verify "refs/heads/$1" >/dev/null; then pass "$3"; else fail "$3" "$1 is gone"; fi
	assert_contains "$T_ERR" "keep    $1: $2" "$3: named with the reason"
}
assert_no_dir() {
	if [ -e "$1" ]; then fail "$2" "$1 still exists"; else pass "$2"; fi
}
assert_dir() {
	if [ -d "$1" ]; then pass "$2"; else fail "$2" "$1 is gone"; fi
}

echo "# Everything at once: what goes, what stays"
ANCESTOR=feature/1-ancestor
topic "$ANCESTOR" >/dev/null
merge_on_origin "$ANCESTOR"
SQUASHED=feature/2-squashed
SQUASHED_SHA=$(topic "$SQUASHED")
with_tree "$SQUASHED" 2
git -C "$REPO" config "branch.$SQUASHED.remote" origin
RELEASE=release/v9.9.9
topic "$RELEASE" >/dev/null
git -C "$REPO" config "branch.$RELEASE.remote" origin
merge_on_origin "$RELEASE"
UNMERGED=feature/3-unmerged
CLOSED_ONLY=$(topic "$UNMERGED")
UNTRACKED=feature/4-untracked
UNTRACKED_SHA=$(topic "$UNTRACKED")
with_tree "$UNTRACKED" 4
printf 'new\n' >"$TREES/4/new.txt"
CHANGED=feature/5-changed
CHANGED_SHA=$(topic "$CHANGED")
with_tree "$CHANGED" 5
printf 'change\n' >>"$TREES/5/a.txt"
MOVED=feature/6-moved
MOVED_SHA=$(topic "$MOVED")
git -C "$REPO" branch -q -f "$MOVED" "$(git -C "$REPO" commit-tree -p "$MOVED_SHA" -m later "$MOVED_SHA^{tree}")"
FRESH=feature/7-fresh
git -C "$REPO" worktree add -q -b "$FRESH" "$TREES/7" refs/remotes/origin/develop
git -C "$REPO" worktree add -q --detach "$TREES/8" refs/remotes/origin/develop
EMPTY=feature/9-no-tree
git -C "$REPO" branch -q "$EMPTY" refs/remotes/origin/develop
advance squash-of-another-pr
git -C "$OTHER" push -q origin develop:main
git -C "$REPO" fetch -q origin
prs "$SQUASHED_SHA" "$UNTRACKED_SHA" "$CHANGED_SHA" "$MOVED_SHA"

before=$(state)
run "$SCRIPT" --dry-run
assert_rc 0 "--dry-run ends with 0"
assert_eq "$before" "$(state)" "--dry-run changes nothing"
assert_contains "$T_ERR" "would delete $ANCESTOR" "--dry-run names the ancestor branch"
assert_contains "$T_ERR" "would delete $SQUASHED and remove its worktree" "--dry-run names the squashed branch with its worktree"
assert_contains "$T_ERR" "keep    $UNMERGED: not merged" "--dry-run names what it keeps"

run "$SCRIPT"
assert_rc 0 "ends with 0 although branches were kept"
assert_gone "$ANCESTOR" "an ancestor of origin/develop is deleted"
assert_gone "$SQUASHED" "the head of a merged PR is deleted, although it is no ancestor"
assert_no_dir "$TREES/2" "its clean worktree is removed, the ignored .env link and node_modules do not count as dirty"
assert_file "$REPO/.env" "the .env the link pointed at survives"
assert_eq "" "$(git -C "$REPO" config --get "branch.$SQUASHED.remote")" "the config section of the deleted branch goes with it"
assert_gone "$RELEASE" "a merged release branch is deleted"
assert_eq "" "$(git -C "$REPO" config --get "branch.$RELEASE.remote")" "the config section of a branch with dots in its name goes as well"
assert_gone "$EMPTY" "a branch without commits and without a worktree is an ancestor as well"
assert_kept "$UNMERGED" "not merged" "an unmerged branch stays, also when its PR was closed without a merge"
assert_kept "$UNTRACKED" "worktree $(git -C "$TREES/4" rev-parse --show-toplevel) is dirty" "a worktree with an untracked file stays"
assert_dir "$TREES/4" "the worktree with the untracked file is untouched"
assert_kept "$CHANGED" "worktree $(git -C "$TREES/5" rev-parse --show-toplevel) is dirty" "a worktree with a changed file stays"
assert_kept "$MOVED" "not merged" "a commit after the merged head keeps the branch"
assert_kept "$FRESH" "no commit of its own yet" "a just created worktree stays, an agent may be starting in it"
assert_dir "$TREES/7" "the worktree of the just created branch is untouched"
assert_dir "$TREES/8" "a detached worktree stays"
assert_contains "$T_ERR" "/8: detached HEAD" "a detached worktree is named"
assert_kept develop "long-lived branch" "develop stays"
assert_kept main "long-lived branch" "main stays"
assert_eq "$(git -C "$OTHER" rev-parse HEAD)" "$(git -C "$REPO" rev-parse develop)" "local develop is fast-forwarded"
assert_eq "$(git -C "$OTHER" rev-parse HEAD)" "$(git -C "$REPO" rev-parse HEAD)" "the main working copy equals origin/develop"
assert_file "$REPO/squash-of-another-pr.txt" "the files of the merge are in the main working copy"
assert_eq "$(git -C "$OTHER" rev-parse HEAD)" "$(git -C "$REPO" rev-parse main)" "local main is fast-forwarded"
assert_eq "" "$(git -C "$REPO" for-each-ref "refs/remotes/origin/$ANCESTOR")" "the remote-tracking ref of the deleted branch is pruned"
CLOSED_ONLY=''
rm "$TREES/4/new.txt"
git -C "$TREES/5" checkout -q -- a.txt
git -C "$REPO" worktree remove "$TREES/7"
git -C "$REPO" worktree remove "$TREES/8"
git -C "$REPO" branch -q -D "$FRESH"

echo "# The current branch stays, wherever the script was started"
HERE_BRANCH=feature/10-root
topic "$HERE_BRANCH" >/dev/null
merge_on_origin "$HERE_BRANCH"
git -C "$REPO" fetch -q origin
git -C "$REPO" checkout -q "$HERE_BRANCH"
prs
run "$SCRIPT"
assert_rc 0 "ends with 0 on a merged current branch"
assert_kept "$HERE_BRANCH" "current branch" "the merged branch of the main working copy stays"
LINKED=feature/11-linked
topic "$LINKED" >/dev/null
merge_on_origin "$LINKED"
with_tree "$LINKED" 11
run env BASIC_ROOT="$TREES/11" "$SCRIPT"
assert_rc 0 "ends with 0 from a linked worktree"
assert_kept "$LINKED" "current branch" "the merged branch of the linked worktree that runs the script stays"
assert_kept "$HERE_BRANCH" "checked out in the main working copy" "the branch of the main working copy stays from a linked worktree too"
assert_dir "$TREES/11" "the worktree that runs the script stays"
cd "$TREES/11" || exit 1
run "$SCRIPT"
cd "$T_DIR" || exit 1
assert_kept "$LINKED" "current branch" "the worktree of the calling directory stays although BASIC_ROOT is elsewhere"
assert_dir "$TREES/11" "the calling directory still exists"
git -C "$REPO" checkout -q develop

echo "# Without the API only the ancestor rule applies"
PR_ONLY=feature/12-pr-only
topic "$PR_ONLY" >/dev/null
OTHER_ANCESTOR=feature/13-ancestor
topic "$OTHER_ANCESTOR" >/dev/null
merge_on_origin "$OTHER_ANCESTOR"
stub_api_init
run "$SCRIPT"
assert_rc 0 "an unreachable API is no failure"
assert_contains "$T_ERR" "only the ancestor rule applies" "says that the API was not available"
assert_kept "$PR_ONLY" "not merged" "no deletion on a guess"
assert_gone "$OTHER_ANCESTOR" "the ancestor rule still works"
assert_gone "$HERE_BRANCH" "the branch released from the main working copy goes on the next run"
assert_gone "$LINKED" "the branch of the released worktree goes on the next run"
assert_no_dir "$TREES/11" "the released worktree goes on the next run"

echo "# A worktree whose directory is gone no longer holds its branch"
STALE=feature/17-stale-tree
topic "$STALE" >/dev/null
merge_on_origin "$STALE"
with_tree "$STALE" 17
rm -rf "$TREES/17"
prs
run "$SCRIPT"
assert_rc 0 "ends with 0 with a stale worktree entry"
assert_gone "$STALE" "the branch of the vanished worktree is deleted"
assert_eq 0 "$(git -C "$REPO" worktree list --porcelain | grep -c '/17$')" "the stale worktree entry is pruned"

echo "# All pages count, an unreadable page counts as no answer"
PAGE2=feature/14-second-page
PAGE2_SHA=$(topic "$PAGE2")
FIFTY=$(jq -nc '[range(50) | {merged: true, head: {sha: "0000000000000000000000000000000000000000"}}]')
stub_api_init
stub_route GET "^$R/pulls\?state=closed&limit=50&page=1\$" 200 "$FIFTY"
run "$SCRIPT"
assert_contains "$T_ERR" "only the ancestor rule applies" "a failing second page is no partial answer"
assert_kept "$PAGE2" "not merged" "a failing second page deletes nothing"
stub_api_init
stub_route GET "^$R/pulls\?state=closed&limit=50&page=1\$" 200 "$FIFTY"
stub_route GET "^$R/pulls\?state=closed&limit=50&page=2\$" 200 "[{\"merged\":true,\"head\":{\"sha\":\"$PAGE2_SHA\"}}]"
run "$SCRIPT"
assert_rc 0 "a full first page leads to the next page"
assert_gone "$PAGE2" "the head of a merged PR on page 2 counts"
assert_eq 2 "$(requests_matching 'pulls\?state=closed')" "stops after the short page"
assert_eq 0 "$(requests_matching '^(POST|PATCH|PUT|DELETE)')" "the script changes nothing on the server"
assert_not_contains "$STUB_API_DIR/argv.log" "tidy-token-test" "token not in curl arguments"

echo "# A commit that lands during the run survives"
# A git in front of PATH: once, right before the first call containing the words $RACE_ON, the commit $RACE_SHA lands on
# $RACE_BRANCH, as if an agent committed in that instant. It runs after the branches were enumerated.
REAL_GIT=$(command -v git)
mkdir -p "$T_DIR/racebin"
cat >"$T_DIR/racebin/git" <<STUB
#!/bin/bash
case " \$* " in
*" \$RACE_ON "*)
	if [ ! -e "$T_DIR/race.done" ]; then
		: >"$T_DIR/race.done"
		"$REAL_GIT" -C "$REPO" update-ref "refs/heads/\$RACE_BRANCH" "\$RACE_SHA"
	fi
	;;
esac
exec "$REAL_GIT" "\$@"
STUB
chmod +x "$T_DIR/racebin/git"
# race <branch> <words>: the branch is the verified head of a merged PR when the run starts, then the commit lands.
race() {
	local tip
	tip=$(git -C "$REPO" rev-parse "refs/heads/$1")
	RACE_SHA=$(git -C "$REPO" commit-tree -p "$tip" -m 'landed during the run' "$tip^{tree}")
	rm -f "$T_DIR/race.done"
	prs "$tip"
	run env PATH="$T_DIR/racebin:$PATH" RACE_BRANCH="$1" RACE_SHA="$RACE_SHA" RACE_ON="$2" "$SCRIPT"
	assert_file "$T_DIR/race.done" "the commit landed during the run of $1"
	assert_eq "$RACE_SHA" "$(git -C "$REPO" rev-parse "refs/heads/$1")" "$1 survives with the commit"
}
AFTER_ENUM=feature/18-after-enumeration
topic "$AFTER_ENUM" >/dev/null
with_tree "$AFTER_ENUM" 18
race "$AFTER_ENUM" --untracked-files=normal
assert_rc 0 "a branch that moved after the enumeration is no failure"
assert_kept "$AFTER_ENUM" "its tip moved after the check" "a branch that advances after the enumeration stays"
assert_dir "$TREES/18" "its worktree stays"
BEFORE_REMOVAL=feature/19-before-removal
topic "$BEFORE_REMOVAL" >/dev/null
with_tree "$BEFORE_REMOVAL" 19
race "$BEFORE_REMOVAL" "worktree remove"
assert_rc 1 "a tip that moved after the last check fails the run"
assert_kept "$BEFORE_REMOVAL" "its tip is no longer the verified" "update-ref refuses a tip that moved during the worktree removal"
BEFORE_DELETE=feature/20-before-delete
topic "$BEFORE_DELETE" >/dev/null
race "$BEFORE_DELETE" "update-ref -d"
assert_rc 1 "a tip that moved right before the deletion fails the run"
assert_kept "$BEFORE_DELETE" "its tip is no longer the verified" "update-ref refuses a tip that moved right before the deletion"

echo "# Failures"
SYNC_RED=feature/15-sync-red
topic "$SYNC_RED" >/dev/null
merge_on_origin "$SYNC_RED"
advance after-sync-red
printf 'dirty\n' >>"$REPO/a.txt"
prs
run "$SCRIPT"
assert_rc 1 "a failing sync ends with a nonzero status"
assert_contains "$T_ERR" "uncommitted changes" "names the reason of the sync"
assert_gone "$SYNC_RED" "the clean-up still runs"
git -C "$REPO" checkout -q -- a.txt

run "$SCRIPT" --bogus
assert_rc 1 "an unknown option ends with a nonzero status"
assert_contains "$T_ERR" "Usage" "shows the usage"

git -C "$REPO" branch -q feature/16-fetch-red refs/remotes/origin/develop
git -C "$REPO" remote set-url origin "$T_DIR/missing.git"
before=$(state)
run "$SCRIPT"
assert_rc 1 "an unreachable origin ends with a nonzero status"
assert_contains "$T_ERR" "cannot be fetched" "names the reason"
assert_eq "$before" "$(state)" "nothing changes without a fetch"
git -C "$REPO" remote set-url origin "$ORIGIN"

finish
