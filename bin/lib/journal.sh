# shellcheck shell=bash
# Writes log entries ai-log/YYYY/MM/DD/YYYYMMDD-hhmmss-<sender>-<recipient>.md (R-10-01 to R-10-03) and finds them again.
# The name is the identity: it is printed and stored as ai-log/<name>, and readers also find it at the top of ai-log/.
# Shared by bin/ai-log.sh (hooks), bin/ai-codex.sh and bin/ai-ollama.sh (wrappers).
# Prerequisite: bin/lib/common.sh is loaded.
#
# Inputs as variables, then `journal_write <text-file>`:
#   J_AGENT      agent for the uniqueness key (claude-code, codex, ollama)
#   J_SENDER, J_RECIPIENT, J_MODEL, J_EVENT, J_SESSION, J_TURN
#   J_KEY_TURN   turn identifier for the key (default J_TURN), J_KEY_SUFFIX distinguishes sub-agents
#   J_SEQ        sequence number of similar messages in the turn (key and YAML `seq`, optional)
#   J_ANSWERS    file name of the answered message or empty
#   J_EXTRA      further YAML lines (optional), J_NOTE_FILE file for `## Log note` (optional)
#   J_EPOCH      time of the message (default: now)
# Result: JOURNAL_FILE (ai-log/<name>.md, without the day folder) and JOURNAL_DUP (1 if the key was already written).

# One log for all worktrees (#50): entries and state live in the main working copy, also when the hook or wrapper
# runs from .cache/worktrees/<n>; a log inside a worktree would be invisible to the control room and lost with it.
AI_LOG_DIR=$(main_path "${AI_LOG_DIR:-ai-log}")
AI_LOG_STATE_DIR=$(main_path "${AI_LOG_STATE_DIR:-.cache/ai-log}")
# JOURNAL_CWD: the directory the agent works in (hook field `cwd`); wrappers leave it empty and use their own.
JOURNAL_CWD=${JOURNAL_CWD:-}

# journal_day <name> prints the day folder YYYY/MM/DD of a log name, nothing for a name without a date.
journal_day() {
	case "$1" in
	[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-*) printf '%s/%s/%s' "${1:0:4}" "${1:4:2}" "${1:6:2}" ;;
	esac
}

# journal_day_linked <day>: true if a part of the day folder is a symbolic link; links are never followed.
journal_day_linked() {
	[ -L "$AI_LOG_DIR/${1%/*/*}" ] || [ -L "$AI_LOG_DIR/${1%/*}" ] || [ -L "$AI_LOG_DIR/$1" ]
}

# The one pattern of a log name (date, time, sender, recipient), used by the job `ai-log` and bin/ai-log-sort.sh.
JOURNAL_NAME_TAIL='-[0-9]{6}-[a-z0-9]+(-[a-z0-9]+)+\.md'
JOURNAL_NAME_ERE="[0-9]{8}$JOURNAL_NAME_TAIL"

# journal_is_entry <path>: a regular file; a link is never an entry.
journal_is_entry() {
	[ -f "$1" ] && [ ! -L "$1" ]
}

# journal_held <name>: true if anything, also a link, holds the name in either layout.
journal_held() {
	local day
	[ -e "$AI_LOG_DIR/$1" ] || [ -L "$AI_LOG_DIR/$1" ] && return 0
	day=$(journal_day "$1")
	[ -n "$day" ] && { [ -e "$AI_LOG_DIR/$day/$1" ] || [ -L "$AI_LOG_DIR/$day/$1" ]; }
}

# journal_path <name> prints the path of an existing entry (day folder first, then the top folder) or, without one,
# the place where a new one belongs. It fails and prints nothing if the name is held by something that is no entry.
journal_path() {
	local name=$1 day file=''
	day=$(journal_day "$name")
	if [ -n "$day" ] && ! journal_day_linked "$day"; then
		file="$AI_LOG_DIR/$day/$name"
		if journal_is_entry "$file"; then
			printf '%s' "$file"
			return 0
		fi
	fi
	if journal_is_entry "$AI_LOG_DIR/$name"; then
		printf '%s' "$AI_LOG_DIR/$name"
		return 0
	fi
	journal_held "$name" && return 1
	printf '%s' "${file:-$AI_LOG_DIR/$name}"
}

# journal_list prints the NUL-separated paths of all entries in both layouts: regular files with a date, no links,
# each name once. The top is listed first, so that a file moved meanwhile is seen twice and never missed.
journal_list() {
	[ -d "$AI_LOG_DIR" ] || return 0
	(
		cd "$AI_LOG_DIR" || exit 1
		find . -maxdepth 1 -type f -name '[0-9]*-*.md' ! -name $'*\n*' || exit 1
		find . -mindepth 4 -maxdepth 4 -type f -path './[0-9][0-9][0-9][0-9]/[0-9][0-9]/[0-9][0-9]/*' \
			-name '[0-9]*-*.md' ! -name $'*\n*'
	) | LOG_ROOT=$AI_LOG_DIR awk -F/ '
		# ./YYYY/MM/DD/<name> counts only if the name has the date of its folder.
		NF == 5 && index($5, $2 $3 $4 "-") != 1 { next }
		{ path[$NF] = ENVIRON["LOG_ROOT"] substr($0, 2) }
		END { for (name in path) print path[name] }' | tr '\n' '\0'
}

journal_reset() {
	J_AGENT='' J_SENDER='' J_RECIPIENT='' J_MODEL='' J_EVENT='' J_SESSION='' J_TURN=''
	J_KEY_TURN='' J_KEY_SUFFIX='' J_SEQ='' J_ANSWERS='' J_EXTRA='' J_NOTE_FILE='' J_EPOCH=''
	JOURNAL_FILE='' JOURNAL_DUP=0
}
journal_reset

# journal_secret_values <output-file> collects values of secret keys from .env and the environment (mode 600), also from
# commented-out lines (`#GITEA_TOKEN=…`, the human's reserve token per #3, point 1a). Quotes are removed as
# in env_value (common.sh) so that the bare value is recognized.
journal_secret_values() (
	set -o pipefail
	local out=$1 pattern='^[[:space:]]*#?[[:space:]]*[A-Za-z0-9_]*(TOKEN|PASSWORD|SECRET|KEY|DSN)[A-Za-z0-9_]*='
	: >"$out" || return 1
	chmod 600 "$out" || return 1
	{
		if [ -f "$BASIC_ROOT/.env" ]; then LC_ALL=C awk -v pattern="$pattern" '$0 ~ pattern' "$BASIC_ROOT/.env" || exit 1; fi
		env | LC_ALL=C awk -v pattern="$pattern" '$0 ~ pattern'
	} 2>/dev/null | while IFS= read -r line; do
		line=${line#*=}
		line=${line%\"}
		line=${line#\"}
		line=${line%\'}
		line=${line#\'}
		if [ "${#line}" -ge 8 ]; then printf '%s\n' "$line" || exit 1; fi
	done >>"$out"
)

# Never pass a partial selection to jq, even when the caller ignores the exit status.
journal_prepare_secrets() {
	local file
	if file=$(mktemp "${TMPDIR:-/tmp}/basic-secrets.XXXXXX") && journal_secret_values "$file"; then
		printf '%s\n' "$file"
		return 0
	fi
	if [ -n "$file" ]; then rm -f "$file"; fi
	printf '%s\n' 'Journal secret selection failed, output withheld.' >&2
	return 1
}

# Redaction rules as jq function `redact` over $sec: values of secret keys verbatim, then known
# token patterns (skill security, secrets and logs). Key names case-insensitive; quoted
# values may contain escaped characters, also multiply escaped (JSON in JSON); plus JSON pairs `"…password…": "…"`.
# An unquoted value of 8 or more characters is redacted as a whole up to the next whitespace, whatever characters it contains,
# even if a known part of it has already been replaced (`[REDACTED]!rest`). Only whole references and
# placeholders are exempt: `$(…`, `${…`, `$NAME` in uppercase, `<…>`.
JOURNAL_REDACT_DEF='
def redact:
	reduce ($sec | split("\n") | map(select(length >= 8)) | unique | sort_by(-length) | .[]) as $s
		(.; split($s) | join("[REDACTED]"))
	| gsub("(?<![A-Za-z0-9_])(?<k>[A-Za-z0-9_]*(PASSWORD|SECRET|TOKEN|KEY|DSN)[A-Za-z0-9_]*)=(?<q>[\"'"'"'])[A-Za-z0-9+/=_.:@-]{16,}"; "\(.k)=\(.q)[REDACTED]"; "i")
	| gsub("(?<![A-Za-z0-9_])(?<k>[A-Za-z0-9_]*(PASSWORD|SECRET|TOKEN|KEY|DSN)[A-Za-z0-9_]*)=(?![\"'"'"'`]|\\$\\(|\\$\\{|(?-i:\\$[A-Z_][A-Z0-9_]*)(?!\\S)|<[^>\\s]*>(?!\\S))\\S{8,}"; "\(.k)=[REDACTED]"; "i")
	| gsub("(?<![A-Za-z0-9_])(?<k>[A-Za-z0-9_]*(PASSWORD|SECRET|TOKEN|KEY|DSN)[A-Za-z0-9_]*)=(?<q>\\\\*\")(?:[^\"\\\\\\n]|\\\\.){6,}\\\\*\""; "\(.k)=\(.q)[REDACTED]\(.q)"; "i")
	| gsub("(?<k>\"[A-Za-z0-9_]*(PASSWORD|SECRET|TOKEN|KEY|DSN)[A-Za-z0-9_]*\"\\s*:\\s*)\"(?:[^\"\\\\\\n]|\\\\.){6,}\""; "\(.k)\"[REDACTED]\""; "i")
	| gsub("(?<![A-Za-z0-9_])(?<k>[A-Za-z0-9_]*(PASSWORD|SECRET|TOKEN|KEY|DSN)[A-Za-z0-9_]*)='"'"'[^'"'"'\\n]{6,}'"'"'"; "\(.k)='"'"'[REDACTED]'"'"'"; "i")
	| gsub("(?<p>[Aa]uthorization: *(token|Bearer|Basic) +)[A-Za-z0-9._~+/=-]{8,}"; "\(.p)[REDACTED]")
	| gsub("(?<p>://[^/\\s:@]+:)[^@\\s/]{3,}@"; "\(.p)[REDACTED]@")
	| gsub("(sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})"; "[REDACTED]")
	| gsub("-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----"; "[REDACTED PRIVATE KEY]");
'

# journal_redact <input> <output> replaces secrets with [REDACTED]; JOURNAL_REDACTED=1 if anything was replaced.
journal_redact() {
	local in=$1 out=$2 secrets
	JOURNAL_REDACTED=1
	secrets=$(journal_prepare_secrets) || { rm -f "$out"; return 1; }
	if ! jq -Rrsj --rawfile sec "$secrets" "$JOURNAL_REDACT_DEF redact" <"$in" >"$out"; then
		rm -f "$secrets" "$out"
		return 1
	fi
	rm -f "$secrets"
	if cmp -s "$in" "$out"; then JOURNAL_REDACTED=0; else JOURNAL_REDACTED=1; fi
}

# journal_redact_stream redacts stdin line by line to stdout before anything goes to disk (JSONL streams).
# JSON lines are decoded and each string is redacted individually so that JSON escaping does not bypass the patterns.
journal_redact_stream() {
	local secrets rc
	secrets=$(journal_prepare_secrets) || return 1
	jq -R -r --unbuffered --rawfile sec "$secrets" "$JOURNAL_REDACT_DEF"'
		. as $line | (try fromjson catch null) as $json
		| if $json == null then ($line | redact)
		else ($json | walk(if type == "string" then redact else . end) | tojson) end'
	rc=$?
	rm -f "$secrets"
	return "$rc"
}

# journal_redact_json <input> <output> redacts a JSON document: each string is redacted after decoding so that
# JSON escaping (also \uXXXX) does not bypass the patterns. Not valid JSON: exit 1, no output.
journal_redact_json() {
	local in=$1 out=$2 secrets rc
	secrets=$(journal_prepare_secrets) || { rm -f "$out"; return 1; }
	jq --rawfile sec "$secrets" "$JOURNAL_REDACT_DEF"' walk(if type == "string" then redact else . end)' "$in" >"$out" 2>/dev/null
	rc=$?
	rm -f "$secrets"
	[ "$rc" -eq 0 ] || rm -f "$out"
	return "$rc"
}

# journal_key_marker prints the path of the marker file for (agent, session, turn, event, seq).
# answer and review count as the same event (hook "Stop" and wrapper answer).
journal_key_marker() {
	local event=$J_EVENT hash
	[ "$event" = review ] && event=answer
	hash=$(printf '%s|%s|%s|%s|%s|%s' "$J_AGENT" "$J_SESSION" "${J_KEY_TURN:-$J_TURN}" "$event" "$J_SEQ" "$J_KEY_SUFFIX" |
		git hash-object --stdin) || return 1
	printf '%s/keys/%s' "$AI_LOG_STATE_DIR" "$hash"
}

# journal_name_part <text> prints a name part for the file name; if it contains a secret, it is called `redacted`.
journal_name_part() {
	local raw clean
	raw=$(mktemp "${TMPDIR:-/tmp}/basic-journal.XXXXXX") || return 1
	if ! printf '%s' "$1" >"$raw" || ! journal_redact "$raw" "$raw.red"; then
		rm -f "$raw" "$raw.red"
		return 1
	fi
	if [ "$JOURNAL_REDACTED" = 1 ]; then clean=redacted; else clean=$(sanitize_name "$1"); fi
	rm -f "$raw" "$raw.red"
	printf '%s' "${clean:-unknown}"
}

# A later successful command must never hide an earlier read or write failure.
journal_assemble_entry() {
	local body=$1 session header=$3 issue=$4 last
	session=$(sanitize_id "$2") || return 1
	printf '# %s · %s → %s (%s)\n\n' "$header" "$J_SENDER" "$J_RECIPIENT" "${J_MODEL:-unknown}" || return 1
	printf '```yaml\nsession: %s\nturn: %s\nissue: %s\nevent: %s\nanswers: %s\n' \
		"$session" "${J_TURN:-null}" "$issue" "$J_EVENT" "${J_ANSWERS:-null}" || return 1
	[ -z "$J_SEQ" ] || printf 'seq: %s\n' "$J_SEQ" || return 1
	[ -z "$J_EXTRA" ] || printf '%s\n' "$J_EXTRA" || return 1
	printf '```\n\n' || return 1
	[ -f "$body" ] && [ -r "$body" ] || return 1
	if [ -s "$body" ]; then
		cat "$body" || return 1
		last=$(tail -c 1 "$body") || return 1
		[ -z "$last" ] || printf '\n' || return 1
	else
		printf '(empty)\n' || return 1
	fi
	if [ -n "$J_NOTE_FILE" ] && [ -s "$J_NOTE_FILE" ]; then
		printf '\n## Log note\n\n' || return 1
		cat "$J_NOTE_FILE" || return 1
	fi
}

# Prepare the entire masked entry before publishing either the entry or its marker.
journal_mask_entry() {
	local entry=$1 tmp=$2
	journal_redact "$entry" "$tmp" && [ -s "$tmp" ] || return 1
	if [ "$JOURNAL_REDACTED" = 1 ]; then
		# Note before the end of the YAML block (first ``` line after the opening one)
		awk 'BEGIN { y = 0 } /^```yaml$/ && y == 0 { y = 1; print; next }
			/^```$/ && y == 1 { print "redacted: true"; y = 2 } { print }' "$tmp" >"$entry" &&
			[ -s "$entry" ] && mv -f "$entry" "$tmp" || return 1
	fi
}

# An optional public session alias keeps the original session solely in the idempotency key.
# State is never written behind a link: an entry is then written without a marker, a receipt stays with its source.
journal_write() {
	local body=$1 marker epoch stamp header issue tmp entry sender recipient publication
	JOURNAL_FILE='' JOURNAL_DUP=0
	mkdir -p "$AI_LOG_DIR" || return 1
	marker=$(journal_key_marker) || return 1
	epoch=${J_EPOCH:-$(now_epoch)}
	stamp=$(fmt_epoch "$epoch" '%Y%m%d-%H%M%S')
	header=$(fmt_epoch "$epoch" '%Y-%m-%d %H:%M:%S %Z')
	issue=$(current_issue "${JOURNAL_CWD:-$PWD}")
	# Assemble the whole entry (header line, YAML, text, note) and only then redact it as a whole.
	tmp='' entry=''
	tmp=$(mktemp "${TMPDIR:-/tmp}/basic-journal.XXXXXX") &&
		entry=$(mktemp "${TMPDIR:-/tmp}/basic-journal.XXXXXX") &&
		journal_assemble_entry "$body" "${2:-${J_SESSION:-unknown}}" "$header" "$issue" >"$entry" &&
		journal_mask_entry "$entry" "$tmp" &&
		sender=$(journal_name_part "$J_SENDER") && recipient=$(journal_name_part "$J_RECIPIENT") || {
		rm -f "$entry" "$tmp"
		info "ai-log: assembly or masking failed, entry not written"
		return 1
	}
	rm -f "$entry"
	local rc=0
	publication=$(python3 "$(dirname "${BASH_SOURCE[0]}")/journal-receipt.py" "$AI_LOG_DIR" "$marker" \
		"$stamp-$sender-$recipient" "$tmp" "${2:-}" "$J_EVENT" "$JOURNAL_NAME_ERE") || rc=$?
	rm -f "$tmp"
	[ "$rc" -eq 0 ] || return "$rc"
	JOURNAL_FILE="ai-log/${publication#* }" JOURNAL_DUP=${publication%% *}
}
