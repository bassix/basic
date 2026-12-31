#!/bin/bash
# Release assignment uses the shared pagination helpers with a fake gitea_api and a real history; no network.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR/repo" GITEA_ENV_ONLY=1 GITEA_OWNER=test GITEA_REPO=basic
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
mkdir -p "$BASIC_ROOT/bin/lib"
cp "$T_ROOT/bin/release-assign.sh" "$BASIC_ROOT/bin/"
cp "$T_ROOT/bin/lib/common.sh" "$BASIC_ROOT/bin/lib/"
SCRIPT="$BASIC_ROOT/bin/release-assign.sh"
cat >>"$BASIC_ROOT/bin/lib/common.sh" <<'FAKE'
gitea_api() {
	printf '%s %s\n' "$1" "$2" >>"$BASIC_ROOT/api.calls"
	case "$1 $2" in
	'GET /repos/test/basic/milestones?state=all&limit=50&page=1') cat "$BASIC_ROOT/milestones.json" ;;
	'GET /repos/test/basic/issues?state=closed&type=issues&limit=50&page=1')
		[ "${FAKE_READ_FAIL:-0}" != 1 ] || return 1
		cat "$BASIC_ROOT/issues.json" ;;
	'GET /repos/test/basic/issues?state=closed&type=issues&limit=50&page=2') cat "$BASIC_ROOT/page2.json" ;;
	PATCH*)
		[ "${FAKE_PATCH_FAIL:-0}" != 1 ] || return 1
		jq -c --arg path "$2" '{path: $path, body: .}' "$3" >>"$BASIC_ROOT/patches.jsonl"
		printf '{}\n' ;;
	*) return 1 ;;
	esac
}
FAKE

g() { git -C "$BASIC_ROOT" "$@"; }
# at <epoch> <git arguments>: a commit, merge or tag with this date
at() {
	local when=$1
	shift
	GIT_AUTHOR_DATE="@$when +0000" GIT_COMMITTER_DATE="@$when +0000" git -C "$BASIC_ROOT" "$@"
}
CUT_TIME=1795046400 # 2026-11-19T00:00:00Z
# The last release v3.1.1 was cut at CUT_TIME and tagged two hours later. One commit follows; the release is cut there, at noon.
g init -q -b develop
at $((CUT_TIME - 86400)) commit -q --allow-empty -m 'feat: start (#1)'
at $((CUT_TIME - 86400)) tag -a -m x v3.1.0
at "$CUT_TIME" commit -q --allow-empty -m 'feat: the cut (#2)'
at $((CUT_TIME + 7200)) tag -a -m x v3.1.1
at $((CUT_TIME + 43200)) commit -q --allow-empty -m 'feat: completed (#3) (#70)'
at $((CUT_TIME + 86400)) tag -a -m x v3.2.0-test.1
CUT=$(g rev-parse HEAD)
# A newer stable release that this branch does not hold, on a commit after the cut: it is not the last release of this branch.
g switch -q --detach
at $((CUT_TIME + 90000)) commit -q --allow-empty -m 'fix: elsewhere (#60)'
at $((CUT_TIME + 93600)) tag -a -m x v3.1.9
g switch -q develop
reset_fixture() {
	: >"$BASIC_ROOT/api.calls"
	: >"$BASIC_ROOT/patches.jsonl"
	g update-ref refs/remotes/origin/develop "$CUT"
	printf '[{"id":39,"title":"v3.2.0"}]' >"$BASIC_ROOT/milestones.json"
	cat >"$BASIC_ROOT/issues.json" <<'JSON'
[
  {"number":1,"title":"Old issue","state":"closed","closed_at":"2026-11-18T23:59:59Z"},
  {"number":2,"title":"At the last cut","state":"closed","closed_at":"2026-11-19T00:00:00Z"},
  {"number":3,"title":"Completed feature","state":"closed","closed_at":"2026-11-19T01:00:00Z","milestone":{"id":1}},
  {"number":4,"title":"Still open","state":"open","closed_at":null},
  {"number":5,"title":"Pull request","state":"closed","closed_at":"2026-11-19T02:00:00Z","pull_request":{}},
  {"number":6,"title":"Already assigned","state":"closed","closed_at":"2026-11-19T02:00:00Z","milestone":{"id":39}},
  {"number":7,"title":"Offset before the cut","state":"closed","closed_at":"2026-11-19T00:30:00+01:00"},
  {"number":8,"title":"Offset after the cut","state":"closed","closed_at":"2026-11-18T23:30:00.123-01:00"},
  {"number":9,"title":"Fraction after the cut","state":"closed","closed_at":"2026-11-19T00:00:00.123Z"}
]
JSON
}

reset_fixture
for args in '' 'v3.2.1' 'v3.2.0 --unknown' 'v3.2.0 --apply extra' 'v3.2.0;id'; do
	# Deliberate word splitting to exercise the argument count.
	# shellcheck disable=SC2086
	run "$SCRIPT" $args
	assert_rc 1 "invalid arguments rejected: $args"
done
assert_eq '' "$(cat "$BASIC_ROOT/api.calls")" 'invalid inputs do not call the API'

run "$SCRIPT" v3.2.0
assert_rc 0 'default preview succeeds'
assert_contains "$T_ERR" "after v3.1.1 was cut (epoch $CUT_TIME)" 'the latest stable patch tag that this branch holds names the last release; a test tag and a newer tag elsewhere do not'
assert_eq "$(printf '#3\t"Completed feature"\n#6\t"Already assigned"\n#8\t"Offset after the cut"\n#9\t"Fraction after the cut"')" "$(cat "$T_OUT")" 'only issues closed after the last cut appear, also those closed before its tag; offsets and fractions are handled'
assert_not_contains "$BASIC_ROOT/api.calls" 'PATCH' 'preview is read-only'

run "$SCRIPT" v3.2.0 --apply
assert_rc 0 'explicit apply succeeds'
assert_eq '[{"path":"/repos/test/basic/issues/3","body":{"milestone":39}},{"path":"/repos/test/basic/issues/8","body":{"milestone":39}},{"path":"/repos/test/basic/issues/9","body":{"milestone":39}}]' \
	"$(jq -sc . "$BASIC_ROOT/patches.jsonl")" 'PATCH only differing milestones of selected issues'

reset_fixture
printf '[]' >"$BASIC_ROOT/issues.json"
run "$SCRIPT" v3.2.0 --apply
assert_rc 0 'empty selection is successful'
assert_not_contains "$BASIC_ROOT/api.calls" 'PATCH' 'empty selection changes nothing'

# two commits after the cut; #8 was closed before the cut, #10 after it
reset_fixture
jq '. + [{"number":10,"title":"After the cut","state":"closed","closed_at":"2026-11-19T13:00:00Z"},
	{"number":11,"title":"Accepted after the cut","state":"closed","closed_at":"2026-11-19T13:00:00Z"}]' "$BASIC_ROOT/issues.json" >"$T_DIR/more" && cat "$T_DIR/more" >"$BASIC_ROOT/issues.json"
g switch -q --detach "$CUT"
at $((CUT_TIME + 46800)) commit -q --allow-empty -m 'feat(admin): a list (#10) (#80)'
at $((CUT_TIME + 46900)) commit -q --allow-empty -m 'fix: a follow-up (#8) and #110 and #33'
g update-ref refs/remotes/origin/develop HEAD
g switch -q develop
run "$SCRIPT" v3.2.0 --apply
assert_rc 0 'commits after the cut are no error'
assert_eq '["/repos/test/basic/issues/3","/repos/test/basic/issues/8","/repos/test/basic/issues/9","/repos/test/basic/issues/11"]' "$(jq -sc 'map(.path)' "$BASIC_ROOT/patches.jsonl")" 'an issue closed by a later commit stays out; one closed before the cut or named by no later commit belongs to the release; #110 is not #11'
assert_contains "$T_ERR" 'later commit names them: #10' 'the issue that waits is named'
reset_fixture
g update-ref -d refs/remotes/origin/develop
run "$SCRIPT" v3.2.0 --apply
assert_rc 1 'an unknown develop aborts'
assert_not_contains "$BASIC_ROOT/api.calls" 'PATCH' 'no writes without the commits after the cut'

reset_fixture
cp "$BASIC_ROOT/issues.json" "$BASIC_ROOT/page2.json"
jq -n '[range(100;150) | {id:.,number:.,state:"closed",closed_at:"2026-11-18T00:00:00Z"}]' >"$BASIC_ROOT/issues.json"
run "$SCRIPT" v3.2.0
assert_rc 0 'paginated issues are read'
assert_contains "$T_OUT" '#3' 'issue from the second page is included'

reset_fixture
g tag -l 'v3.1.*' | while read -r tag; do g update-ref "refs/hidden/$tag" "$(g rev-parse "refs/tags/$tag")" && g tag -d "$tag" >/dev/null; done
run "$SCRIPT" v3.2.0 --apply
assert_rc 1 'missing stable tag aborts'
for tag in v3.1.0 v3.1.1; do g update-ref "refs/tags/$tag" "refs/hidden/$tag"; done
assert_not_contains "$BASIC_ROOT/api.calls" 'PATCH' 'no writes without a stable tag'
reset_fixture
printf '[]' >"$BASIC_ROOT/milestones.json"
run "$SCRIPT" v3.2.0 --apply
assert_rc 1 'missing target milestone aborts'
assert_not_contains "$BASIC_ROOT/api.calls" 'PATCH' 'missing milestone is never created implicitly'

reset_fixture
FAKE_READ_FAIL=1 run "$SCRIPT" v3.2.0 --apply
assert_rc 1 'issue read failure aborts'
assert_not_contains "$BASIC_ROOT/api.calls" 'PATCH' 'no writes after read failure'
FAKE_PATCH_FAIL=1 run "$SCRIPT" v3.2.0 --apply
assert_rc 1 'PATCH failure returns failure'
assert_not_contains "$T_ERR" 'Assigned' 'failed PATCH is never reported as assigned'

echo '# two releases: what is closed around the first tag is in exactly one of them'
export BASIC_ROOT="$T_DIR/repo"
reset_fixture
jq -n '[{id:39,title:"v3.2.0"},{id:40,title:"v3.3.0"},{id:41,title:"v3.2.1"}]' >"$BASIC_ROOT/milestones.json"
# state <file>: the issues with the milestones that the assignments so far have set
state() {
	jq --slurpfile set "$BASIC_ROOT/patches.jsonl" --slurpfile names "$BASIC_ROOT/milestones.json" '
		($set | map({key: (.path | split("/") | last), value: .body.milestone}) | from_entries) as $m
		| map(if $m[.number | tostring] then .milestone = ($names[0][] | select(.id == $m[.number | tostring] ) ) else . end)' "$1" >"$BASIC_ROOT/issues.json"
}
taken() { sed -n 's/^\(#[0-9]*\).*/\1/p' "$T_OUT" | tr '\n' ' '; }
stamp() { jq -rn --argjson t "$1" '$t | todate'; }
T1=$((CUT_TIME + 43200)) # the first cut is the commit "completed"
issue() { jq -nc --argjson n "$1" --arg at "$(stamp "$2")" --argjson m "${3:-null}" '{number:$n,title:"i\($n)",state:"closed",closed_at:$at,milestone:$m}'; }
g switch -q -C release/v3.2.0 "$CUT"
at $((T1 + 600)) commit -q --allow-empty -m 'chore(release): v3.2.0 (#90)'
g switch -q develop
at $((T1 + 1800)) commit -q --allow-empty -m 'feat: finished between cut and tag (#20) (#71)'
g update-ref refs/remotes/origin/develop HEAD
{
	issue 19 $((T1 - 60))
	issue 20 $((T1 + 1801))
	issue 3 $((T1 + 1))
} | jq -s . >"$T_DIR/before-tag"
state "$T_DIR/before-tag"
g switch -q release/v3.2.0
run "$SCRIPT" v3.2.0 --apply
assert_eq '#3 #19 ' "$(taken)" 'the first release takes what its cut holds'
assert_contains "$T_ERR" 'names them: #20' 'and leaves what a later commit finished'
# the release, one issue closed by hand after the assignment, a hotfix with its tag, and the back-merge
g switch -q -c main v3.1.1
at $((T1 + 3600)) merge -q --no-ff -m "Merge branch 'release/v3.2.0'" release/v3.2.0
at $((T1 + 3600)) tag -a -m x v3.2.0
at $((T1 + 90000)) commit -q --allow-empty -m 'fix: urgent (#22) (#72)'
at $((T1 + 90100)) tag -a -m x v3.2.1
g switch -q develop
at $((T1 + 50000)) commit -q --allow-empty -m 'feat: finished before the hotfix (#23) (#73)'
at $((T1 + 90200)) merge -q --no-ff -m "Merge branch 'main' into develop (#22)" main
at $((T1 + 99000)) commit -q --allow-empty -m 'fix: a follow-up (#19) (#22) (#74)'
g update-ref refs/remotes/origin/develop HEAD
{
	jq -c '.[]' "$T_DIR/before-tag"
	issue 21 $((T1 + 2400))
	issue 22 $((T1 + 90001)) '{"id":41,"title":"v3.2.1"}'
	issue 23 $((T1 + 50001))
} | jq -s . >"$T_DIR/after-tag"
state "$T_DIR/after-tag"
g switch -q -c release/v3.3.0
run "$SCRIPT" v3.3.0 --apply
assert_rc 0 'the second release is assigned'
assert_eq '#20 #21 #23 ' "$(taken)" 'it takes what the first left, what was closed by hand before the tag and what was closed before the hotfix tag; the issues of v3.2.0 and v3.2.1 stay'
finish
