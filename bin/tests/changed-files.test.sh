#!/bin/bash
# Test of .gitea/scripts/changed-files.sh (#1883): the changed paths of a pull request from the Gitea API, only when the list is
# proven complete, the local diff of a large pull request (#2317), and the scope scripts that use it. A curl stub answers from
# files; no network.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/.gitea/scripts/changed-files.sh"
STUB="$T_DIR/api"
mkdir -p "$T_DIR/bin" "$STUB"
cat >"$T_DIR/bin/curl" <<'SH'
#!/bin/bash
# curl stub: -D <headers> -o <body> -w <format> <url>; answers from $API_STUB (files-<page>.json, pr.json, total, total-<page>, code,
# code-<page>, code-pr, unreachable, unreachable-<page>). It counts every request and repeats one like curl does: after HTTP 408, 429, 500,
# 502, 503 or 504, as often as --retry says; `once` makes such an answer a single failure.
hdr='' body='' url='' retry=0
while [ $# -gt 0 ]; do
	case "$1" in
	-D) hdr=$2; shift ;;
	-o) body=$2; shift ;;
	--retry) retry=$2; shift ;;
	-w | --max-time | --retry-delay | --retry-max-time | -K) shift ;;
	--silent | --show-error) ;;
	*) url=$1 ;;
	esac
	shift
done
page=''
cat >/dev/null 2>&1 </dev/stdin || true
echo "$url" >>"$API_STUB/requests"
[ ! -e "$API_STUB/unreachable" ] || exit 7
if [ -e "$API_STUB/token-seen" ]; then :; fi
case "$url" in
*/files\?*)
	page=${url##*page=}
	f="$API_STUB/files-$page.json"
	[ -f "$f" ] || f="$API_STUB/files-empty.json"
	cp "$f" "$body"
	: >"$hdr"
	t="$API_STUB/total-$page"
	[ -f "$t" ] || t="$API_STUB/total"
	[ ! -s "$t" ] || printf 'X-Total-Count: %s\r\n' "$(cat "$t")" >"$hdr"
	[ ! -e "$API_STUB/unreachable-$page" ] || exit 7
	;;
*)
	n=$(($(cat "$API_STUB/pr-calls" 2>/dev/null || echo 0) + 1))
	echo "$n" >"$API_STUB/pr-calls"
	f="$API_STUB/pr.json"
	[ "$n" -lt 2 ] || [ ! -f "$API_STUB/pr-late.json" ] || f="$API_STUB/pr-late.json"
	cp "$f" "$body" 2>/dev/null || echo '{}' >"$body"
	: >"$hdr"
	;;
esac
code=$(cat "$API_STUB/code-${page:-pr}" 2>/dev/null || cat "$API_STUB/code" 2>/dev/null || printf 200)
while [ "$retry" -gt 0 ]; do
	case "$code" in 408 | 429 | 500 | 502 | 503 | 504) ;; *) break ;; esac
	retry=$((retry - 1))
	echo "$url" >>"$API_STUB/requests"
	[ ! -e "$API_STUB/once" ] || code=200
done
printf '%s' "$code"
SH
chmod +x "$T_DIR/bin/curl"
export API_STUB="$STUB"
HEAD_SHA=1111111111111111111111111111111111111111
BASE_SHA=2222222222222222222222222222222222222222
MB_SHA=3333333333333333333333333333333333333333
export GITHUB_TOKEN='api-canary-token' GITHUB_REPOSITORY=example/basic GITHUB_API_URL=https://gitea.invalid/api/v1 CI_PR_NUMBER=7

# pr_json <file> <head> <base> <merge base> [changed_files]: the pull request as Gitea answers it (compact, nested repository objects)
pr_json() {
	printf '{"number":7,"head":{"label":"x:feat","ref":"feat","sha":"%s","repo":{"id":1}},"base":{"label":"x:develop","ref":"develop","sha":"%s","repo":{"id":1}},"merge_base":"%s"%s}' "$2" "$3" "$4" "${5:+,\"changed_files\":$5}" >"$1"
}
reset_api() {
	rm -rf "$STUB"
	mkdir -p "$STUB"
	printf '[]' >"$STUB/files-empty.json"
	pr_json "$STUB/pr.json" "$HEAD_SHA" "$BASE_SHA" "$MB_SHA"
}
files_json() { # files_json <page> <name>…: one page in the shape of Gitea's changed-file list (compact)
	local page=$1 out='' n
	shift
	for n in "$@"; do out="$out${out:+,}{\"filename\":\"$n\",\"status\":\"modified\",\"additions\":1,\"deletions\":0,\"changes\":1}"; done
	printf '[%s]' "$out" >"$STUB/files-$page.json"
}
run_api() { # run_api [api switch] [PR number]: stdout is NUL separated; show it with newlines
	env -u GITHUB_SERVER_URL PATH="$T_DIR/bin:$PATH" CI_HEAD_SHA="$HEAD_SHA" \
		CI_SCOPE_API="${1:-true}" CI_PR_NUMBER="${2-7}" "$SCRIPT" >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
	tr '\0' '\n' <"$T_OUT" >"$T_DIR/names"
}

echo "# one page, total from the header"
reset_api
files_json 1 backend/src/A.php docs/x.md
printf 2 >"$STUB/total"
run_api
assert_rc 0 "complete list: exit 0"
assert_eq $'backend/src/A.php\ndocs/x.md' "$(cat "$T_DIR/names")" "paths are NUL separated on stdout"
assert_eq "1" "$(grep -c 'files?limit=50&page=1' "$STUB/requests")" "one request when the first page holds the total"
assert_contains "$T_ERR" '2 changed file(s) from the Gitea API' "the log names the source"
assert_not_contains "$T_ERR" 'api-canary-token' "the token is never printed"

echo "# several pages"
reset_api
files_json 1 $(seq -f 'a%g' 1 50)
files_json 2 b1
printf 51 >"$STUB/total"
run_api
assert_rc 0 "two pages: exit 0"
assert_eq "$(seq -f 'a%g' 1 50 && echo b1)" "$(cat "$T_DIR/names")" "paths of every page"

echo "# a rename lists the old path as well, like the local diff without rename detection"
reset_api
printf '[{"filename":"new/name.php","previous_filename":"old/name.php","status":"renamed"}]' >"$STUB/files-1.json"
printf 1 >"$STUB/total"
run_api
assert_rc 0 "rename: exit 0"
assert_eq $'new/name.php\nold/name.php' "$(cat "$T_DIR/names")" "new and old path"

echo "# indented JSON (a development Gitea) reads the same"
reset_api
printf '[\n  {\n    "filename": "a/b.php",\n    "status": "added"\n  }\n]\n' >"$STUB/files-1.json"
printf 1 >"$STUB/total"
run_api
assert_rc 0 "indented JSON: exit 0"
assert_eq "a/b.php" "$(cat "$T_DIR/names")" "indented JSON path"

echo "# total from the pull request when the header is missing"
reset_api
files_json 1 a1
pr_json "$STUB/pr.json" "$HEAD_SHA" "$BASE_SHA" "$MB_SHA" 1
run_api
assert_rc 0 "total from changed_files: exit 0"
pr_json "$STUB/pr.json" "$HEAD_SHA" "$BASE_SHA" "$MB_SHA" 2
run_api
assert_rc 1 "fewer paths than changed_files: exit 1"
assert_eq "" "$(cat "$T_OUT")" "nothing on stdout when it fails"

echo "# bound to the commit under test (head.sha, base.sha, merge_base before the first and after the last page)"
bound_case() { # bound_case <label> <reason>: the files and total are fine; the prepared pull request answers decide
	run_api
	assert_rc 1 "$1: exit 1"
	assert_contains "$T_ERR" "$2" "$1: the reason says so"
	assert_eq "" "$(cat "$T_OUT")" "$1: nothing on stdout"
}
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
pr_json "$STUB/pr.json" 4444444444444444444444444444444444444444 "$BASE_SHA" "$MB_SHA"
bound_case "a head that is not the commit of the job" 'is not the commit of this job'
assert_eq "0" "$(grep -c 'files?' "$STUB/requests" || true)" "no page is read for a foreign head"
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
pr_json "$STUB/pr-late.json" 4444444444444444444444444444444444444444 "$BASE_SHA" "$MB_SHA"
bound_case "a head that changes during the read" 'changed while its files were read'
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
pr_json "$STUB/pr-late.json" "$HEAD_SHA" 5555555555555555555555555555555555555555 "$MB_SHA"
bound_case "a base that changes during the read" 'changed while its files were read'
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
pr_json "$STUB/pr-late.json" "$HEAD_SHA" "$BASE_SHA" 5555555555555555555555555555555555555555
bound_case "a merge base that changes during the read" 'changed while its files were read'
for missing in head base merge_base; do
	reset_api
	files_json 1 a1
	printf 1 >"$STUB/total"
	case "$missing" in
	head) printf '{"base":{"sha":"%s"},"merge_base":"%s"}' "$BASE_SHA" "$MB_SHA" >"$STUB/pr.json" ;;
	base) printf '{"head":{"sha":"%s"},"merge_base":"%s"}' "$HEAD_SHA" "$MB_SHA" >"$STUB/pr.json" ;;
	merge_base) printf '{"head":{"sha":"%s"},"base":{"sha":"%s"}}' "$HEAD_SHA" "$BASE_SHA" >"$STUB/pr.json" ;;
	esac
	bound_case "a pull request without $missing" 'lacks head.sha, base.sha or merge_base'
done
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
run_api
assert_rc 0 "bound list: exit 0"
assert_eq "2" "$(cat "$STUB/pr-calls")" "the pull request is read twice (before and after the pages)"

echo "# never a guess"
reset_api
files_json 1 a1
printf 2 >"$STUB/total"
run_api
assert_rc 1 "one of two paths read: exit 1"
assert_contains "$T_ERR" 'read 1 of 2' "the reason names the numbers"
reset_api
files_json 1 a1
run_api
assert_rc 1 "no total anywhere: exit 1"
assert_contains "$T_ERR" 'no total' "the reason says no total"
reset_api
printf '[{"filename":"a\\u0026b.php"}]' >"$STUB/files-1.json"
printf 1 >"$STUB/total"
run_api
assert_rc 1 "an escaped path: exit 1"
assert_contains "$T_ERR" 'escape sequence' "the reason names the escape"
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
printf 403 >"$STUB/code"
run_api
assert_rc 1 "HTTP 403: exit 1"
assert_contains "$T_ERR" 'HTTP 403 (asked /repos/example/basic/pulls/7; api=https://gitea.invalid/api/v1 repository=example/basic pr=7 token=set' "the status and what was asked are reported"
assert_not_contains "$T_ERR" 'api-canary-token' "a failure never prints the token"
reset_api
touch "$STUB/unreachable"
run_api
assert_rc 1 "API unreachable: exit 1"
reset_api
printf '[]' >"$STUB/files-1.json"
printf 0 >"$STUB/total"
run_api
assert_rc 1 "no changed file: exit 1"
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
run_api true ''
assert_rc 1 "without a pull request number: exit 1"
assert_contains "$T_ERR" 'no pull request number' "the reason says no number"
reset_api
files_json 1 a1
printf 1 >"$STUB/total"
run_api false
assert_rc 1 "CI_SCOPE_API=false: exit 1"
assert_contains "$T_ERR" 'switched off' "the switch is named"
assert_eq "no" "$([ -e "$STUB/requests" ] && echo yes || echo no)" "the switch sends no request"

echo "# ci-scope.sh and backend-tests-scope.sh use it and skip the fetch"
ORIGIN="$T_DIR/origin.git"
WORK="$T_DIR/work"
g() { git -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null -c commit.gpgsign=false -C "$WORK" "$@"; }
git -c init.templateDir= init -q --bare -b develop "$ORIGIN"
git -c init.templateDir= clone -q "$ORIGIN" "$WORK" 2>/dev/null
mkdir -p "$WORK/backend/src" "$WORK/.gitea/scripts" "$WORK/bin/tests"
printf 'x\n' >"$WORK/README.md"
cp "$T_ROOT"/.gitea/scripts/{ci-scope,backend-test-sources,backend-tests-scope,fetch-base,fetch-commit,changed-files}.sh "$WORK/.gitea/scripts/"
printf 'keeper\n' >"$WORK/bin/tests/critical.txt"
printf '# k\n' >"$WORK/bin/tests/keeper.test.sh"
g add -A
g commit -qm base
g push -q origin HEAD:develop 2>/dev/null
# the checkout of a job: the one commit of the branch, no origin/develop; a fetch of the base would fail loudly through this git stub
mkdir -p "$T_DIR/gitstub"
real_git=$(command -v git)
cat >"$T_DIR/gitstub/git" <<SH
#!/bin/sh
case "\$*" in *fetch*) echo "git \$*" >>"$T_DIR/git-fetches" ; exit 1 ;; esac
exec "$real_git" "\$@"
SH
chmod +x "$T_DIR/gitstub/git"
scope_api() { # scope_api <script> <arg> <total> <name>…
	local script=$1 arg=$2 total=$3
	shift 3
	reset_api
	files_json 1 "$@"
	printf '%s' "$total" >"$STUB/total"
	pr_json "$STUB/pr.json" "$(git -C "$WORK" rev-parse HEAD)" "$BASE_SHA" "$MB_SHA"
	rm -f "$T_DIR/git-fetches"
	: >"$T_DIR/output"
	# The fixture tests an ordinary PR using the API, regardless of the caller's pipeline scope.
	(cd "$WORK" && env -u CI_HEAD_SHA -u GITHUB_EVENT_NAME -u GITHUB_BASE_REF -u GITHUB_SERVER_URL \
		-u FETCH_BASE_DEPTH -u FETCH_BASE_ROUNDS PATH="$T_DIR/gitstub:$T_DIR/bin:$PATH" GITHUB_OUTPUT="$T_DIR/output" \
		CI_SCOPE_FULL=false CI_SCOPE_API=true CI_PR_NUMBER=7 CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop \
		"$WORK/.gitea/scripts/$script" $arg) >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}
scope_api ci-scope.sh backend 1 backend/src/Foo.php
assert_rc 0 "ci-scope.sh with the API list exits 0"
assert_eq "run=true" "$(cat "$T_DIR/output")" "backend change: backend runs"
assert_eq "no" "$([ -e "$T_DIR/git-fetches" ] && echo yes || echo no)" "ci-scope.sh does not fetch when the API answers"
assert_contains "$T_OUT" 'ci-scope[backend]: changed-files: 1 changed file(s) from the Gitea API' "ci-scope.sh says in its log that the list came from the API"
scope_api ci-scope.sh frontend 1 backend/src/Foo.php
assert_eq "run=false" "$(cat "$T_DIR/output")" "backend change: frontend is skipped on the API list"
scope_api ci-scope.sh backend 2 README.md .gitea/scripts/ci-scope.sh
assert_eq "run=true" "$(cat "$T_DIR/output")" "a pipeline-defining path runs everything on the API list"
scope_api backend-tests-scope.sh '' 1 backend/src/Core/Mail/X.php
assert_rc 0 "backend-tests-scope.sh with the API list exits 0"
assert_contains "$T_DIR/output" 'tier=critical' "tier from the API list"
assert_eq "no" "$([ -e "$T_DIR/git-fetches" ] && echo yes || echo no)" "backend-tests-scope.sh does not fetch when the API answers"
# an API that cannot prove the list falls back to the fetch of the base (here: the stub refuses it, so everything runs)
scope_api ci-scope.sh frontend 5 backend/src/Foo.php
assert_eq "run=true" "$(cat "$T_DIR/output")" "an incomplete API list fails open"
assert_eq "yes" "$([ -e "$T_DIR/git-fetches" ] && echo yes || echo no)" "an incomplete API list falls back to fetch-base.sh"
assert_contains "$T_ERR" 'changed paths from a fetch of develop and the local diff: changed-files: page 1 is incomplete: read 1 of 5' "the fallback line names the reason"

echo "# a pull request of 2,500 files (#2317): one request, then the local diff against the merge base the server names"
BIG="$T_DIR/big"
b() { git -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null -c commit.gpgsign=false -C "$BIG" "$@"; }
git -c init.templateDir= init -q -b develop "$BIG"
b config uploadpack.allowAnySHA1InWant true
mkdir -p "$BIG/frontend/old" "$BIG/.gitea/scripts" "$BIG/bin/tests"
cp "$T_ROOT"/.gitea/scripts/{ci-scope,backend-test-sources,backend-tests-scope,fetch-base,fetch-commit,changed-files}.sh "$BIG/.gitea/scripts/"
printf 'x\n' >"$BIG/README.md"
printf 'a file that moves\n' >"$BIG/frontend/old/name.ts"
b add -A
b commit -qm base
BIG_BASE=$(b rev-parse HEAD)
b checkout -q -b feat
b mv frontend/old/name.ts frontend/moved.ts
mkdir -p "$BIG/frontend/libs"
for i in $(seq 1 2497); do printf '%s\n' "$i" >"$BIG/frontend/libs/f$i.ts"; done
printf 'n\n' >"$BIG/frontend/Grüße.ts"
b add -A
b commit -qm 'a starter update'
BIG_HEAD=$(b rev-parse HEAD)
b checkout -q develop
printf 'develop moved\n' >>"$BIG/README.md"
b commit -qam 'develop moves on'
BIG_TIP=$(b rev-parse HEAD)
# big_checkout: the work tree of a job, one commit of depth 1 and nothing else
big_checkout() {
	rm -rf "$T_DIR/job"
	git -c init.templateDir= init -q "$T_DIR/job"
	git -C "$T_DIR/job" remote add origin "file://$BIG"
	git -C "$T_DIR/job" fetch -q --no-tags --depth 1 origin "$BIG_HEAD"
	git -C "$T_DIR/job" checkout -q --detach FETCH_HEAD
}
run_big() { # run_big <VAR=value>… : changed-files.sh in the job's work tree
	(cd "$T_DIR/job" && env -u GITHUB_SERVER_URL -u CI_HEAD_SHA PATH="$T_DIR/bin:$PATH" CI_SCOPE_API=true CI_PR_NUMBER=7 "$@" \
		.gitea/scripts/changed-files.sh) >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
	tr '\0' '\n' <"$T_OUT" | LC_ALL=C sort >"$T_DIR/names"
}
b diff --name-only --no-renames -z "$BIG_BASE" "$BIG_HEAD" | tr '\0' '\n' | LC_ALL=C sort >"$T_DIR/want"
assert_eq 2500 "$(wc -l <"$T_DIR/want" | tr -d ' ')" "the fixture changes 2,500 paths"
reset_api
pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE" 2499
big_checkout
run_big
assert_rc 0 "large pull request: exit 0"
assert_eq '' "$(diff "$T_DIR/want" "$T_DIR/names")" "large pull request: exactly the paths of the diff against the merge base, a rename with both names"
assert_eq 1 "$(wc -l <"$STUB/requests" | tr -d ' ')" "large pull request: one API request"
assert_contains "$T_ERR" '2500 changed file(s) from the local diff against the merge base (2499 changed files are more than the 300' "the log names the source and the reason"
assert_eq 1 "$(wc -l <"$T_ERR" | tr -d ' ')" "in one line"
assert_eq true "$(git -C "$T_DIR/job" rev-parse --is-shallow-repository)" "the checkout stays shallow"
run_big
assert_rc 0 "a second call in the same job needs no fetch: exit 0"
# the jobs a scope step selects are those of the complete list
for area in backend frontend visual deps; do
	(cd "$T_DIR/job" && env -u GITHUB_SERVER_URL -u CI_HEAD_SHA -u GITHUB_OUTPUT PATH="$T_DIR/bin:$PATH" CI_SCOPE_FULL=false CI_SCOPE_API=true CI_PR_NUMBER=7 \
		CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop .gitea/scripts/ci-scope.sh "$area") >"$T_OUT" 2>"$T_ERR"
	case "$area" in frontend | visual) want=true ;; *) want=false ;; esac
	assert_contains "$T_OUT" "ci-scope[$area]: run=$want (2500 changed file(s)" "large pull request: $area run=$want"
done

echo "# a page that fails, a short page and a slow API stop the paging (#2317)"
big_pages() { # the first three pages of a list of 120 files
	reset_api
	pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE" 120
	printf 120 >"$STUB/total"
	files_json 1 $(seq -f 'p1/%g' 1 50)
	files_json 2 $(seq -f 'p2/%g' 1 "${1:-50}")
	files_json 3 $(seq -f 'p3/%g' 1 20)
}
big_pages
run_big
assert_rc 0 "three good pages: exit 0"
assert_contains "$T_ERR" '120 changed file(s) from the Gitea API' "three good pages: the API list is used"
big_pages
printf 500 >"$STUB/code-2"
run_big
assert_rc 0 "page 2 answers 500: the local diff answers"
assert_eq '' "$(diff "$T_DIR/want" "$T_DIR/names")" "page 2 answers 500: the complete list"
assert_eq 0 "$(grep -c 'page=3' "$STUB/requests")" "page 2 answers 500: no further page is requested"
assert_contains "$T_ERR" 'the API answered HTTP 500' "page 2 answers 500: the reason is named"
assert_not_contains "$T_ERR" 'api-canary-token' "page 2 answers 500: the token is not printed"
big_pages 30
run_big
assert_rc 0 "a short page 2: the local diff answers"
assert_eq 0 "$(grep -c 'page=3' "$STUB/requests")" "a short page 2: no further page is requested"
assert_contains "$T_ERR" 'page 2 is incomplete: read 80 of 120' "a short page 2: the reason is named"
for source in header 'pull request'; do
	big_pages
	files_json 1 $(seq -f 'p1/%g' 1 30)
	[ "$source" = header ] || rm "$STUB/total"
	run_big
	assert_rc 0 "30 of 120 files on page 1, total from the $source: the local diff answers"
	assert_eq '' "$(diff "$T_DIR/want" "$T_DIR/names")" "30 of 120 files on page 1, total from the $source: the complete list"
	assert_eq 1 "$(grep -c 'files?' "$STUB/requests")" "30 of 120 files on page 1, total from the $source: page 2 is not requested"
	assert_contains "$T_ERR" 'page 1 is incomplete: read 30 of 120' "30 of 120 files on page 1, total from the $source: the reason is named"
done
# every number the server names has to be the same one (review of #2642); 120 files in three pages, one thing wrong in each case
falls_back() { # falls_back <label> <pages requested> <reason>: the local diff is the list, and no page is asked for in vain or twice
	run_big
	assert_rc 0 "$1: the local diff answers"
	assert_eq '' "$(diff "$T_DIR/want" "$T_DIR/names")" "$1: the complete list"
	assert_eq "$2" "$(sed -n 's/.*files?.*page=//p' "$STUB/requests" | tr '\n' ' ')" "$1: the pages that were requested"
	assert_contains "$T_ERR" "$3" "$1: the reason is named"
}
big_pages
printf 50 >"$STUB/total"
falls_back "header 50, pull request 120, 50 names" '1 ' 'the server reports 120 changed files and then 50 on page 1'
big_pages
printf 121 >"$STUB/total-2"
falls_back "page 2 names another total" '1 2 ' 'the server reports 120 changed files and then 121 on page 2'
big_pages
printf 121 >"$STUB/total-3"
falls_back "the last page names another total" '1 2 3 ' 'the server reports 120 changed files and then 121 on page 3'
big_pages
pr_json "$STUB/pr-late.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE" 121
falls_back "the pull request names another number after the last page" '1 2 3 ' 'the server reports 120 changed files and then 121 for the pull request after the last page'
big_pages
pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE"
pr_json "$STUB/pr-late.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE" 119
falls_back "only the second read of the pull request names a number, another one" '1 2 3 ' 'the server reports 120 changed files and then 119'
big_pages
rm "$STUB/total"
printf '[]' >"$STUB/files-2.json"
falls_back "no header, pull request 120, 50 names" '1 2 ' 'page 2 is incomplete: read 50 of 120'
big_pages
printf 100 >"$STUB/total"
pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE" 100
cp "$STUB/files-1.json" "$STUB/files-2.json"
falls_back "page 2 is page 1 again, and the number fits" '1 2 ' 'page 2 repeats a path: 50 different paths in 100 entries'
big_pages
cp "$STUB/files-1.json" "$STUB/files-2.json"
falls_back "page 2 of three is page 1 again" '1 2 ' 'page 2 repeats a path: 50 different paths in 100 entries'
big_pages
printf 2499 >"$STUB/total"
pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE"
falls_back "only the header says that the pull request is large" '1 ' '2499 changed files are more than the 300'
big_pages
printf '{"head":{"sha":"%s"}}' "$BIG_HEAD" >"$STUB/pr-late.json"
falls_back "the second read of the pull request is unreadable" '1 2 3 ' 'the pull request lacks head.sha'
# the list of the API is used when a number is missing somewhere and the others agree
for missing in 'every header' 'the header of page 2' 'the number of the pull request'; do
	big_pages
	case "$missing" in
	'every header') rm "$STUB/total" ;;
	'the header of page 2') : >"$STUB/total-2" ;;
	*) pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE" ;;
	esac
	run_big
	assert_contains "$T_ERR" '120 changed file(s) from the Gitea API' "$missing is missing, the other numbers agree: the API list is used"
done
# a page is requested once, whatever it answers; the two reads of the pull request may be repeated
big_pages
printf 500 >"$STUB/code-1"
touch "$STUB/once"
falls_back "page 1 answers 500 once" '1 ' 'the API answered HTTP 500'
big_pages
printf 503 >"$STUB/code-2"
touch "$STUB/once"
falls_back "page 2 answers 503 once" '1 2 ' 'the API answered HTTP 503'
big_pages
touch "$STUB/unreachable-2"
falls_back "page 2 cannot be reached" '1 2 ' 'the API cannot be reached'
big_pages
printf 500 >"$STUB/code-pr"
touch "$STUB/once"
run_big
assert_contains "$T_ERR" '120 changed file(s) from the Gitea API' "the read of the pull request answers 500 once: it is repeated"
assert_eq 4 "$(grep -c 'pulls/7$' "$STUB/requests")" "both reads were repeated once"
big_pages
printf '[]' >"$STUB/files-2.json"
run_big
assert_contains "$T_ERR" 'page 2 is incomplete: read 50 of 120' "an empty page 2 is incomplete as well"
assert_eq 0 "$(grep -c 'page=3' "$STUB/requests")" "an empty page 2: no further page is requested"
big_pages
rm "$STUB/total"
pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$BIG_BASE"
run_big
assert_rc 0 "no total anywhere: the local diff answers"
assert_eq 1 "$(grep -c 'files?' "$STUB/requests")" "no total anywhere: one page is enough to know it"
big_pages
run_big CI_SCOPE_API_SECONDS=0
assert_eq 0 "$(grep -c 'files?' "$STUB/requests")" "no time left: no page is requested"
assert_contains "$T_ERR" 'the API needed more than 0 s' "no time left: the reason is named"

echo "# the local diff never guesses"
reset_api
pr_json "$STUB/pr.json" "$BIG_HEAD" "$BIG_TIP" "$MB_SHA" 2499
run_big
assert_rc 1 "a merge base the server cannot send: exit 1, the caller fetches the base branch"
assert_eq '' "$(cat "$T_OUT")" "a merge base the server cannot send: nothing on stdout"
rm -rf "$T_DIR/job"
git -c init.templateDir= clone -q --single-branch -b develop "file://$BIG" "$T_DIR/job" 2>/dev/null
reset_api
pr_json "$STUB/pr.json" "$BIG_TIP" "$BIG_TIP" "$BIG_HEAD" 2499
run_big
assert_rc 1 "a complete clone without the merge base: exit 1"
assert_eq false "$(git -C "$T_DIR/job" rev-parse --is-shallow-repository)" "a complete clone is never made shallow"
finish
