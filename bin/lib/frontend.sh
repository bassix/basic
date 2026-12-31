# shellcheck shell=bash
# Helpers of the frontend check jobs (bin/check/frontend-quality.sh, bin/check/frontend-test.sh).
# Bash 3.2, set -u. Loaded after bin/lib/common.sh.

# shellcheck source=resource-gate.sh
. "$(dirname "${BASH_SOURCE[0]}")/resource-gate.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cpu-count.sh"

# frontend_ready returns 0 if the frontend jobs can run; otherwise it prints `SKIP <job>: <reason>` and returns 1.
frontend_ready() {
	local job=$1
	if [ ! -f "$BASIC_ROOT/frontend/package.json" ]; then
		echo "SKIP $job: no frontend/package.json"
		return 1
	fi
	if ! command -v corepack >/dev/null 2>&1 && ! command -v yarn >/dev/null 2>&1; then
		die "corepack is missing (ships with Node.js 24, docs/versions.md)"
	fi
	return 0
}

# yarn_run <args…> runs Yarn 4 in frontend/. Corepack resolves the version from "packageManager" in package.json, so
# nothing is enabled globally and npm is never used.
yarn_run() {
	# Keep the package script order, with fresh admission before each expensive stage.
	if [ "${1:-}" = check ] || { [ "${1:-}" = run ] && [ "${2:-}" = check ]; }; then
		[ "$1" != run ] || shift
		shift
		local stage
		for stage in format:check typecheck:e2e lint lint:styles; do
			yarn_run run "$stage" || return $?
		done
		yarn_run run test "$@"
		return $?
	fi
	# The aggregate package script starts two compilers; recheck between them in the host wrapper.
	if [ "${1:-}" = build ] || { [ "${1:-}" = run ] && [ "${2:-}" = build ]; }; then
		[ "$1" != run ] || shift
		shift
		yarn_run build:public || return $?
		# Yarn appends aggregate arguments to the last command (the admin build).
		yarn_run build:admin "$@"
		return $?
	fi
	resource_gate "Yarn ${1:-command}" || return 1
	(
		cd "$BASIC_ROOT/frontend" || exit 1
		cpu_export_limits
		export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
		if command -v corepack >/dev/null 2>&1; then
			corepack yarn "$@"
		else
			yarn "$@"
		fi
	)
}

# frontend_install installs the dependencies from the lockfile unless node_modules is current.
frontend_install() {
	if [ ! -d "$BASIC_ROOT/frontend/node_modules" ]; then
		info "== yarn install --immutable"
		yarn_run install --immutable || return 1
	fi
}
