#!/bin/bash
# basic · does a green full run already prove the product code of this pull request into main? (#2611, docs/ci.md "Release pull request")
# Called by ci-scope.sh for a pull request from release/vX.Y.Z or hotfix/<issue>-<short-name> into main.
# Usage: .gitea/scripts/release-cover.sh
# Exit 0: yes, one line on stdout names the run and its commit. Exit 1: no, one line on stderr names the reason and the job runs in full.
#
# Yes needs all of this:
#   - the description names one run (`Full-Run: …`), and that run proves a complete test (bin/lib/release-run.sh);
#   - release/*: every file that differs between the commit of that run and the commit of this job is a release file with an ordinary mode
#     (release_paths in bin/lib/review-authors.sh, the same list the review and the merge use);
#   - hotfix/*: no file differs, so the run has tested this tree under another commit or before the pull request was opened (#3068).
# Two trees are compared, so it does not matter which commits lie between them. That the run belongs to the cut on develop is checked by
# bin/pr-merge.sh, which has the history. The jobs decide one by one; when the API or the commit cannot be read, a job runs in full.
# Environment: GITHUB_HEAD_REF, CI_PR_BODY (the description), GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL or GITHUB_SERVER_URL,
# CI_SCOPE_API.
set -u

no() {
	echo "$1" >&2
	exit 1
}

root=$(cd "$(dirname "$0")/../.." && pwd) || no 'the repository root is not readable'
cd "$root" || no 'the repository root is not readable'
# shellcheck source=../../bin/lib/release-run.sh
. bin/lib/release-run.sh || no 'bin/lib/release-run.sh is not readable'
# shellcheck source=../../bin/lib/review-authors.sh
. bin/lib/review-authors.sh || no 'bin/lib/review-authors.sh is not readable'

branch=${GITHUB_HEAD_REF:-}
printf '%s' "$branch" | grep -qE '^(release/v[0-9]+\.[0-9]+\.[0-9]+|hotfix/[0-9]+-[A-Za-z0-9][A-Za-z0-9._-]*)$' || no "'$branch' is no release or hotfix branch"
[ "${CI_SCOPE_API:-}" != false ] || no 'the API is switched off (CI_SCOPE_API=false)'
[ -n "${GITHUB_TOKEN:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ] || no 'no token or repository'
command -v curl >/dev/null 2>&1 || no 'curl is not installed'
# The answers are read with Node. A stock PHP image (CI_JOB_IMAGE unset) gets it from a later step of its job, so it is installed here
# first. If that fails, the job runs in full.
command -v node >/dev/null 2>&1 || .gitea/scripts/setup-node.sh >/dev/null 2>&1
api=${GITHUB_API_URL:-}
[ -n "$api" ] || api="${GITHUB_SERVER_URL:-}/api/v1"
[ "$api" != /api/v1 ] || no 'no API URL'
api=${api%/}

tmp=$(mktemp -d "${TMPDIR:-/tmp}/release-cover.XXXXXX") || no 'no temporary directory'
trap 'rm -rf "$tmp"' EXIT

# get <path below the repository> <file>. The token goes through a config on stdin, never an argument.
get() {
	local code
	code=$(printf 'header = "Authorization: token %s"\n' "$GITHUB_TOKEN" |
		curl --silent --show-error --max-time 15 --retry 1 --retry-delay 3 --retry-max-time 20 -K - -o "$2" -w '%{http_code}' \
			"$api/repos/$GITHUB_REPOSITORY/$1" 2>/dev/null) || no "the API cannot be reached (asked $1)"
	[ "$code" = 200 ] || no "the API answered HTTP $code (asked $1)"
}

printf '%s\n' "${CI_PR_BODY:-}" >"$tmp/body"
full_run_named "$tmp/body" || no "$FULL_RUN_REASON"
get "actions/runs/$FULL_RUN_ID" "$tmp/run.json"
full_run_jobs "$FULL_RUN_ID" "$tmp/jobs.json" get
full_run_commit "$FULL_RUN_ID" "$tmp/run.json" "$tmp/jobs.json" || no "$FULL_RUN_REASON"

problem=$(.gitea/scripts/fetch-commit.sh "$FULL_RUN_COMMIT" 2>&1) || no "the commit of run $FULL_RUN_ID: $problem"
git diff-tree -r --no-renames \
	--ignore-submodules=none --raw -z "$FULL_RUN_COMMIT" HEAD >"$tmp/raw" 2>/dev/null ||
	no "the difference to the commit of run $FULL_RUN_ID cannot be computed"
run_url="${GITHUB_SERVER_URL:-}/$GITHUB_REPOSITORY/actions/runs/$FULL_RUN_ID"
case "$branch" in hotfix/*)
	[ ! -s "$tmp/raw" ] || no "the files differ from the commit ${FULL_RUN_COMMIT:0:12} of run $FULL_RUN_ID, and a hotfix must hold exactly the tested ones"
	echo "the full run $FULL_RUN_ID tested exactly these files at ${FULL_RUN_COMMIT:0:12}: $run_url"
	exit 0
	;;
esac
problem=$(release_paths "$tmp" "${branch#release/}" 2>&1) || {
	more=$(($(printf '%s\n' "$problem" | grep -c .) - 1))
	[ "$more" = 0 ] && more='' || more=" and $more more"
	no "the code differs from the commit ${FULL_RUN_COMMIT:0:12} of run $FULL_RUN_ID: $(printf '%s\n' "$problem" | head -n 1)$more"
}
echo "the full run $FULL_RUN_ID tested this code at ${FULL_RUN_COMMIT:0:12}, only release files differ: $run_url"
