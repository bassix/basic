#!/bin/sh
# basic · (#1741) history for the jobs that need it. Every CI job checks out one commit (`git fetch --depth 1`), so a job that
# compares with the base branch or reads history fetches exactly that, here, and nothing else.
# Usage: .gitea/scripts/fetch-base.sh <base-branch>   the base branch tip as refs/remotes/origin/<base> plus enough history of
#                                                     HEAD and the base for `git merge-base` and for the range origin/<base>..HEAD
#        .gitea/scripts/fetch-base.sh --history <dir> [<base>] every branch and tag, commits and trees but no file contents, into a separate
#                                                     bare repository <dir>: the private-file check of the secrets scan (`git log --all`)
#                                                     reads all history on every pull request without a full clone (#1741)
#        .gitea/scripts/fetch-base.sh --full          the whole history (schedule, manual runs, build-outs); no-op when complete
# A repository that is not shallow (a developer's clone) only fetches the base branch, as before.
# Shallow: both tips are fetched to a depth of 50 and refetched with the depth doubled (`--depth`, which counts from the tips;
# `--deepen` leaves a tip alone that did not move) in a bounded loop, at most 9 times, until a merge base exists and no commit
# reachable from either tip and not from the merge base is a shallow boundary (a boundary commit looks like a root commit, and
# history behind it could hold a closer common ancestor). FETCH_BASE_DEPTH and FETCH_BASE_ROUNDS are test hooks. It fails
# loudly (exit 1) if that never happens. Each fetch is repeated up to three times (a transport error is no reason to fail).
# The server must allow a fetch by commit id: Gitea's upload-pack does (protocol v2 and the PR head commits are reachable).
set -u
mode=${1:-}
[ -n "$mode" ] || { echo "usage: fetch-base.sh <base-branch>|--full" >&2; exit 2; }
shallow_file=$(git rev-parse --git-path shallow) || exit 1

git remote get-url origin >/dev/null 2>&1 || { echo "fetch-base: this repository has no remote origin" >&2; exit 1; }

# Only a transport error is repeated (three attempts); an authentication or a missing-ref error cannot go away.
transport='Could not resolve|Connection (timed out|refused|reset)|Failed to connect|Operation timed out|RPC failed|early EOF|unexpected disconnect|hung up unexpectedly|returned error: 5[0-9][0-9]|SSL|GnuTLS|Empty reply'
fetch() {
	attempt=1
	while :; do
		if err=$(git -c http.maxRequests=1 -c gc.auto=0 -c maintenance.auto=false fetch --quiet --no-tags "$@" 2>&1); then
			# a server that does not know filters sends everything and only warns: that is more than asked, so fail loudly
			case "$err" in *"filtering not recognized"*) printf '%s\n' "$err" >&2; return 1 ;; esac
			return 0
		fi
		printf '%s\n' "$err" >&2
		if [ "$attempt" -ge 3 ] || ! printf '%s\n' "$err" | grep -Eq "$transport"; then return 1; fi
		# 10 s per attempt plus 0 to 9 s of random jitter (#1883): a slow Git host does not get every job's retry in the same second
		jitter=$(od -An -N1 -tu1 /dev/urandom 2>/dev/null | tr -d ' \n')
		pause=$((10 * attempt + ${jitter:-0} % 10))
		echo "fetch-base: transport error, attempt $attempt; retrying in $pause seconds" >&2
		sleep "$pause"
		attempt=$((attempt + 1))
	done
}

if [ "$mode" = --history ]; then
	dir=${2:-}
	[ -n "$dir" ] || { echo "usage: fetch-base.sh --history <dir>" >&2; exit 2; }
	url=$(git remote get-url origin) || exit 1
	run_head=$(git rev-parse HEAD) || exit 1
	rm -rf "$dir"
	git init --quiet --bare "$dir" && git --git-dir="$dir" remote add origin "$url" || exit 1
	(
		GIT_DIR=$dir
		export GIT_DIR
		# the run commit gets a ref of its own: `git log --all` walks refs only, and the commit may live under a pull request ref
		fetch --filter=blob:none origin '+refs/heads/*:refs/remotes/origin/*' '+refs/tags/*:refs/tags/*' "+$run_head:refs/run/head"
	) || { echo "fetch-base: the history of all branches and tags cannot be fetched without file contents (does the server allow filters?)" >&2; exit 1; }
	# an empty store would make the private-file check pass vacuously: it must hold the run's own commit and the base branch
	git --git-dir="$dir" cat-file -e "$run_head^{commit}" 2>/dev/null || { echo "fetch-base: the history store lacks the run commit $run_head" >&2; exit 1; }
	[ -z "${3:-}" ] || git --git-dir="$dir" rev-parse --verify --quiet "refs/remotes/origin/$3^{commit}" >/dev/null ||
		{ echo "fetch-base: the history store lacks origin/$3" >&2; exit 1; }
	exit 0
fi

if [ "$mode" = --full ]; then
	[ -s "$shallow_file" ] || exit 0
	fetch --unshallow origin '+refs/heads/*:refs/remotes/origin/*' '+refs/tags/*:refs/tags/*' || { echo "fetch-base: the full history cannot be fetched" >&2; exit 1; }
	exit 0
fi

base=$mode
ref="refs/remotes/origin/$base"
spec="+refs/heads/$base:$ref"
if [ ! -s "$shallow_file" ]; then
	fetch origin "$spec" || { echo "fetch-base: origin/$base cannot be fetched" >&2; exit 1; }
	exit 0
fi

head=$(git rev-parse HEAD) || exit 1
# The merge base is trusted only when the ancestry of both tips down to it is complete: no shallow boundary among the commits
# reachable from the base tip or from HEAD and not from the merge base. A boundary there means history that could still hold
# a closer common ancestor (a merge of an old branch can make a far older commit look like the merge base). This also covers
# the pull request range origin/<base>..HEAD, which lies inside that set.
complete() {
	mbs=$(git merge-base --all "$ref" "$head" 2>/dev/null) || return 1
	[ -n "$mbs" ] || return 1
	[ -s "$shallow_file" ] || return 0
	not=''
	for mb in $mbs; do not="$not ^$mb"; done
	# shellcheck disable=SC2086
	between=$(git rev-list "$ref" "$head" $not) || return 1
	! printf '%s\n' "$between" | grep -qFxf "$shallow_file"
}

depth=${FETCH_BASE_DEPTH:-50}
rounds=${FETCH_BASE_ROUNDS:-9}
# Both tips are fetched without a local ref as the destination: Git does not deepen a tracking ref that is already current.
fetch --depth "$depth" origin "refs/heads/$base" "$head" || { echo "fetch-base: origin/$base cannot be fetched" >&2; exit 1; }
basesha=$(git rev-parse --verify "FETCH_HEAD^{commit}") && git update-ref "$ref" "$basesha" || { echo "fetch-base: origin/$base is unreadable" >&2; exit 1; }
round=0
while ! complete; do
	round=$((round + 1))
	if [ "$round" -gt "$rounds" ]; then
		echo "fetch-base: no merge base of origin/$base and $head after $rounds deepening rounds; failing" >&2
		exit 1
	fi
	depth=$((depth * 2))
	fetch --depth "$depth" origin "$basesha" "$head" || { echo "fetch-base: deepening to $depth commits failed" >&2; exit 1; }
done
echo "fetch-base: origin/$base and HEAD share a merge base after $round deepening round(s)"
