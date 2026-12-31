#!/bin/bash
# Check the boundary, or report recorded Core overrides with --overrides.
# Unchanged entries advance; changes need --yes or confirmation in a terminal.
set -u
set -o pipefail
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/starter.sh"
starter_name=starter-check

usage() {
	printf 'Usage: bin/starter-check.sh [--overrides [--yes]] [--root <dir>]\n' >&2
	exit "${usage_code:-1}"
}

overrides=0 yes=0 usage_code=1
root=$(cd "$(dirname "$0")/.." && pwd)
while [ "$#" -gt 0 ]; do
	case "$1" in
	--overrides) overrides=1; usage_code=2; shift ;;
	--yes) yes=1; shift ;;
	--root)
		[ "$#" -ge 2 ] && [ -n "$2" ] || usage
		root=$2
		shift 2
		;;
	*) usage ;;
	esac
done
[ "$yes" -eq 0 ] || [ "$overrides" -eq 1 ] || usage
[ -d "$root" ] || die_with "$usage_code" "starter-check: root directory does not exist"
if [ ! -f "$root/.starter.lock" ]; then
	printf 'starter-check: skipped (not a build-out: .starter.lock is missing)\n'
	exit 0
fi
require_cmd git jq
cd "$root" || die "starter-check: cannot enter root directory"
if git config --local --get-all merge.ours.driver >/dev/null 2>&1; then
	printf 'starter-check: warning - repository merge.ours.driver is set; it can silently discard project changes outside starter updates. Remove it with: git config --unset merge.ours.driver\n'
fi
if [ "$overrides" -eq 1 ]; then
	[ ! -L .starter.lock ] || die_with 2 'starter-check: lock must not be a symlink'
fi
# Avoid Git's optional index refresh: checking must not write to the index.
export GIT_OPTIONAL_LOCKS=0
tag=$(jq -er '.upstreamTag | strings | select(length > 0)' .starter.lock 2>/dev/null) ||
	die_with 2 "starter-check: .starter.lock must contain a non-empty upstreamTag"
starter_load_manifest "$tag"
if [ "$overrides" -eq 1 ]; then
	export GIT_LITERAL_PATHSPECS=1
	starter_report_overrides
	exit 0
fi

changed_paths() {
	git diff --no-ext-diff --no-textconv --name-only --no-renames -z "$base" HEAD -- &&
		git diff --no-ext-diff --no-textconv --name-only --no-renames --cached -z "$base" -- &&
		git diff --no-ext-diff --no-textconv --name-only --no-renames -z "$base" -- &&
		git ls-files --others --exclude-standard -z
}
# Keep NUL-delimited names intact, including whitespace and shell metacharacters.
paths=$(changed_paths | jq -Rs 'split("\u0000") | map(select(length > 0)) | unique') ||
	die_with 2 "starter-check: cannot collect changed paths"
starter_load_presentation "$manifest"
violations=()
count=0
while IFS= read -r -d '' path; do
	count=$((count + 1))
	allowed=0
	# Initialization removes the presentation of the starter. Never permit replacements in core.
	if [ ! -e "$path" ] && [ ! -L "$path" ] && starter_is_presentation "$path"; then allowed=1; fi
	if [ "$path" = "$starter_pipeline" ] && starter_only_nightly "$base"; then allowed=1; fi
	for pattern in ${patterns[@]+"${patterns[@]}"}; do
		case "$path" in $pattern) allowed=1; break ;; esac
	done
	[ "$allowed" -eq 1 ] || violations[${#violations[@]}]=$path
done < <(printf '%s' "$paths" | jq -j '.[] | ., "\u0000"')

if [ "${#violations[@]}" -gt 0 ]; then
	printf 'starter-check: FAILED - starter paths changed since %s:\n' "$tag"
	printf '%s\n' "${violations[@]}"
	printf 'See plan/40-starter/41-build-out.md R-41-02 for boundary ownership.\n'
	if jq -e 'has("upstreamCommit")' .starter.lock >/dev/null 2>&1; then
		printf 'If the starter files of a release are listed, an update by an older bin/starter-update.sh left upstreamCommit behind: set it to the commit of %s (UPGRADING.md).\n' "$tag"
	fi
	exit 1
fi
returned=$(starter_returned_presentation "$base")
if [ -n "$returned" ]; then
	printf 'starter-check: FAILED - a merge brought files of the presentation of the starter, which this project does not have:\n%s\n' "$returned"
	printf 'Remove these files (git rm) before the next step: the next bin/starter-update.sh stops at them (UPGRADING.md, "Adopt a starter release").\n'
	exit 1
fi
if grep -qE "^export const SITE_NAME = 'basic';" frontend/libs/project/site.ts 2>/dev/null; then
	printf "starter-check: warning - SITE_NAME in frontend/libs/project/site.ts is still 'basic' (header wordmark and footer show it)\n"
fi
# A seeded core default of the build-out (site.ts, shell.ts) that misses an export the starter core now imports fails the build late
# (#1225, #1234): warn early. The lists equal the starter's own files (guard: bin/tests/starter-check.test.sh).
warn_missing_exports() { # <file> <export>…
	local file=$1 name missing=''
	shift
	[ -f "$file" ] || return 0
	for name in "$@"; do
		grep -qE "^export (const|function|class|type|interface|enum) $name\\b" "$file" || missing="$missing${missing:+, }$name"
	done
	[ -z "$missing" ] || printf 'starter-check: warning - %s misses the required export(s) %s (copy them from the starter release; the build fails without them)\n' "$file" "$missing"
}
warn_missing_exports frontend/libs/project/site.ts SITE_NAME SITE_DEFAULT_THEME SITE_HEADER NAV_ITEMS SITE_LOCALES SITE_DEFAULT_LOCALE STARTER_PRESENTATION
warn_missing_exports frontend/libs/project/shell.ts SITE_FOOTER SITE_THEME_OPTIONS
printf 'starter-check: OK (%s changed paths, all build-out paths)\n' "$count"
