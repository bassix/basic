#!/bin/bash
# Job `docs-lint` (plan/10-foundation/14-pipeline.md R-14-05, R-10-19): markdownlint-cli2 with .markdownlint-cli2.jsonc and
# `lychee --offline` for local links. Scope: plan/, docs/, upgrading.d/, Markdown in the root directory, .agents/, .gitea/; ai-log/
# is outside (verbatim wording, never rewritten). lychee ignores absolute paths into home directories (/Users/…,
# /home/…): evidence references of external review reports, never resolvable in the repository (decision issue #3, item 6).
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/affected.sh"

generator="$(cd "$(dirname "$0")/.." && pwd)/chapter-index.sh"
cd "$BASIC_ROOT" || exit 1
head_ref=${GITHUB_HEAD_REF:-${GITHUB_REF_NAME:-$(git symbolic-ref --short -q HEAD 2>/dev/null)}}
case "$head_ref" in
release/* | hotfix/* | main) mode=release ;;
*) mode=${CI_SCOPE_BASE:-} ;;
esac
if [ "$mode" = develop ]; then
	# In shallow CI the fragment step supplies history for PRs touching an index.
	base=$(git merge-base --all origin/develop HEAD) || die "Cannot determine the develop merge base"
	[[ "$base" != *$'\n'* ]] || die "Ambiguous develop merge base"
	fetch_main=${2:-}
fi
for dir in extension-points api/topics; do
	index="docs/$dir/index.md"
	case "$mode" in
	develop)
		git diff --quiet --no-renames "$base" HEAD -- "$index" && continue
		# The PR introducing a chapter directory must supply its initial generated index.
		if git cat-file -e "$base:$index" 2>/dev/null; then
			# CI checks out only HEAD. Fetch the released tree once, after resolving the merge base.
			if [ "$fetch_main" = --fetch-main ]; then
				depth=''
				[ "$(git rev-parse --is-shallow-repository)" != true ] || depth=--depth=1
				git fetch --quiet --no-tags ${depth:+"$depth"} origin '+refs/heads/main:refs/remotes/origin/main' ||
					die "Cannot verify $index against origin/main"
				fetch_main=''
			fi
			# Both files must exist. A deletion is never a released index.
			git cat-file -e "origin/main:$index" 2>/dev/null &&
				git diff --quiet --no-renames origin/main HEAD -- "$index" && continue
			die "Leave $index unchanged on PRs to develop. Add a chapter instead."
		fi
		;;
	release) ;;
	*) continue ;;
	esac
	(
		set -o pipefail
		"$generator" "$dir" | cmp "$index" -
	) || die "Regenerate $index with bin/changelog-assemble.sh at the release cut"
done
[ "${1:-}" != --indexes-only ] || exit 0
if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	affected_files markdown
	# Generated demo texts (bin/ai-demo.py) are fixture data, not documentation (#941).
	kept=()
	for f in ${files[@]+"${files[@]}"}; do
		case "$f" in fixtures/demo/*/content/* | fixtures/project/*/content/*) ;; *) kept[${#kept[@]}]=$f ;; esac
	done
	files=(${kept[@]+"${kept[@]}"})
	[ "${#files[@]}" -gt 0 ] || exit 0
fi
targets=''
for path in plan docs upgrading.d/README.md README.md AGENTS.md CLAUDE.md CONTRIBUTING.md SECURITY.md CODE_OF_CONDUCT.md NOTICE.md .agents .gitea; do
	[ -e "$path" ] && targets="$targets $path"
done
if [ -z "$targets" ] || [ ! -f .markdownlint-cli2.jsonc ]; then
	echo "SKIP docs-lint: no documents or no .markdownlint-cli2.jsonc"
	exit 0
fi
command -v markdownlint-cli2 >/dev/null 2>&1 || die "markdownlint-cli2 is missing (brew install markdownlint-cli2, docs/versions.md)"
command -v lychee >/dev/null 2>&1 || die "lychee is missing (brew install lychee, docs/versions.md)"
rc=0
if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	targets=("${files[@]/#/./}")
	markdownlint-cli2 --no-globs -- "${targets[@]/#/:}" || rc=1
else
	targets=($targets)
	for note in upgrading.d/*.md; do
		[ -f "$note" ] && [ "$note" != upgrading.d/README.md ] || continue
		targets[${#targets[@]}]=$note
	done
	markdownlint-cli2 || rc=1
fi
root=$(pwd -P)
root_regex=$(printf '%s' "$root" | sed 's/[][\.*^$()+?{}|]/\\&/g')
# Lychee treats file arguments as globs; escape metacharacters without splitting paths.
links=()
notes=()
for file in "${targets[@]}"; do
	escaped=$(printf '%s' "$file" | sed 's/[][?*]/[&]/g')
	case "${file#./}" in
	upgrading.d/[0-9]*.md | upgrading.d/_intro.md) notes[${#notes[@]}]=$escaped ;;
	*) links[${#links[@]}]=$escaped ;;
	esac
done
check_links() {
	lychee --offline --no-progress --root-dir "$root" --exclude "^file://$root_regex/(Users|home)/" "$@" || rc=1
}
[ "${#links[@]}" -eq 0 ] || check_links "${links[@]}"
# The assembled notes live in UPGRADING.md at the repository root.
[ "${#notes[@]}" -eq 0 ] || check_links --base-url "$root/" "${notes[@]}"
exit "$rc"
