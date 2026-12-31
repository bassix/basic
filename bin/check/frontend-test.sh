#!/bin/bash
# Job `frontend-test` (plan/10-foundation/14-pipeline.md R-14-05, R-12-13): Jest of the Angular workspace in frontend/
# and the Node tests of the tools (license gate);
# in the full mode also the production build of the public app, the delivery check of its output (no axe code, #185) and
# the SSR smoke test (the built server redirects `/` by Accept-Language and delivers server-rendered HTML in all seven
# languages). No Docker, no API. Subject:
# frontend/package.json; without it the job reports SKIP.
# CI selects --shard i/n (Jest only) or --support tools|builds (the two halves of everything besides Jest, balanced under the five-minute rule).
# No arguments retains the complete local suite and its existing CHECK_MODE behaviour.
set -u
part=all
shard=''
case "${1:-}" in
'') [ "$#" -eq 0 ] || exit 2 ;;
--support)
	[ "$#" -eq 2 ] || exit 2
	case "$2" in tools|builds) part="support-$2" ;; *) exit 2 ;; esac
	;;
--shard)
	[ "$#" -eq 2 ] || exit 2
	shard=$2
	if ! [[ "$shard" =~ ^[1-9][0-9]*/[1-9][0-9]*$ ]]; then
		echo 'Expected --shard i/n with positive integers' >&2
		exit 2
	fi
	[ "${shard%/*}" -le "${shard#*/}" ] || exit 2
	part=jest
	;;
*) echo 'Usage: frontend-test.sh [--shard i/n|--support tools|builds]' >&2; exit 2 ;;
esac
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/frontend.sh"

frontend_ready frontend-test || exit 0
frontend_install || die "yarn install --immutable failed"

# Setup time = job start (CI_JOB_STARTED_AT, set by the first workflow step) until the first test stage begins.
setup_end=$(date +%s)
setup_secs=$((setup_end - ${CI_JOB_STARTED_AT:-$setup_end}))
report_timing() {
	echo "timing: setup ${setup_secs} s, tests $(($(date +%s) - setup_end)) s"
}

rc=0
case "$part" in support-*)
	# The old single job generated the token CSS through `yarn test`; the tools and builds need it (#1725).
	echo "== tokens:build"
	yarn_run tokens:build || rc=1
	;;
esac
if [ "$part" = all ] || [ "$part" = jest ]; then
	echo "== test${shard:+ (shard $shard)}"
	if [ -n "$shard" ]; then
		yarn_run test "--shard=$shard" || rc=1
	else
		yarn_run test || rc=1
	fi
fi
[ "$part" != jest ] || { report_timing; exit "$rc"; }
if [ "$part" = all ] || [ "$part" = support-tools ]; then
	echo "== test:tools"
	yarn_run test:tools || rc=1
fi
if [ "$part" = support-tools ] && [ "${CHECK_MODE:-full}" = full ]; then
	echo "== ssr:locales"
	yarn_run ssr:locales || rc=1
fi
if [ "${CHECK_MODE:-full}" = full ] && { [ "$part" = all ] || [ "$part" = support-builds ]; }; then
	echo "== build"
	if yarn_run build; then
		echo "== delivery:check"
		yarn_run delivery:check || rc=1
		echo "== ssr:smoke"
		yarn_run ssr:smoke || rc=1
		[ "$part" != all ] || { echo "== ssr:locales"; yarn_run ssr:locales || rc=1; }
	else
		rc=1
	fi
fi
report_timing
exit "$rc"
