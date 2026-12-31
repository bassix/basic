#!/bin/bash
# Job `docs-lint` step (#1075): a pull request to `develop` that touches product code adds a changelog fragment
# (changelog.d/<issue>.<type>.md) and does not edit CHANGELOG.md; only release/* and hotfix/* branches may.
# Usage: bin/check/changelog-fragment.sh [base-branch]   (default: $CI_SCOPE_BASE, which the workflow sets to github.base_ref)
# Environment: GITHUB_HEAD_REF (the branch of the pull request), CHANGELOG_CHECK_STRICT=1 turns the findings into a failure.
# Product code is backend/, frontend/, bin/, docker/ and .gitea/ without tests (tests/, *.spec.ts, *.test.*, e2e/) and
# without Markdown. Fragment findings are warnings by default. The docs job also uses this diff for the mandatory
# generated index guard, which requires a proven merge base for known index changes.
set -u

base=${1:-${CI_SCOPE_BASE:-}}
strict=${CHANGELOG_CHECK_STRICT:-0}
root=${BASIC_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}
cd "$root" || exit 1

head_ref=${GITHUB_HEAD_REF:-}
handbook=false
if [ "${HANDBOOK_CHECK:-}" = true ]; then
	[ -n "$base" ] || { echo 'handbook: missing pull request base' >&2; exit 1; }
	head_ref=${head_ref:-${GITHUB_REF_NAME:-$(git symbolic-ref --short -q HEAD 2>/dev/null)}}
	case "$base:$head_ref" in
	*:release/*) echo 'handbook: skipped release branch because the original pull requests already checked chapter changes' ;;
	*:chore/*-backmerge-v*) echo 'handbook: skipped back-merge because chapter changes were checked before release' ;;
	develop:* | main:hotfix/*) handbook=true ;;
	*) echo 'handbook: skipped because only pull requests to develop and hotfixes to main require translation checks' ;;
	esac
	[ "$base" = develop ] || "$handbook" || exit 0
elif [ "$base" != develop ]; then
	echo "changelog-fragment: base '${base:-unknown}' is not develop; skipped"
	exit 0
fi
scripts=$(cd "$(dirname "$0")/../../.gitea/scripts" && pwd)
# The changed paths come from changed-files.sh (#1883, #2317), which does not fetch the base branch.
# Preserve NUL separators for the handbook check, including both paths of a rename.
list=$(mktemp "${TMPDIR:-/tmp}/changelog-fragment.XXXXXX") || exit 1
trap 'rm -f "$list"' EXIT
if files=$("$scripts/changed-files.sh" 2>&1 >"$list"); then
	echo "changelog-fragment: $files"
	files=$(tr '\0' '\n' <"$list")
else
	echo "changelog-fragment: changed paths from a fetch of $base and the local diff: $files" >&2
	files=''
fi
index_changed() {
	printf '%s\n' "$files" | grep -Fx -e docs/extension-points/index.md -e docs/api/topics/index.md >/dev/null
}
unknown_diff() {
	if "$handbook"; then
		echo "handbook: $1, cannot verify translation changes" >&2
		exit 1
	fi
	if index_changed; then
		echo "changelog-fragment: $1, cannot verify known generated index changes"
		exit 1
	fi
	echo "changelog-fragment: $1, no known index changes, skipping generated index guard and fragment warnings"
	exit 0
}
# The API lists paths but cannot distinguish initial generation from edits.
if [ -z "$files" ] || { [ "$base" = develop ] && index_changed; }; then
	sh "$scripts/fetch-base.sh" "$base" || {
		echo "changelog-fragment: merge base not proven complete (fetch-base.sh failed)" >&2
		unknown_diff 'base fetch failed'
	}
	mbs=$(git merge-base --all "origin/$base" HEAD 2>/dev/null) || mbs=''
	[ "$(printf '%s\n' "$mbs" | grep -c .)" = 1 ] || unknown_diff 'no unique merge base'
	diff_files=$(git diff --name-only --no-renames "$mbs" HEAD) || unknown_diff 'local diff failed'
	files=$diff_files
	if "$handbook"; then
		git diff --name-only --no-renames -z "$mbs" HEAD >"$list" || unknown_diff 'local diff failed'
	fi
	if [ "$base" = develop ] && index_changed; then
		CI_SCOPE_BASE=develop "$scripts/../../bin/check/docs-lint.sh" --indexes-only --fetch-main || exit 1
	fi
fi
if "$handbook"; then
	env -u GITHUB_TOKEN node frontend/tools/handbook-changes.mjs <"$list" || exit 1
fi
[ "$base" = develop ] || exit 0
[ -n "$files" ] || {
	echo 'changelog-fragment: diff unknown or empty; skipped (fail open)'
	exit 0
}

findings=0
warn() {
	printf '::warning::changelog-fragment: %s\n' "$1"
	findings=$((findings + 1))
}

case "${head_ref:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null)}" in
release/* | hotfix/*) ;;
*)
	printf '%s\n' "$files" | grep -Fxq 'UPGRADING.md' &&
		warn "UPGRADING.md is edited only at release; add upgrading.d/<issue>.upgrade.md instead"
	for issue in $(printf '%s\n' "$files" | sed -n 's|^changelog\.d/\([0-9][0-9]*\)\.upgrade\.md$|\1|p'); do
		[ -f "changelog.d/$issue.upgrade.md" ] || continue
		found=0
		for type in added changed fixed security upgrade; do
			note="upgrading.d/$issue.$type.md"
			[ -f "$note" ] && [ -s "$note" ] && [ ! -L "$note" ] || continue
			found=1
			break
		done
		[ "$found" = 1 ] || warn "upgrade #$issue needs an upgrading.d/$issue.upgrade.md fragment"
	done
	printf '%s\n' "$files" | grep -Fxq 'CHANGELOG.md' &&
		warn "CHANGELOG.md is edited only on release/* branches; add changelog.d/<issue>.<added|changed|fixed|security|upgrade>.md instead" ;;
esac

product=$(printf '%s\n' "$files" | grep -E '^(backend|frontend|bin|docker|\.gitea)/' |
	grep -Ev '(^|/)(tests?|e2e|__tests__)/|\.(spec|test)\.[a-z]+$|\.md$' || true)
if [ -n "$product" ] && ! printf '%s\n' "$files" | grep -Eq '^changelog\.d/[0-9]+\.(added|changed|fixed|security|upgrade)\.md$'; then
	warn "product code changed but no changelog.d/<issue>.<type>.md fragment is added (see changelog.d/README.md)"
fi

[ "$findings" -eq 0 ] || [ "$strict" != 1 ] || exit 1
exit 0
