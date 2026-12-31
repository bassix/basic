# shellcheck shell=bash
# Callers own TMP and its cleanup. Every chunk includes the task; model output is data only.
ollama_parts() { # role task input output
	local role=$1 task=$2 input=$3 output=$4 limit size offset=0
	limit=$("$BASIC_ROOT/bin/ai-ollama.sh" --input-limit "$role") || return 1
	case "$limit" in '' | *[!0-9]*) return 1 ;; esac
	# A Unicode character occupies at most four UTF-8 bytes. Reserve task and message framing.
	size=$(((limit - ${#task} - 128) / 4))
	[ "$size" -gt 0 ] || return 1
	: >"$output"
	OLLAMA_PARTS=0
	while :; do
		jq -Rrsj --argjson start "$offset" --argjson size "$size" '.[$start:$start+$size]' "$input" >"$TMP/part"
		[ -s "$TMP/part" ] || break
		OLLAMA_PARTS=$((OLLAMA_PARTS + 1))
		printf '%s\n\n' "$task" >"$TMP/prompt"
		cat "$TMP/part" >>"$TMP/prompt"
		"$BASIC_ROOT/bin/ai-ollama.sh" "$role" "$TMP/prompt" >"$TMP/reply" || return 1
		if [ "$role" = translate ]; then
			jq -Rrsj 'rtrimstr("\n")' "$TMP/reply" >>"$output"
		else
			cat "$TMP/reply" >>"$output"
			[ -z "$(tail -c 1 "$TMP/reply")" ] || printf '\n' >>"$output"
		fi
		offset=$((offset + size))
	done
	[ "$role" != translate ] || printf '\n' >>"$output"
}
