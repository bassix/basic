#!/bin/bash
# basic · (#1883) the files a pull request changes, read from the Gitea API, so that a job does not fetch the base branch
# (and deepen the history) only to learn which paths the diff touches. Every scope step used to cost the Git host a
# `git fetch` of two tips with up to nine deepening rounds; the API answers from one `git diff` on the server.
# Usage: .gitea/scripts/changed-files.sh        NUL-separated paths on stdout (the new path and, for a rename, the old one too:
#                                                the same set as `git diff --name-only --no-renames <merge base> HEAD`)
# Environment: CI_PR_NUMBER (the pull request), GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL or GITHUB_SERVER_URL.
#              CI_SCOPE_API=false (repository variable of the same name) switches the API off without a commit.
# Exit: 0 only when the list is proven complete. Anything else exits 1 with the reason on stderr and prints nothing on stdout;
# the caller then falls back to fetch-base.sh and its own diff, exactly as before: an unreadable API never narrows a check.
# Complete means: every page answered 200 to its first request, every path is a plain JSON string (no escape sequence that this reader
# could mis-decode), and one number holds everywhere: the header X-Total-Count of each page, `changed_files` of the pull request before
# the first page and after the last one, and the count of different paths read. A number may be missing somewhere, but one must be there.
# In every other case a local diff is the list: the one of this script (local_diff below), or that of the caller after exit 1.
# Bound to the commit under test: the list is used only if the pull request's head.sha equals the commit this job checked out
# (`git rev-parse HEAD`; the checkout fetches ${GITHUB_SHA}) and head.sha, base.sha and merge_base are the same before the first page
# and after the last one. A rerun of an older run after a newer push, or a push between two pages, therefore falls back.
# Cost: two reads of the pull request per call, besides the pages (HTTP requests, not git operations).
# Large pull requests (#2317): the server computes the whole diff for every page, so 40 pages of a starter update took more than eight
# minutes. The list is therefore the local diff against the merge base the server named, and no further page is asked for, above
# CI_SCOPE_API_FILES changed files (default 300, six pages), after the first page that fails, contradicts a number, holds a path this
# reader cannot decode or holds fewer files than were asked for without completing the list, and once the pages have taken
# CI_SCOPE_API_SECONDS (default 30).
# In a shallow checkout that costs one fetch of that one commit (two trees are compared, no history is needed). The last line on
# stderr names the source and the reason.
# Needs curl, git, grep, sed, tr, wc; no jq and no python.
set -u

fail() {
	echo "changed-files: $1" >&2
	exit 1
}

[ "${CI_SCOPE_API:-}" != false ] || fail 'switched off (CI_SCOPE_API=false)'
pr=${CI_PR_NUMBER:-}
case "$pr" in '' | *[!0-9]*) fail 'no pull request number' ;; esac
[ -n "${GITHUB_TOKEN:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ] || fail 'no token or repository'
command -v curl >/dev/null 2>&1 || fail 'curl is not installed'
api=${GITHUB_API_URL:-}
[ -n "$api" ] || api="${GITHUB_SERVER_URL:-}/api/v1"
[ "$api" != /api/v1 ] || fail 'no API URL'
api=${api%/}

max_files=${CI_SCOPE_API_FILES:-300}
max_seconds=${CI_SCOPE_API_SECONDS:-30}
case "$max_files$max_seconds" in *[!0-9]*) fail 'CI_SCOPE_API_FILES and CI_SCOPE_API_SECONDS must be numbers' ;; esac

tmp=$(mktemp -d "${TMPDIR:-/tmp}/changed-files.XXXXXX") || fail 'no temporary directory'
trap 'rm -rf "$tmp"' EXIT
head=${CI_HEAD_SHA:-$(git rev-parse HEAD 2>/dev/null)}
[ -n "$head" ] || fail 'the commit of this job is unknown'

# local_diff <reason>: the list from the trees of the merge base and of this job's commit, instead of the pages. Only after the first
# snapshot, which proved that the pull request's head is this commit; the merge base is the one the server's own list is made from.
local_diff() {
	local base=${first##* } count problem
	[ "$(git rev-parse HEAD 2>/dev/null)" = "$head" ] || fail "$1; the work tree is not at the commit of this job"
	problem=$("$(dirname "$0")/fetch-commit.sh" "$base" 2>&1) || fail "$1; the merge base $problem"
	git diff --name-only --no-renames -z "$base" "$head" >"$tmp/list" 2>/dev/null || fail "$1; the diff $base..$head cannot be computed"
	[ -s "$tmp/list" ] || fail "$1; the diff $base..$head is empty"
	count=$(tr -cd '\0' <"$tmp/list" | wc -c | tr -d ' ')
	cat "$tmp/list"
	echo "changed-files: $count changed file(s) from the local diff against the merge base ($1)" >&2
	exit 0
}

# get <url> <header file> <body file> <retries>: HTTP status 200, otherwise $on_error with the reason. The token goes through a config on
# stdin, never an argument.
on_error=fail
get() {
	local code
	code=$(printf 'header = "Authorization: token %s"\n' "$GITHUB_TOKEN" |
		curl --silent --show-error --max-time 15 --retry "$4" --retry-delay 3 --retry-max-time 20 -K - -D "$2" -o "$3" -w '%{http_code}' "$1" 2>/dev/null) ||
		"$on_error" "the API cannot be reached (asked ${1#"$api"} of $api)"
	# on a failure name what was asked, never the token: the path, the repository, the pull request and whether a token was set
	[ "$code" = 200 ] || "$on_error" "the API answered HTTP $code (asked ${1#"$api"}; api=$api repository=$GITHUB_REPOSITORY pr=$pr token=set, ${#GITHUB_TOKEN} characters)"
}

# expect <number, or nothing when the server names none> <where>: every number the server names for the changed files has to be the same
# one, and small enough to read page by page
total=''
expect() {
	[ -n "$1" ] || return 0
	[ -n "$total" ] || total=$1
	[ "$1" = "$total" ] || local_diff "the server reports $total changed files and then $1 $2"
	[ "$total" -le "$max_files" ] || local_diff "$total changed files are more than the $max_files that are read page by page"
}

# snapshot: head.sha, base.sha and merge_base of the pull request, one line; all three must be present
snapshot() {
	local flat h b m
	get "$api/repos/$GITHUB_REPOSITORY/pulls/$pr" "$tmp/hdr" "$tmp/body" 1
	flat=$(tr -d '\r\n' <"$tmp/body")
	h=$(printf '%s' "$flat" | sed -n 's/.*"head" *: *{[^}]*"sha" *: *"\([0-9a-f]\{40,64\}\)".*/\1/p')
	b=$(printf '%s' "$flat" | sed -n 's/.*"base" *: *{[^}]*"sha" *: *"\([0-9a-f]\{40,64\}\)".*/\1/p')
	m=$(printf '%s' "$flat" | sed -n 's/.*"merge_base" *: *"\([0-9a-f]\{40,64\}\)".*/\1/p')
	[ -n "$h" ] && [ -n "$b" ] && [ -n "$m" ] || "$on_error" 'the pull request lacks head.sha, base.sha or merge_base'
	snap="$h $b $m"
	snap_head=$h
	snap_files=$(printf '%s' "$flat" | sed -n 's/.*"changed_files" *: *\([0-9][0-9]*\).*/\1/p')
}
snapshot
[ "$snap_head" = "$head" ] || fail "the pull request head ($snap_head) is not the commit of this job ($head): a newer push or a rerun of an older run"
first=$snap
on_error=local_diff
expect "$snap_files" 'for the pull request'

names="$tmp/names"
: >"$names"
: >"$tmp/new"
got=0
per_page=50 # asked for; a server with a lower limit of its own answers short pages, and then the local diff is the list
page=1
while :; do
	[ "$SECONDS" -lt "$max_seconds" ] || local_diff "the API needed more than $max_seconds s for $((page - 1)) page(s)"
	# no retry: the first page that fails ends the paging
	get "$api/repos/$GITHUB_REPOSITORY/pulls/$pr/files?limit=$per_page&page=$page" "$tmp/hdr" "$tmp/body" 0
	flat=$(tr -d '\r\n' <"$tmp/body")
	expect "$(sed -n 's/^[Xx]-[Tt]otal-[Cc]ount: *\([0-9][0-9]*\).*/\1/p' "$tmp/hdr" | tail -n 1)" "on page $page"
	[ -n "$total" ] || local_diff 'the server reports no total, so the list cannot be proven complete'
	all=$(printf '%s' "$flat" | grep -o '"filename" *: *"' | wc -l | tr -d ' ')
	plain=$(printf '%s' "$flat" | grep -oE '"filename" *: *"[^"\\]*"' | wc -l | tr -d ' ')
	[ "$all" = "$plain" ] || local_diff 'a path contains an escape sequence'
	# a rename lists the old path too (the local diff runs without rename detection and names both)
	allp=$(printf '%s' "$flat" | grep -o '"previous_filename" *: *"' | wc -l | tr -d ' ')
	plainp=$(printf '%s' "$flat" | grep -oE '"previous_filename" *: *"[^"\\]*"' | wc -l | tr -d ' ')
	[ "$allp" = "$plainp" ] || local_diff 'a previous path contains an escape sequence'
	printf '%s' "$flat" | grep -oE '"filename" *: *"[^"\\]*"' >>"$tmp/new"
	printf '%s' "$flat" | grep -oE '"(previous_)?filename" *: *"[^"\\]*"' | sed -E 's/^"[a-z_]+" *: *"//; s/"$//' | grep -v '^$' >>"$names"
	got=$((got + all))
	# a page that comes twice adds up to the right number in the end and still hides files
	different=$(LC_ALL=C sort -u "$tmp/new" | wc -l | tr -d ' ')
	[ "$different" = "$got" ] || local_diff "page $page repeats a path: $different different paths in $got entries"
	[ "$got" -lt "$total" ] || break
	[ "$all" -ge "$per_page" ] || local_diff "page $page is incomplete: read $got of $total changed files"
	page=$((page + 1))
done
snapshot
[ "$snap" = "$first" ] || fail 'the pull request changed while its files were read'
expect "$snap_files" 'for the pull request after the last page'
[ "$got" = "$total" ] || local_diff "read $got of $total changed files"
[ "$got" -gt 0 ] || fail 'the pull request lists no changed file'
while IFS= read -r name; do printf '%s\0' "$name"; done <"$names"
echo "changed-files: $got changed file(s) from the Gitea API" >&2
