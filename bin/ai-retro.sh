#!/bin/bash
# Creates the retrospective of an issue (plan/10-foundation/10-tooling.md: R-10-10, R-10-12, R-10-17, AK-10-05).
# Usage: bin/ai-retro.sh [--fresh] <issue>
#   Creates $RETRO_DIR/<issue>.md from the template, fills in the figures from all ai-log entries with `issue: <issue>`
#   and prints the path (relative to the repository if it lies below it). If the file already exists, the
#   script aborts; nothing is overwritten. The agent fills in the fields Attempts to Follow-up by hand afterwards.
# Environment: AI_LOG_DIR (default ai-log/ of the main working copy), RETRO_DIR (default $BASIC_ROOT/docs/retro),
#   RETRO_TEMPLATE (default $BASIC_ROOT/docs/retro/_template.md), AI_LOG_NOW (epoch, tests only).
#
# Per file the header line `# <time> · <sender> → <recipient> (<model>)` is read (model after sender or
# recipient, both occur; without a readable header line the file name applies) and the first YAML block (session, issue,
# event, role, tokens). Files without a YAML block (legacy logs) belong to no issue and do not count.
#
# Figures:
#   Prompts per sender  entries with event prompt or subagent-prompt, grouped by sender (the task for a
#                       sub-agent counts for the sender claude-code or codex).
#   Sessions            number of distinct values of `session`.
#   Agents involved     all senders and recipients except adam, sorted, without duplicates.
#   Reviews             entries of the sender codex with event review or role review, review-pr, review-… , draft.
#   Review rounds       reviews posted: entries of the sender codex with role review-pr and verdict, once per round
#                       number (aborted runs do not count, R-10-17).
#   Wait time           sum of the gaps between the last answer to adam (recipient adam) and the next
#                       prompt from adam in the same issue, in minutes; the first prompt does not count. Time differences
#                       come from the timestamps of the file names, read as UTC: a switch between summer and
#                       winter time is ignored (deviation at most one hour). Same second: order by
#                       file name.
#   Tokens per agent    sum of input, output and cache_creation (if all three are missing, `total` applies); cache_read does
#                       not count, because every call reads the cache again and the sum would otherwise accumulate,
#                       split by sender of the entry: claude-code, subagent-* (all sub-agents together), codex,
#                       ollama.
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"

# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"
RETRO_DIR=${RETRO_DIR:-$BASIC_ROOT/docs/retro}
RETRO_TEMPLATE=${RETRO_TEMPLATE:-$BASIC_ROOT/docs/retro/_template.md}

usage() {
	printf 'Usage: bin/ai-retro.sh [--fresh] <issue>\n' >&2
}

FRESH=0
case "${1:-}" in
--fresh)
	FRESH=1
	shift
	;;
-h | --help)
	usage
	exit 0
	;;
esac
[ $# -eq 1 ] || {
	usage
	exit 2
}
ISSUE=$1
case "$ISSUE" in '' | *[!0-9]*) die_with 2 "Issue number expected (digits only)" ;; esac
ISSUE=$(printf '%s' "$ISSUE" | sed 's/^0*//')
[ -n "$ISSUE" ] || die_with 2 "Issue number must be greater than 0"

require_cmd jq awk node sed

TARGET="$RETRO_DIR/$ISSUE.md"
case "$TARGET" in
"$BASIC_ROOT"/*) SHOWN=${TARGET#"$BASIC_ROOT"/} ;;
*) SHOWN=$TARGET ;;
esac
[ ! -e "$TARGET" ] || die "$SHOWN already exists, nothing is overwritten"
[ -f "$RETRO_TEMPLATE" ] || die "Template missing: $RETRO_TEMPLATE"
[ -d "$AI_LOG_DIR" ] || die "Log directory missing: $AI_LOG_DIR"

# Shared jq definitions: timestamp from the file name, prompt/review detection, grouping of the sub-agents.
IFS= read -r -d '' JQ_DEFS <<'JQ' || true
def epoch: .stamp | strptime("%Y%m%d-%H%M%S") | mktime;
def is_prompt: .event == "prompt" or .event == "subagent-prompt";
def is_review: .sender == "codex" and (.event == "review" or (.role | test("^(review(-[a-z]+)?|draft)$")));
# Review rounds (R-10-17): review-pr answers with a verdict, i.e. reviews posted; aborted runs and
# intermediate states carry no verdict. A run that aborts after the verdict shares the round number with the retry
# and therefore counts once per number; legacy answers without a number count individually.
def review_rounds: map(select(.sender == "codex" and .role == "review-pr" and .verdict != ""))
	| map(if (.round | test("^[0-9]+$")) then "r" + .round else "f" + .file end) | unique | length;
def agent_group: if (.sender | startswith("subagent-")) then "subagent-*" else .sender end;
def token_sum:
	. as $e | [$e.tok.input, $e.tok.output, $e.tok.cache_creation] | map(select(. != null)) as $p
	| if ($p | length) > 0 then ($p | add) else ($e.tok.total // 0) end;
JQ

# Aggregation: one JSON object with all values (text ready formatted for the template).
IFS= read -r -d '' JQ_RETRO <<'JQ' || true
map(select(.issue == $issue and .sender != "" and .recipient != ""))
| map(. + {t: epoch}) | sort_by([.t, .file]) as $e
| ($e | map(select(is_prompt)) | group_by(.sender) | map("- \(.[0].sender): \(length)")) as $prompts
| ($e | map(select(.tok != null)) | map({g: agent_group, v: token_sum}) | group_by(.g)
	| map({g: .[0].g, n: (map(.v) | add)})
	| sort_by(. as $r | [(["claude-code", "subagent-*", "codex", "ollama"] | index($r.g)) // 9, $r.g])) as $tokens
| (reduce $e[] as $x ({last: null, sum: 0};
	if $x.recipient == "adam" then .last = $x.t
	elif $x.sender == "adam" and $x.event == "prompt" then
		(if .last != null then .sum += ([$x.t - .last, 0] | max) else . end) | .last = null
	else . end)) as $wait
| {
	entries: ($e | length),
	prompts_by_sender: (if ($prompts | length) == 0 then "- no prompts logged" else ($prompts | join("\n")) end),
	sessions: ($e | map(.session) | map(select(. != "" and . != "null")) | unique | length),
	agents: ($e | map(.sender, .recipient) | map(select(. != "" and . != "adam")) | unique | join(", ")
		| if . == "" then "none" else . end),
	reviews: ($e | map(select(is_review)) | length),
	review_rounds: ($e | review_rounds),
	wait_human: "\(($wait.sum / 60) | round) min",
	tokens: (if ($tokens | length) == 0 then "- no data in the log"
		else ($tokens | map("- \(.g): \(.n)")) + ["- Sum: \($tokens | map(.n) | add)"] | join("\n") end)
}
JQ

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/basic-retro.XXXXXX")
trap 'rm -rf "$TMP_DIR"' EXIT

node "$(dirname "$0")/lib/ai-log-days.mjs" "$AI_LOG_DIR" "${AI_LOG_STATS_ROOT:-$BASIC_ROOT}" "$(now_epoch)" "$FRESH" \
	>"$TMP_DIR/entries.jsonl" || die "ai-log in $AI_LOG_DIR not readable"
jq -s "$JQ_DEFS $JQ_RETRO" --arg issue "$ISSUE" "$TMP_DIR/entries.jsonl" >"$TMP_DIR/values.json" ||
	die "ai-log entries cannot be evaluated"

value() {
	jq -r --arg k "$1" '.[$k] | tostring' "$TMP_DIR/values.json"
}

[ "$(value entries)" != 0 ] || info "Warning: no entries with issue: $ISSUE in $AI_LOG_DIR, figures stay empty"

# Replace placeholders {{name}}: values via the environment (ENVIRON tolerates line breaks), replacement via index/substr,
# so that characters like & or \ in values stay unchanged. Nothing is evaluated.
RETRO_V_issue=$ISSUE \
	RETRO_V_created=$(fmt_epoch "$(now_epoch)" '%Y-%m-%d %H:%M:%S %Z') \
	RETRO_V_prompts_by_sender=$(value prompts_by_sender) \
	RETRO_V_sessions=$(value sessions) \
	RETRO_V_agents=$(value agents) \
	RETRO_V_reviews=$(value reviews) \
	RETRO_V_review_rounds=$(value review_rounds) \
	RETRO_V_wait_human=$(value wait_human) \
	RETRO_V_tokens=$(value tokens) \
	awk '
function replace_all(line, key, val,   out, p) {
	out = ""
	while ((p = index(line, key)) > 0) {
		out = out substr(line, 1, p - 1) val
		line = substr(line, p + length(key))
	}
	return out line
}
BEGIN { n = split("issue created prompts_by_sender sessions agents reviews review_rounds wait_human tokens", names, " ") }
{
	line = $0
	for (i = 1; i <= n; i++) line = replace_all(line, "{{" names[i] "}}", ENVIRON["RETRO_V_" names[i]])
	print line
}' "$RETRO_TEMPLATE" >"$TMP_DIR/retro.md" || die "Template cannot be processed"

mkdir -p "$RETRO_DIR"
# Exclusive creation (noclobber): nothing is overwritten even with concurrent calls.
(set -C && cat "$TMP_DIR/retro.md" >"$TARGET") 2>/dev/null || die "$SHOWN already exists, nothing is overwritten"
printf '%s\n' "$SHOWN"
