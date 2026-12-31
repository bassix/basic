#!/bin/bash
# basic · makes one commit available for a comparison of two trees, without any history (#2317, #2611).
# Usage: .gitea/scripts/fetch-commit.sh <full sha>        exit 0: the commit is there; 1: the reason is on stderr
# A complete clone never fetches here: --depth would cut its history, and a commit it lacks is not part of it.
set -u
sha=${1:-}
printf '%s' "$sha" | grep -qE '^[0-9a-f]{40,64}$' || {
	echo "'$sha' is no commit id" >&2
	exit 1
}
! git cat-file -e "$sha^{commit}" 2>/dev/null || exit 0
[ "$(git rev-parse --is-shallow-repository 2>/dev/null)" = true ] || {
	echo "$sha is not in this clone" >&2
	exit 1
}
# a server that sends nothing for 30 s ends the attempt
export GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=30
git -c http.maxRequests=1 -c gc.auto=0 -c maintenance.auto=false fetch --quiet --no-tags --depth 1 origin "$sha" >/dev/null 2>&1 || {
	echo "$sha cannot be fetched" >&2
	exit 1
}
