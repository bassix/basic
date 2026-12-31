#!/bin/bash
# Per-locale translation of one Transloco file with a deterministic check, no crew (#946).
# Usage: bin/ai-ollama.sh translate-set [--overwrite] <en-file.json> [lang,lang,…]   (default: de,pl,fr,es,nl,it)
#   Every locale is one `bin/ai-ollama.sh translate` call; the answer is accepted only when it is valid JSON with the same
#   key set as the source, no empty values and the same placeholders ({{x}} and {x}) per value. A failed check is fed back
#   once; a second failure leaves that locale untouched and the run ends with exit 1. The result goes to the sibling
#   directory <lang>/ of the source's en/ directory; existing files are kept unless --overwrite is given.
#   Runs under the Ollama lock and unloads the model at the end. Exit: 0 all written, 1 a locale failed, 2 Ollama unavailable.
set -u
. "$(dirname "$0")/common.sh"
. "$BASIC_ROOT/bin/lib/ollama-lock.sh"

# translate_check <source.json> <result.json> prints one problem per line; no output means accepted.
translate_check() {
	jq -rn --slurpfile src "$1" --slurpfile dst "$2" '
		def ph: [scan("\\{\\{[^}]*\\}\\}|\\{[A-Za-z0-9_]+\\}")] | sort;
		def leaves: [paths(scalars) as $p | {k: ($p | map(tostring) | join(".")), v: getpath($p)}];
		($src[0] | leaves) as $s | ($dst[0] | leaves) as $d |
		($s | map(.k)) as $sk | ($d | map(.k)) as $dk |
		(($sk - $dk)[] | "missing key: \(.)"),
		(($dk - $sk)[] | "unexpected key: \(.)"),
		($s[] | . as $a | ($d[] | select(.k == $a.k)) as $b |
			if ($a.v | type) == "string" and (($b.v | type) != "string" or ($b.v | test("\\S") | not)) and ($a.v | test("\\S"))
			then "empty or non-string value: \($a.k)"
			elif ($a.v | type) == "string" and ($b.v | type) == "string" and ($a.v | ph) != ($b.v | ph)
			then "placeholders differ at \($a.k): expected \($a.v | ph | join(" "))"
			else empty end)' 2>&1
}

# translate_draft <raw-answer> <draft.json> keeps the draft: drops the "---" remarks and code-fence lines.
translate_draft() {
	awk '/^---[[:space:]]*$/ {exit} /^```/ {next} {print}' "$1" >"$2"
}

main() {
	local root overwrite=0 source langs lang target attempt feedback failed=0 rc dir base model
	[ "${1:-}" != --overwrite ] || { overwrite=1; shift; }
	source=${1:-}
	langs=${2:-de,pl,fr,es,nl,it}
	[ $# -ge 1 ] && [ $# -le 2 ] && [ -f "$source" ] || die 'Usage: bin/ai-ollama.sh translate-set [--overwrite] <en-file.json> [lang,lang,…]'
	jq -e 'type == "object"' "$source" >/dev/null 2>&1 || die "$source is not a JSON object"
	root=$(cd "$BASIC_ROOT" && pwd -P)
	[ ! -L "$source" ] && case "$(cd "$(dirname "$source")" && pwd -P)/" in "$root"/*) ;; *) false ;; esac || die "$source is outside the repository or a symlink: refused"
	case "$source" in */en/*.json) ;; *) die "$source: expected a path of the form …/en/<file>.json" ;; esac
	case "$langs" in '' | *[!a-z,]*) die "Locales '$langs': lower-case codes separated by commas" ;; esac
	base=$(env_value OLLAMA_BASE_URL)
	base=${base:-http://localhost:11434}
	base=${base%/}
	model=$(env_value OLLAMA_MODEL)
	model=${model:-gemma4:12b}
	printf '%s\n' "$base" | grep -Eq '^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$' || die "OLLAMA_BASE_URL '$base' is not local"
	TMP=$(mktemp -d "${TMPDIR:-/tmp}/basic-translate-set.XXXXXX")
	trap 'ollama_lock_release; rm -rf "$TMP"' EXIT
	ollama_lock_acquire translate-set
	for lang in $(printf '%s' "$langs" | tr ',' ' '); do
		[ "$lang" != en ] || continue
		dir=${source%/en/*}/$lang
		target=$dir/${source##*/}
		if [ -f "$target" ] && [ "$overwrite" = 0 ]; then info "$lang: $target exists, kept (--overwrite replaces it)"; continue; fi
		feedback=''
		for attempt in 1 2; do
			printf 'Translate to %s. Return only the translated JSON object: same keys, translated values only. Preserve all {{placeholders}} and {name} placeholders, markup and whitespace. No empty values.\n%s' \
				"$lang" "$feedback" >"$TMP/prompt"
			"$BASIC_ROOT/bin/ai-ollama.sh" translate "$TMP/prompt" "$source" >"$TMP/raw"
			rc=$?
			if [ "$rc" -ne 0 ]; then
				ollama_unload "$base" "$model"
				die_with "$rc" "translate-set: ai-ollama.sh failed for $lang (exit $rc)"
			fi
			translate_draft "$TMP/raw" "$TMP/draft.json"
			if jq -e 'type == "object"' "$TMP/draft.json" >/dev/null 2>&1; then
				translate_check "$source" "$TMP/draft.json" >"$TMP/problems"
			else
				echo 'the answer is not one valid JSON object' >"$TMP/problems"
			fi
			[ -s "$TMP/problems" ] || break
			feedback=$(printf '\nYour previous answer was rejected:\n'; head -n 20 "$TMP/problems"; printf 'Fix exactly these problems and answer again.\n')
		done
		if [ -s "$TMP/problems" ]; then
			info "$lang: rejected after retry, nothing written: $(head -n 3 "$TMP/problems" | tr '\n' ';')"
			failed=1
			continue
		fi
		mkdir -p "$dir"
		jq . "$TMP/draft.json" >"$target"
		info "$lang: written $target"
	done
	ollama_unload "$base" "$model"
	[ "$failed" = 0 ] || exit 1
	info 'translate-set: review the diff and run the i18n completeness check'
}

main "$@"
