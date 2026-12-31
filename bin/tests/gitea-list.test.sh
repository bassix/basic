#!/bin/bash
# Tests for gitea_list in bin/lib/common.sh: paging ends on a paginated endpoint and on one that ignores limit and page
# (Gitea issue comments return every entry on every page), and never loops (#598).
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/common.sh"

# No Gitea is configured: every call says so and stops, nothing is asked of a server built into the script (#1997).
BASIC_ROOT="$T_DIR" run env -u GITEA_URL BASIC_ROOT="$T_DIR" GITEA_TOKEN=synthetic-canary bash -c ". '$T_ROOT/bin/lib/common.sh'; gitea_api GET /user; echo reached"
assert_rc 1 "gitea_api stops without GITEA_URL"
assert_contains "$T_ERR" "GITEA_URL is empty" "the message names the missing setting"
assert_not_contains "$T_OUT" reached "the caller does not go on"

CALLS="$T_DIR/calls"

# gitea_api stub: MODE paged serves TOTAL entries 50 per page; MODE all returns all TOTAL entries for every page.
# More than 10 calls count as an endless loop.
gitea_api() {
	local page n start end
	printf '%s\n' "$2" >>"$CALLS"
	[ "$(wc -l <"$CALLS")" -le 10 ] || { printf 'loop\n' >&2; return 1; }
	if [ "$MODE" = raw ]; then
		# TOTAL full pages, then the answer RAW
		[ "$(wc -l <"$CALLS")" -gt "$TOTAL" ] || { jq -n -c --arg p "$2" '[range(50) | {id: "\($p) \(.)"}]'; return 0; }
		printf '%s' "$RAW"
		return 0
	fi
	page=$(printf '%s' "$2" | sed -n 's/.*page=\([0-9]*\).*/\1/p')
	if [ "$MODE" = all ]; then
		start=1 end=$TOTAL
	else
		start=$(((page - 1) * 50 + 1)) end=$((page * 50))
		[ "$end" -le "$TOTAL" ] || end=$TOTAL
	fi
	n=$((end - start + 1))
	[ "$n" -gt 0 ] || { printf '[]'; return 0; }
	jq -n -c --argjson s "$start" --argjson e "$end" '[range($s; $e + 1) | {id: .}]'
}

list_case() {
	local name=$1 mode=$2 total=$3 want=$4 calls=$5 got
	: >"$CALLS"
	got=$(MODE=$mode TOTAL=$total gitea_list /repos/x/y/issues/1/comments | jq 'length')
	assert_eq "$want" "$got" "$name: entries"
	assert_eq "$calls" "$(wc -l <"$CALLS" | tr -d ' ')" "$name: requests"
	got=$(MODE=$mode TOTAL=$total gitea_list /repos/x/y/issues/1/comments | jq '[.[].id] | unique | length')
	assert_eq "$want" "$got" "$name: no duplicates"
}

list_case "paginated, 120 entries" paged 120 120 3
list_case "paginated, exactly 100 entries" paged 100 100 3
list_case "paginated, empty" paged 0 0 1
list_case "ignores paging, 183 entries" all 183 183 1
list_case "ignores paging, exactly 50 entries" all 50 50 2
list_case "ignores paging, 7 entries" all 7 7 1

: >"$CALLS"
MODE=paged TOTAL=10 gitea_list '/repos/x/y/pulls?state=open' >/dev/null
assert_contains "$CALLS" '/repos/x/y/pulls?state=open&limit=50&page=1' "query string keeps its separator"

# "Nothing" lets something pass for many callers, so an answer that is no list is an error on every page and never an empty list (#2611).
for pages in 0 1; do
	for RAW in '' ' ' null '{}' '{"message":"x"}' '"text"' '[] []' '[{"id":1}' ; do
		: >"$CALLS"
		MODE=raw TOTAL=$pages run gitea_list /repos/x/y/actions/variables
		assert_eq 1 "$T_RC" "after $pages full page(s) the answer '$RAW' is an error"
		assert_eq '' "$(cat "$T_OUT")" 'and prints no list'
		assert_eq $((pages + 1)) "$(wc -l <"$CALLS" | tr -d ' ')" 'and ends the paging'
	done
done
assert_contains "$T_ERR" 'the answer for /repos/x/y/actions/variables (page 2) is no list' 'the message names the address and the page'

finish
