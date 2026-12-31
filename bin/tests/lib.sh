# shellcheck shell=bash
# Test helpers for bin/tests/*.test.sh (Bash 3.2, set -u). Load with `. "$(dirname "$0")/lib.sh"`.
# Each test runs in its own temp directory T_DIR; PATH starts with bin/tests/stubs (curl and codex stubs).

set -u
# Inherited Git variables (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_OBJECT_DIRECTORY, …) would make `git -C <temp
# repository>` act on the real repository, e.g. when Git runs a script of a linked worktree (#15). Every test starts
# without them; a test that needs one sets it after loading this file.
for t_var in $(env | sed -n 's/^\(GIT_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$t_var"; done
unset t_var
# The CI selection of the self-tests (bin/check/scripts.sh) must not leak into tests that run scripts.sh themselves.
unset CI_SCRIPT_TESTS CI_SCRIPT_PART
# The branch of the CI job decides which docs rules apply (docs-lint.sh, changelog-fragment.sh): on a release pull request the
# fixture repositories would be judged as a release. A test that needs a branch name sets it itself (#2589).
unset GITHUB_HEAD_REF GITHUB_REF_NAME
T_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
# What the workflow passes to every job must not decide a test: the pull request number would send it to the Gitea API (changed-files.sh,
# #1883), a switch would answer the question that the test asks (#2611). The names come from the `env:` of ci.yml, so a new one is covered.
# A fixture of a build-out may hold this file without a workflow.
for t_var in $(sed -n '/^env:/,/^jobs:/s/^  \(CI_[A-Z0-9_]*\): .*/\1/p' "$T_ROOT/.gitea/workflows/ci.yml" 2>/dev/null); do unset "$t_var"; done
unset t_var
# All wrapper tests use healthy resource probes, independent of CI load; the gate suite reloads the native probes.
export T_ROOT BASH_ENV="$T_ROOT/bin/tests/fixtures/resource-probes.sh"
# Exercise admission even when the caller disabled its gate; bypass tests set their own switches after setup.
unset RESOURCE_GATE_DISABLED
export RESOURCE_GATE_IN_CI=1
# A TMPDIR with a trailing slash (the macOS default) would put `//` into every path built from T_DIR (#2102).
T_DIR=$(mktemp -d "$(t=${TMPDIR:-/tmp}; printf '%s' "${t%/}")/basic-test.XXXXXX")
# Every wrapper suite shares a host root only with its own children, never with real workers.
export AI_CODEX_HOST_LOCK_ROOT="$T_DIR/host-codex"
T_PASSED=0
T_FAILED=0
T_NAME=${T_NAME:-$(basename "$0" .test.sh)}
T_OUT="$T_DIR/stdout"
T_ERR="$T_DIR/stderr"
T_RC=0
trap 'rm -rf "$T_DIR"' EXIT
PATH="$T_ROOT/bin/tests/stubs:$PATH"
export PATH

# no_git_cleanup: for a test that commits many files and goes on at once. Git's automatic clean-up would run beside it and
# hold HEAD.lock or a ref lock that the next command needs (#2727, as bin/lib/build-out-tree.sh for the simulation). A file
# and no variables: the scripts under test clear or read the environment, and a configuration of the machine stays outside.
no_git_cleanup() {
	printf '[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n' >"$T_DIR/no-git-cleanup"
	export GIT_CONFIG_GLOBAL="$T_DIR/no-git-cleanup" GIT_CONFIG_NOSYSTEM=1
}

# with_git_cleanup <command...>: runs it as on a machine where every commit starts git's automatic clean-up, and writes the
# git processes to $T_DIR/git-trace. git_cleanup_started says whether one of them was the clean-up (#2727).
with_git_cleanup() {
	: >"$T_DIR/git-trace"
	printf '[gc]\n\tauto = 1\n' >"$T_DIR/git-cleanup"
	env GIT_CONFIG_GLOBAL="$T_DIR/git-cleanup" GIT_TRACE2_EVENT="$T_DIR/git-trace" "$@"
}
git_cleanup_started() { grep -Eq '"(maintenance","run|gc)","--auto"' "$T_DIR/git-trace"; }

pass() {
	T_PASSED=$((T_PASSED + 1))
	printf '  ok   %s\n' "$1"
}

fail() {
	T_FAILED=$((T_FAILED + 1))
	printf '  FAIL %s\n' "$1"
	[ -n "${2:-}" ] && printf '       %s\n' "$2"
	return 0
}

# assert_contains_text <text> <fixed-text> <description> (a value instead of a file, e.g. an extracted nginx block)
assert_contains_text() { case "$1" in *"$2"*) pass "$3" ;; *) fail "$3" "$1" ;; esac; }

# link_log <folder> puts the folder aside and a link to it in its place (a log on another volume); unlink_log undoes it.
link_log() { mv "$1" "$1.volume" && ln -s "$1.volume" "$1"; }
unlink_log() { rm "${1:?}" && mv "$1.volume" "$1"; }

# run <command…> executes it and sets T_RC, T_OUT (stdout file), T_ERR (stderr file).
run() {
	"$@" >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
	return 0
}

assert_eq() {
	if [ "$1" = "$2" ]; then pass "$3"; else fail "$3" "expected '$1', got '$2'"; fi
}

assert_rc() {
	if [ "$T_RC" = "$1" ]; then
		pass "$2"
	else
		fail "$2" "Exit code expected $1, got $T_RC; stderr: $(head -c 400 "$T_ERR")"
	fi
}

# assert_contains <file> <fixed-text> <description>
assert_contains() {
	if grep -qF -- "$2" "$1" 2>/dev/null; then pass "$3"; else fail "$3" "'$2' missing in $(basename "$1")"; fi
}

assert_not_contains() {
	if grep -qF -- "$2" "$1" 2>/dev/null; then fail "$3" "'$2' unexpected in $(basename "$1")"; else pass "$3"; fi
}

assert_file() {
	if [ -f "$1" ]; then pass "$2"; else fail "$2" "File $1 missing"; fi
}

# log_at <name> prints where a writer puts an entry: the folder of its day under AI_LOG_DIR.
log_at() {
	printf '%s/%s/%s/%s/%s' "$AI_LOG_DIR" "${1:0:4}" "${1:4:2}" "${1:6:2}" "$1"
}

# count_files <directory> <glob> prints the number of matching files.
count_files() {
	local n=0 f
	for f in "$1"/$2; do [ -e "$f" ] && n=$((n + 1)); done
	printf '%s' "$n"
}

# stub_api_init sets up the curl stub: routes in $STUB_API_DIR/routes, lines
# "<METHOD> <regex on path?query> <status> <response-file[,response-file…]>" (space-separated, first match wins;
# multiple response files are served in order, the last one repeats).
stub_api_init() {
	STUB_API_DIR="$T_DIR/api"
	rm -rf "$STUB_API_DIR"
	mkdir -p "$STUB_API_DIR/bodies"
	: >"$STUB_API_DIR/routes"
	: >"$STUB_API_DIR/requests.log"
	export STUB_API_DIR
}

# stub_route <method> <regex> <status> <json-text>
stub_route() {
	local file
	file="$STUB_API_DIR/resp-$(wc -l <"$STUB_API_DIR/routes" | tr -d ' ')-$RANDOM.json"
	printf '%s' "$4" >"$file"
	printf '%s %s %s %s\n' "$1" "$2" "$3" "$file" >>"$STUB_API_DIR/routes"
}

# no_statuses <sha>: what Gitea answers behind the last page, and for a commit without any status.
no_statuses() {
	printf '{"state":"pending","sha":"%s","total_count":0,"statuses":null}' "$1"
}

# stub_status <regex up to /status> <page 1> [page 2…]: the pages of a combined status as Gitea serves them, then an empty page. A caller
# that reads one page without asking for a page number gets the first.
stub_status() {
	local base=$1 n=1 body
	shift
	for body in "$@"; do
		if [ "$n" = 1 ]; then stub_route GET "${base}\\?limit=50(&page=1)?\$" 200 "$body"; else stub_route GET "${base}\\?limit=50&page=$n\$" 200 "$body"; fi
		n=$((n + 1))
	done
	body=${base#*/commits/}
	stub_route GET "${base}\\?limit=50&page=$n\$" 200 "$(no_statuses "${body%%/*}")"
}

# status_rows <count> [context state]: <count> contexts "ci / <n>", all success; with a context, one more with that state comes last.
status_rows() {
	jq -n -c --argjson n "$1" --arg c "${2:-}" --arg s "${3:-}" '[range(1; $n + 1) | {id: ., context: "ci / part \(.)", status: "success"}]
		+ (if $c == "" then [] else [{id: ($n + 1), context: $c, status: $s}] end)'
}

# status_page <rows> <page>: that page of 50 as Gitea answers it, with `state` and `total_count` of the page alone.
status_page() {
	jq -c --argjson p "$2" '.[($p - 1) * 50:$p * 50] | {state: (if any(.[]; .status == "failure") then "failure" elif length == 0 or any(.[]; .status == "pending") then "pending" else "success" end),
		total_count: length, statuses: (if length == 0 then null else . end)}' <<<"$1"
}

# stub_route_seq <method> <regex> <status> <json-1> <json-2> …
stub_route_seq() {
	local method=$1 regex=$2 status=$3 files='' file
	shift 3
	for body in "$@"; do
		file=$(mktemp "$STUB_API_DIR/resp-seq-XXXXXX") # unique per call; $RANDOM could collide between two calls
		printf '%s' "$body" >"$file"
		files="${files:+$files,}$file"
	done
	printf '%s %s %s %s\n' "$method" "$regex" "$status" "$files" >>"$STUB_API_DIR/routes"
}

# requests_matching <regex> counts logged requests "<METHOD> <path>".
requests_matching() {
	grep -cE -- "$1" "$STUB_API_DIR/requests.log" 2>/dev/null || true
}

# needs_php <extension or class>…: ends the suite when the local PHP is too old for the scripts of a restore or lacks one of them. The pipeline installs them
# (ci.yml, "Tools (shell self-tests)"), so there it is an error. Elsewhere the suite is skipped with a line that counts and names what is missing.
needs_php() {
	local missing
	missing=$(php -r '
		$missing = PHP_VERSION_ID < 80000 ? ["PHP 8.0 or newer (this is " . PHP_VERSION . ")"] : [];
		foreach (array_slice($argv, 1) as $name) { if (!extension_loaded($name) && !class_exists($name)) { $missing[] = "$name of PHP"; } }
		echo implode(", ", $missing);' -- "$@" 2>/dev/null) || missing='PHP'
	[ -n "$missing" ] || return 0
	if [ "${GITHUB_ACTIONS:-}" = true ]; then fail "this suite must run in the pipeline, and $missing is missing"; else pass "SKIP the whole suite: $missing is missing here"; fi
	finish
}

finish() {
	printf '%s: %s passed, %s failed\n' "$T_NAME" "$T_PASSED" "$T_FAILED"
	[ "$T_FAILED" -eq 0 ] && [ "$T_PASSED" -gt 0 ]
	exit $?
}
