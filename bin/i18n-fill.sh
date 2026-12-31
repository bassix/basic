#!/bin/bash
# Usage: bin/i18n-fill.sh [en-file...] (default: every frontend/libs/*/i18n/en/*.json)
# Fill missing or English Transloco leaves. Stage all files before replacing any; review the resulting diff.
set -eu -o pipefail
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/ollama-helpers.sh"
require_cmd jq
TMP=$(mktemp -d "${TMPDIR:-/tmp}/basic-i18n.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
n=0
: >"$TMP/targets"
while IFS= read -r -d '' source; do
	for lang in de pl fr es nl it; do
		target="${source%/en/*}/$lang/${source##*/}"
		[ ! -f "$target" ] || jq -e 'type == "object"' "$target" >/dev/null
		n=$((n + 1))
		if [ -f "$target" ]; then cp "$target" "$TMP/file-$n"; else echo '{}' >"$TMP/file-$n"; fi
		while IFS= read -r path; do
			jq -rj --argjson path "$path" 'getpath($path)' "$source" >"$TMP/text"
			if ! ollama_parts translate "Translate to $lang. Return only the translation. Preserve all {{placeholders}}, markup and whitespace." "$TMP/text" "$TMP/translation"; then
				info 'NOTE i18n-fill: Ollama unavailable or failed; no language files changed'; exit 0
			fi
			# The translate role appends "---" plus uncertainty remarks after the draft: keep the draft only.
			awk '/^---[[:space:]]*$/ {exit} {print}' "$TMP/translation" | jq -Rsj 'rtrimstr("\n") | rtrimstr("\n")' >"$TMP/draft"
			mv "$TMP/draft" "$TMP/translation"
			if ! jq -en --rawfile original "$TMP/text" --rawfile result "$TMP/translation" '
				def placeholders: [scan("\\{\\{[^}]*\\}\\}")] | sort;
				($result | test("\\S")) and (($original | placeholders) == ($result | placeholders))' >/dev/null; then
				info 'NOTE i18n-fill: invalid translation placeholders; no language files changed'; exit 0
			fi
			jq --argjson path "$path" --rawfile text "$TMP/translation" 'setpath($path; $text | rtrimstr("\n"))' "$TMP/file-$n" >"$TMP/updated"
			mv "$TMP/updated" "$TMP/file-$n"
		done < <(jq -cn --slurpfile src "$source" --slurpfile dst "$TMP/file-$n" '
			$src[0] | paths(strings) as $p | getpath($p) as $v |
			select(($dst[0] | getpath($p)) == null or ($dst[0] | getpath($p)) == $v) | $p')
		printf '%s\n' "$target" >>"$TMP/targets"
	done
done < <(if [ $# -gt 0 ]; then printf '%s\0' "$@"; else find "$BASIC_ROOT/frontend/libs" -path '*/i18n/en/*.json' -type f -print0; fi)
n=0
while IFS= read -r target; do
	n=$((n + 1)); mkdir -p "${target%/*}"
	[ -f "$target" ] && cmp -s "$target" "$TMP/file-$n" && continue
	cp "$TMP/file-$n" "$target"
done <"${TMP}/targets"
info 'i18n-fill: review the diff and run the existing i18n completeness check'
