#!/bin/bash
# Tidies the local repository after a merge, the last step of every merge (#384): prunes remote-tracking refs,
# fast-forwards develop and main (bin/sync.sh), removes the clean worktree of a finished branch and deletes every local
# branch that is verifiably merged: its tip is the head of a merged PR, or an ancestor of origin/main or origin/develop.
# Usage: bin/git-tidy.sh [--dry-run]   (changes nothing, not even a fetch: it reports from the refs as they are).
# Kept and named with the reason: unmerged branches, the current branch (of BASIC_ROOT and of the calling directory),
# main, develop, the branch of the main working copy, dirty worktrees (untracked files git does not ignore count; the
# ignored .env link and node_modules do not), detached worktrees, and the worktree of a branch without a commit of its
# own, because an agent may be starting in it. Nothing changes on the server. Without the Gitea API only the ancestor
# rule applies. Exit 1 if a sync or a removal failed; a kept branch is not a failure.
set -u
. "$(dirname "$0")/lib/common.sh"
require_cmd git

DRY_RUN=0
case "${1:-}" in
'') ;;
--dry-run) DRY_RUN=1 ;;
*) die "Usage: bin/git-tidy.sh [--dry-run]" ;;
esac
FAILED=0
DEVELOP=refs/remotes/origin/develop
MAIN=refs/remotes/origin/main

# merged_heads prints the head SHA of every merged PR. An unreadable page fails the whole list: no decision on a guess.
merged_heads() {
	local repo page=1 chunk
	repo=$(gitea_repo_path)
	while :; do
		chunk=$(gitea_api GET "$repo/pulls?state=closed&limit=50&page=$page" 2>/dev/null) || return 1
		printf '%s' "$chunk" | jq -r '.[] | select(.merged == true) | .head.sha // empty' 2>/dev/null || return 1
		[ "$(printf '%s' "$chunk" | jq length)" -ge 50 ] || return 0
		page=$((page + 1))
	done
}

is_merged_pr_head() {
	printf '%s\n' "$MERGED_HEADS" | grep -qxF -- "$1"
}

is_ancestor() {
	git -C "$BASIC_ROOT" merge-base --is-ancestor "$1" "$DEVELOP" 2>/dev/null ||
		git -C "$BASIC_ROOT" merge-base --is-ancestor "$1" "$MAIN" 2>/dev/null
}

# has_no_own_commit <sha>: a merged branch ends up beside the first-parent line of its base (squash or merge commit), so
# a tip on that line was only created there. It is an ancestor, but nobody finished anything on it.
has_no_own_commit() {
	git -C "$BASIC_ROOT" rev-list --first-parent --ignore-missing "$DEVELOP" "$MAIN" 2>/dev/null | grep -qxF -- "$1"
}

# worktree_of <ref> prints the worktree that has the branch checked out (empty if none).
worktree_of() {
	git -C "$BASIC_ROOT" worktree list --porcelain | awk -v ref="$1" '
		$1 == "worktree" { sub(/^worktree /, ""); path = $0 }
		$1 == "branch" && $2 == ref { print path; exit }'
}

# keep_reason <branch> <sha> <worktree> prints why the branch stays; no output means it goes.
keep_reason() {
	local branch=$1 sha=$2 tree=$3 changes
	case "$branch" in main | develop)
		printf 'long-lived branch'
		return 0
		;;
	esac
	if [ "refs/heads/$branch" = "$CURRENT" ] || [ "refs/heads/$branch" = "$HERE" ]; then
		printf 'current branch'
		return 0
	fi
	if [ "$tree" = "$MAIN_TREE" ]; then
		printf 'checked out in the main working copy'
		return 0
	fi
	if ! is_merged_pr_head "$sha"; then
		if ! is_ancestor "$sha"; then
			printf 'not merged'
			return 0
		fi
		if [ -n "$tree" ] && has_no_own_commit "$sha"; then
			printf 'no commit of its own yet, an agent may be starting in worktree %s' "$tree"
			return 0
		fi
	fi
	[ -n "$tree" ] || return 0
	# --no-optional-locks: reading the state must not write the index of a worktree an agent may be using
	if ! changes=$(git --no-optional-locks -C "$tree" status --porcelain --untracked-files=normal 2>&1); then
		printf 'worktree %s is not readable' "$tree"
	elif [ -n "$changes" ]; then
		printf 'worktree %s is dirty' "$tree"
	fi
}

# remove_branch <branch> <worktree or empty> <verified sha> is bound to the SHA the decision rests on: a commit that
# landed since the check keeps branch and worktree, and update-ref refuses if the tip moves after this check. Without
# --force git refuses a worktree that changed since the check. update-ref leaves the config section, unlike git branch.
remove_branch() {
	local branch=$1 tree=$2 sha=$3 ref="refs/heads/$1"
	if [ "$(git -C "$BASIC_ROOT" rev-parse -q --verify "$ref")" != "$sha" ]; then
		info "keep    $branch: its tip moved after the check"
		return 0
	fi
	if [ -n "$tree" ]; then
		if ! git -C "$BASIC_ROOT" worktree remove "$tree"; then
			info "keep    $branch: worktree $tree cannot be removed"
			FAILED=1
			return 0
		fi
		info "removed worktree $tree"
	fi
	if git -C "$BASIC_ROOT" update-ref -d "$ref" "$sha"; then
		git -C "$BASIC_ROOT" config --remove-section "branch.$branch" 2>/dev/null
		info "deleted $branch"
	else
		info "keep    $branch: its tip is no longer the verified $sha"
		FAILED=1
	fi
}

if [ "$DRY_RUN" = 1 ]; then
	info "Dry run: nothing changes and nothing is fetched, the answers rest on the refs of the last fetch"
else
	git -C "$BASIC_ROOT" fetch -q --prune origin || die "origin cannot be fetched; nothing changed"
	"$(dirname "$0")/sync.sh" develop || FAILED=1
	"$(dirname "$0")/sync.sh" main || FAILED=1
	git -C "$BASIC_ROOT" worktree prune
fi

if ! MERGED_HEADS=$(merged_heads); then
	MERGED_HEADS=''
	info "Warning: the merged PRs cannot be read from Gitea; only the ancestor rule applies, squash-merged branches stay"
fi
MAIN_TREE=$(git -C "$BASIC_ROOT" worktree list --porcelain | sed -n '1s/^worktree //p')
CURRENT=$(git -C "$BASIC_ROOT" symbolic-ref -q HEAD)
HERE=''
same_repository "$PWD" && HERE=$(git symbolic-ref -q HEAD)

refs=$(git -C "$BASIC_ROOT" for-each-ref --format='%(objectname) %(refname)' refs/heads/)
while read -r sha ref; do
	[ -n "$ref" ] || continue
	branch=${ref#refs/heads/}
	tree=$(worktree_of "$ref")
	reason=$(keep_reason "$branch" "$sha" "$tree")
	if [ -n "$reason" ]; then
		info "keep    $branch: $reason"
	elif [ "$DRY_RUN" = 1 ]; then
		info "would delete $branch${tree:+ and remove its worktree $tree}"
	else
		remove_branch "$branch" "$tree" "$sha"
	fi
done <<<"$refs"

# A detached worktree has no branch in the list above; it stays and is named as well.
git -C "$BASIC_ROOT" worktree list --porcelain | awk '
	$1 == "worktree" { sub(/^worktree /, ""); path = $0 }
	$1 == "detached" { print path }' | while IFS= read -r tree; do
	info "keep    worktree $tree: detached HEAD"
done

[ "$FAILED" = 0 ] || die "Tidy incomplete, see the messages above"
