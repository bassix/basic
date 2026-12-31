#!/bin/bash
# Assemble the changelog, upgrade instructions and documentation indexes at the release cut.
# Usage: bin/changelog-assemble.sh <vX.Y.Z|X.Y.Z> [--date YYYY-MM-DD] [--dry-run]
# Prepends dated upgrading.d instructions below the UPGRADING.md title when present and refreshes both
# documentation indexes. Consumes the fragments of both histories after writing the release.
# Inserts `## [X.Y.Z] - date` below `## [Unreleased]`: the optional intro line(s) of changelog.d/_intro.md, then the
# subsections Added, Changed, Fixed, Security, Upgrade notes (empty ones are left out), the entries sorted by issue number.
# The build-out paths changed since the last release tag (#1089), as a generated line for the operator of a build-out.
build_out_line() {
	local prev path pattern patterns=() seeds=() hit=() seeded=() is_seed line=''
	[ -f "$BASIC_ROOT/.starter.json" ] || return 0
	prev=$(git -C "$BASIC_ROOT" describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' HEAD 2>/dev/null) || return 0
	while IFS= read -r pattern; do patterns[${#patterns[@]}]=${pattern//\*\*/\*}; done \
		< <(jq -r '.buildOutPaths[] | strings' "$BASIC_ROOT/.starter.json" 2>/dev/null)
	while IFS= read -r pattern; do seeds[${#seeds[@]}]=${pattern//\*\*/\*}; done \
		< <(jq -r '.seededPaths[]? | strings' "$BASIC_ROOT/.starter.json" 2>/dev/null)
	while IFS= read -r -d '' path; do
		for pattern in ${patterns[@]+"${patterns[@]}"}; do
			case "$path" in $pattern) ;; *) continue ;; esac
			is_seed=
			for pattern in ${seeds[@]+"${seeds[@]}"}; do
				case "$path" in $pattern) is_seed=1; break ;; esac
			done
			if [ -n "$is_seed" ]; then seeded[${#seeded[@]}]=$path; else hit[${#hit[@]}]=$path; fi
			break
		done
	done < <(git -C "$BASIC_ROOT" diff --name-only --no-renames -z "$prev" HEAD -- 2>/dev/null)
	[ "${#hit[@]}" -eq 0 ] || line="This release changes build-out paths: $(_path_list "${hit[@]}"). bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did."
	[ "${#seeded[@]}" -eq 0 ] || line="$line${line:+$'\n'}This release changes seeded build-out paths: $(_path_list "${seeded[@]}"). bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once."
	[ -z "$line" ] || printf '%s\n' "$line"
}
# At most 30 paths as a comma-separated code list, the rest counted.
_path_list() {
	local path n=0 list=''
	for path in "$@"; do
		n=$((n + 1))
		[ "$n" -le 30 ] || continue
		list="$list${list:+, }\`$path\`"
	done
	[ "$n" -le 30 ] || list="$list and $((n - 30)) more"
	printf '%s' "$list"
}

# Entries that still stand under [Unreleased] (written before fragments existed) come first in their subsection. The fragments
# and _intro.md are deleted. It refuses without fragments and when the version already exists, so a second run changes nothing.
# --dry-run prints the sections and indexes and changes nothing. Run it on the release branch only; CHANGELOG.md is edited nowhere else.
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"

usage() {
	echo 'Usage: bin/changelog-assemble.sh <vX.Y.Z> [--date YYYY-MM-DD] [--dry-run]' >&2
	exit 2
}

VERSION='' DATE='' DRY=0
while [ $# -gt 0 ]; do
	case "$1" in
	--date)
		[ $# -ge 2 ] || usage
		DATE=$2
		shift
		;;
	--dry-run) DRY=1 ;;
	-*) usage ;;
	*)
		[ -z "$VERSION" ] || usage
		VERSION=${1#v}
		;;
	esac
	shift
done
[ -n "$VERSION" ] || usage
printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "version '$VERSION' is not X.Y.Z"
[ -n "$DATE" ] || DATE=$(date +%Y-%m-%d)
printf '%s' "$DATE" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' || die "date '$DATE' is not YYYY-MM-DD"

CHANGELOG="$BASIC_ROOT/CHANGELOG.md"
DIR="$BASIC_ROOT/changelog.d"
[ -f "$CHANGELOG" ] || die "CHANGELOG.md missing"
grep -q '^## \[Unreleased\]' "$CHANGELOG" || die "CHANGELOG.md has no '## [Unreleased]' heading"
grep -Eq "^## \[?v?${VERSION//./\\.}\]?( |$)" "$CHANGELOG" && die "CHANGELOG.md already has a section for $VERSION; nothing changed"

# Validate both sets before changing either history.
UPGRADE="$BASIC_ROOT/UPGRADING.md"
NOTES="$BASIC_ROOT/upgrading.d"
frags=()
notes=()
for folder in "$DIR" "$NOTES"; do
	[ ! -L "$folder" ] || die "unexpected fragment directory symlink: $folder"
	for f in "$folder"/*.md; do
		[ -e "$f" ] || [ -L "$f" ] || continue
		name=${f##*/}
		[ -f "$f" ] && [ ! -L "$f" ] || die "expected a regular file: $f"
		case "$name" in README.md | _intro.md) continue ;; esac
		[[ "$name" =~ ^[0-9]+\.(added|changed|fixed|security|upgrade)\.md$ ]] ||
			die "${folder##*/}/$name is not named <issue>.<added|changed|fixed|security|upgrade>.md"
		if [ "$folder" = "$DIR" ]; then
			frags[${#frags[@]}]=$f
		else
			grep -q '[^[:space:]]' "$f" || die "empty upgrade note: $name"
			notes[${#notes[@]}]=$name
		fi
	done
done
[ "${#frags[@]}" -gt 0 ] || die "no changelog fragments in changelog.d/; nothing to assemble"

TMP=$(mktemp -d "${TMPDIR:-/tmp}/changelog-assemble.XXXXXX") || die "cannot create staging directory"
trap 'rm -rf "$TMP"' EXIT

# Entries that still stand under [Unreleased]: only the five known subsections may exist there.
awk '/^## \[Unreleased\]/{u=1;next} u&&/^## /{exit} u&&/^### /{print substr($0,5)}' "$CHANGELOG" |
	while IFS= read -r h; do
		case "$h" in Added | Changed | Fixed | Security | "Upgrade notes") ;; *) echo "$h" >>"$TMP/unknown" ;; esac
	done
[ ! -s "$TMP/unknown" ] || die "[Unreleased] has the subsection '$(head -n 1 "$TMP/unknown")'; move it by hand before assembling"

# Text under [Unreleased] above the first subsection would be lost: refuse and name the line.
loose=$(awk '/^## \[Unreleased\]/{u=1;next} u&&/^## /{exit} u&&/^### /{exit} u&&/[^[:space:]]/{print NR": "$0; exit}' "$CHANGELOG")
[ -z "$loose" ] || die "CHANGELOG.md line $loose stands under [Unreleased] outside a subsection; move it by hand before assembling"

# unreleased_entries <Heading>: the lines of a subsection of [Unreleased] without surrounding blank lines.
unreleased_entries() {
	awk -v h="### $1" '/^## \[Unreleased\]/{u=1;next} u&&/^## /{exit} u&&/^### /{on=($0==h);next} u&&on{print}' "$CHANGELOG" |
		sed -e :a -e '/^[[:space:]]*$/{$d;N;ba' -e '}' | sed '/./,$!d'
}

SECTION="$TMP/section"
{
	printf '## [%s] - %s\n' "$VERSION" "$DATE"
	if [ -s "$DIR/_intro.md" ]; then
		printf '\n'
		sed -e :a -e '/^[[:space:]]*$/{$d;N;ba' -e '}' "$DIR/_intro.md"
	fi
	line=$(build_out_line)
	[ -z "$line" ] || printf '\n%s\n' "$line"
	for pair in "Added:added" "Changed:changed" "Fixed:fixed" "Security:security" "Upgrade notes:upgrade"; do
		heading=${pair%%:*}
		type=${pair##*:}
		body="$TMP/body-$type"
		# Carried-over and fragment entries are sorted together by issue number (stable).
		: >"$body"
		unreleased_entries "$heading" | while IFS= read -r line; do
			key=$(printf '%s' "$line" | grep -Eo '#[0-9]+' | tail -n 1 | tr -d '#')
			printf '%s\t%s\n' "${key:-0}" "$line"
		done >"$body.keyed"
		for f in $(for g in ${frags[@]+"${frags[@]}"}; do basename "$g"; done | grep "^[0-9]*\.$type\.md$"); do
			sed -e :a -e '/^[[:space:]]*$/{$d;N;ba' -e '}' "$DIR/$f" | sed -e '$a\' | grep -v '^$' | awk 'NR == 1 && !/^[-*] / { print "- " $0; next } { print }' | while IFS= read -r line; do
				printf '%s\t%s\n' "${f%%.*}" "$line"
			done >>"$body.keyed"
		done
		sort -s -t "$(printf '\t')" -k1,1n "$body.keyed" | cut -f2- >"$body"
		# a missing final newline of the last line must not glue entries together
		sed -e '$a\' "$body" | grep -v '^$' >"$body.clean" || true
		[ -s "$body.clean" ] || continue
		printf '\n### %s\n\n' "$heading"
		cat "$body.clean"
	done
} >"$SECTION"

# Keep Markdown blocks together, including blank lines and fenced examples.
if [ "${#notes[@]}" -gt 0 ] || [ -s "$NOTES/_intro.md" ]; then
	[ -f "$UPGRADE" ] && [ ! -L "$UPGRADE" ] && head -n 1 "$UPGRADE" | grep -q '^# ' ||
		die "UPGRADING.md needs a document title"
	grep -Eq "^## \\[?v?${VERSION//./\\.}\\]?( |$)" "$UPGRADE" && die "UPGRADING.md already has a section for $VERSION"
	{
		printf '## [%s] - %s\n' "$VERSION" "$DATE"
		if [ -s "$NOTES/_intro.md" ]; then
			printf '\n'
			awk '1' "$NOTES/_intro.md" || die "reading upgrade intro failed"
		fi
		if [ "${#notes[@]}" -gt 0 ]; then
			printf '%s\n' "${notes[@]}" | LC_ALL=C sort -n >"$TMP/order" || die "sorting notes failed"
			while IFS= read -r name; do
				printf '\n'
				awk '1' "$NOTES/$name" || die "reading $name failed"
			done <"$TMP/order"
		fi
	} >"$TMP/upgrade-section" || die "writing upgrade section failed"
	{
		head -n 1 "$UPGRADE" && printf '\n' && cat "$TMP/upgrade-section" && tail -n +2 "$UPGRADE"
	} >"$TMP/upgrade" || die "assembling upgrade history failed"
fi
indexes=()
for dir in extension-points api/topics; do
	[ -d "$BASIC_ROOT/docs/$dir" ] || continue
	"$(dirname "$0")/chapter-index.sh" "$dir" >"$TMP/${dir##*/}.index" || die "generating $dir index failed"
	indexes[${#indexes[@]}]=$dir
done

if [ "$DRY" = 1 ]; then
	cat "$SECTION"
	[ ! -f "$TMP/upgrade-section" ] || cat "$TMP/upgrade-section"
	for dir in ${indexes[@]+"${indexes[@]}"}; do cat "$TMP/${dir##*/}.index"; done
	exit 0
fi

awk -v sect="$SECTION" '
/^## \[Unreleased\]/ { print; print ""; while ((getline line < sect) > 0) print line; print ""; skip = 1; next }
skip && /^## / { skip = 0 }
!skip { print }
' "$CHANGELOG" >"$TMP/new" || die "assembling failed; nothing changed"
for dir in ${indexes[@]+"${indexes[@]}"}; do
	cat "$TMP/${dir##*/}.index" >"$BASIC_ROOT/docs/$dir/index.md" || die "writing $dir index failed"
done
if [ -f "$TMP/upgrade" ]; then
	cat "$TMP/upgrade" >"$UPGRADE" || die "writing UPGRADING.md failed"
fi
cat "$TMP/new" >"$CHANGELOG" || die "writing CHANGELOG.md failed"
for name in ${notes[@]+"${notes[@]}"}; do rm -f "$NOTES/$name"; done
rm -f "$NOTES/_intro.md"
for f in ${frags[@]+"${frags[@]}"}; do rm -f "$f"; done
rm -f "$DIR/_intro.md"
info "Release $VERSION assembled. CHANGELOG.md fragments: ${#frags[@]}. UPGRADING.md notes: ${#notes[@]}. Indexes refreshed: ${#indexes[@]}. Consumed fragments deleted."
