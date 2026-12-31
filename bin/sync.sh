#!/bin/bash
# Fast-forwards the local branch to origin/<branch> after a merge (plan/00-way-of-working.md, Git Flow).
# Usage: bin/sync.sh [branch]   (default develop). Exit 1 if the branch cannot be made equal to origin/<branch>.
# Works from any linked worktree: the worktree that has <branch> checked out is moved by fast-forward, and only with
# a clean tree; without a checkout only the branch ref moves. Local-only commits and local changes are never discarded.
set -u
. "$(dirname "$0")/lib/common.sh"
require_cmd git
BRANCH=${1:-develop}
# refresh_stack <tree> <old> <new>: a running local stack follows the pulled range (#1186); a failed refresh is reported, never fatal
refresh_stack() { "$(dirname "$0")/stack-refresh.sh" "$@" || true; }
git -C "$BASIC_ROOT" fetch -q origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" || die "origin/$BRANCH cannot be fetched"
remote_sha=$(git -C "$BASIC_ROOT" rev-parse "refs/remotes/origin/$BRANCH") || die "origin/$BRANCH not readable"
remote=${remote_sha:0:7}
# classify <local-sha> fails with a message unless the local branch is equal to or behind origin/<branch>
classify() {
	[ "$1" = "$remote_sha" ] && return 0
	if git -C "$BASIC_ROOT" merge-base --is-ancestor "$remote_sha" "$1"; then
		die "Local $BRANCH is ahead of origin/$BRANCH with commits that are not on origin (Git Flow: no local commits on $BRANCH); nothing changed"
	fi
	git -C "$BASIC_ROOT" merge-base --is-ancestor "$1" "$remote_sha" ||
		die "Local $BRANCH has diverged from origin/$BRANCH; resolve manually (Git Flow: no local commits on $BRANCH)"
}
# worktree that has the branch checked out (empty if none)
tree=$(git -C "$BASIC_ROOT" worktree list --porcelain | awk -v ref="refs/heads/$BRANCH" '
	$1 == "worktree" { sub(/^worktree /, ""); path = $0 }
	$1 == "branch" && $2 == ref { print path; exit }')
if [ -n "$tree" ]; then
	before=$(git -C "$tree" rev-parse HEAD)
	classify "$before"
	[ -z "$(git -C "$tree" status --porcelain --untracked-files=no)" ] ||
		die "Working copy $tree has uncommitted changes; commit or stash them before syncing $BRANCH"
	git -C "$tree" merge -q --ff-only "$remote_sha" || die "Fast-forward of $BRANCH in $tree failed"
	[ "$(git -C "$tree" rev-parse HEAD)" = "$remote_sha" ] || die "$BRANCH in $tree is not equal to origin/$BRANCH after the sync"
	info "Working copy fast-forwarded: $BRANCH = origin/$BRANCH ($remote) in $tree"
	graphify_ensure "$tree"
	refresh_stack "$tree" "$before" "$remote_sha"
elif local_sha=$(git -C "$BASIC_ROOT" rev-parse -q --verify "refs/heads/$BRANCH"); then
	classify "$local_sha"
	git -C "$BASIC_ROOT" update-ref -m "sync: fast-forward to origin/$BRANCH" "refs/heads/$BRANCH" "$remote_sha" "$local_sha" ||
		die "Branch $BRANCH could not be updated"
	info "Local $BRANCH updated to $remote (not checked out anywhere)"
else
	info "No local branch $BRANCH; nothing to sync"
fi
