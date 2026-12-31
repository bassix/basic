#!/bin/bash
# Figures from ai-log and Gitea (plan/10-foundation/10-tooling.md: R-10-11, R-10-17; metric for "second run
# faster" and "only H2 and H3", plan/00-way-of-working.md).
# Usage: bin/ai-log-stats.sh [--since <YYYY-MM-DD>] [--no-gitea] [--fresh]
#   --since    only entries from this date (date from the file name); also filters the release issues by creation
#   --no-gitea no query; the Gitea part reads "n/a (without Gitea)" (likewise with an empty GITEA_TOKEN)
# Environment: AI_LOG_DIR (default ai-log/ of the main working copy), RETRO_DIR (default $BASIC_ROOT/docs/retro), MCR_APPROVERS
#   (Gitea logins of the humans, comma-separated), GITEA_TOKEN, GITEA_URL, GITEA_OWNER, GITEA_REPO.
#
# Part 1, table per issue (only entries with an issue number; read files like bin/ai-retro.sh):
#   Prompts        entries with event prompt or subagent-prompt, all senders together (per sender: ai-retro.sh).
#   Sessions       number of distinct values of `session`.
#   Reviews        entries of the sender codex with event review or role review, review-pr, review-…, draft.
#   Review rounds  reviews posted (role review-pr with verdict, once per round number; R-10-17).
#   Tokens         sum of input, output, cache_creation (without cache_read, which accumulates per call; if all three
#                  are missing, `total` applies) of the senders
#                  claude-code and subagent-* (budget guideline 2 million per work package); the consumption of Codex and
#                  Ollama counts separately and is shown in parentheses after it.
#   Retro          yes if $RETRO_DIR/<issue>.md exists.
#
# Part 2, per release from Gitea (GET /issues?state=all&type=issues&limit=50, paged):
#   Release issue  title starts with "Release v".
#   Acceptance→approval  minutes between the first comment with "Ready for acceptance" and the first later one with "Approval"
#                  (case-insensitive; if MCR_APPROVERS is set, only a comment by one of these logins counts
#                  as approval, so that a note by the agent does not count as approval).
#   H3 questions   issues with label type:decision in the same milestone as the release issue (H3).
#   H3 wait time   sum of the minutes from creation of each H3 question to the first comment by a login from
#                  MCR_APPROVERS; questions still unanswered are shown as "(n open)" after it, without
#                  MCR_APPROVERS "n/a".
# Time differences from file names are read as UTC: a switch between summer and winter time is ignored.
# The token is only in a header file with mode 600 (gitea_api), never in output or process list.
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"

# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"
RETRO_DIR=${RETRO_DIR:-$BASIC_ROOT/docs/retro}

usage() {
	printf 'Usage: bin/ai-log-stats.sh [--since <YYYY-MM-DD>] [--no-gitea] [--fresh]\n' >&2
}

FRESH=0
SINCE=''
USE_GITEA=1
while [ $# -gt 0 ]; do
	case "$1" in
	--since)
		[ $# -ge 2 ] || die_with 2 "--since expects a date (YYYY-MM-DD)"
		SINCE=$2
		shift
		;;
	--since=*) SINCE=${1#--since=} ;;
	--fresh) FRESH=1 ;;
	--no-gitea) USE_GITEA=0 ;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		usage
		die_with 2 "unknown option"
		;;
	esac
	shift
done
if [ -n "$SINCE" ]; then
	printf '%s' "$SINCE" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' || die_with 2 "--since expects a date (YYYY-MM-DD)"
fi

require_cmd jq awk node sed grep
[ -d "$AI_LOG_DIR" ] || die "Log directory missing: $AI_LOG_DIR"

# jq definitions for ai-log (as in bin/ai-retro.sh) and for Gitea timestamps (RFC 3339 with zone → epoch).
IFS= read -r -d '' JQ_DEFS <<'JQ' || true
def epoch: .stamp | strptime("%Y%m%d-%H%M%S") | mktime;
def is_prompt: .event == "prompt" or .event == "subagent-prompt";
def is_review: .sender == "codex" and (.event == "review" or (.role | test("^(review(-[a-z]+)?|draft)$")));
# Review rounds (R-10-17): review-pr answers with a verdict, i.e. reviews posted; aborted runs and
# intermediate states carry no verdict. A run that aborts after the verdict shares the round number with the retry
# and therefore counts once per number; legacy answers without a number count individually.
def review_rounds: map(select(.sender == "codex" and .role == "review-pr" and .verdict != ""))
	| map(if (.round | test("^[0-9]+$")) then "r" + .round else "f" + .file end) | unique | length;
def token_sum:
	. as $e | [$e.tok.input, $e.tok.output, $e.tok.cache_creation] | map(select(. != null)) as $p
	| if ($p | length) > 0 then ($p | add) else ($e.tok.total // 0) end;
def ts:
	capture("^(?<d>[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\\.[0-9]+)?(?<z>Z|[+-][0-9]{2}:[0-9]{2})$")
	| ((.d + "Z") | fromdateiso8601)
		- (if .z == "Z" then 0
			else ((.z[1:3] | tonumber) * 3600 + (.z[4:6] | tonumber) * 60) * (if .z[0:1] == "-" then -1 else 1 end) end);
def logins: split(",") | map(gsub("^\\s+|\\s+$"; "") | ascii_downcase) | map(select(length > 0));
def login_in($list): (.user.login // "" | ascii_downcase) as $l | any($list[]; . == $l);
JQ

# One line per issue: issue, prompts, sessions, reviews, review rounds, tokens (ready text).
IFS= read -r -d '' JQ_ROWS <<'JQ' || true
map(select(.issue | test("^[0-9]+$")))
| map(select(.sender != "" and .recipient != ""))
| (if $since != "" then map(select(.stamp[0:8] >= $since)) else . end)
| group_by(.issue) | sort_by(.[0].issue | tonumber)
| .[]
| . as $e
| ($e | map(select(.tok != null)
		| {own: (.sender == "claude-code" or (.sender | startswith("subagent-"))), v: token_sum})) as $tk
| ($tk | map(select(.own) | .v) | add // 0) as $own
| ($tk | map(select(.own | not) | .v) | add // 0) as $other
| [ $e[0].issue,
	($e | map(select(is_prompt)) | length),
	($e | map(.session) | map(select(. != "" and . != "null")) | unique | length),
	($e | map(select(is_review)) | length),
	($e | review_rounds),
	(if $other > 0 then "\($own) (+\($other) Codex/Ollama)" else "\($own)" end)
] | @tsv
JQ

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/basic-stats.XXXXXX")
trap 'rm -rf "$TMP_DIR"' EXIT

node "$(dirname "$0")/lib/ai-log-days.mjs" "$AI_LOG_DIR" "${AI_LOG_STATS_ROOT:-$BASIC_ROOT}" "$(now_epoch)" "$FRESH" \
	>"$TMP_DIR/entries.jsonl" || die "ai-log in $AI_LOG_DIR not readable"
jq -s -r "$JQ_DEFS $JQ_ROWS" --arg since "$(printf '%s' "$SINCE" | tr -d '-')" "$TMP_DIR/entries.jsonl" \
	>"$TMP_DIR/rows.tsv" || die "ai-log entries cannot be evaluated"

printf '## Per issue\n\n'
if [ -n "$SINCE" ]; then
	printf 'Entries from %s.\n\n' "$SINCE"
fi
printf '| Issue | Prompts | Sessions | Reviews | Review rounds | Tokens | Retro |\n'
printf '|---|---|---|---|---|---|---|\n'
rows=0
while IFS="$(printf '\t')" read -r issue prompts sessions reviews rounds tokens; do
	[ -n "$issue" ] || continue
	retro=no
	[ -f "$RETRO_DIR/$issue.md" ] && retro=yes
	printf '| %s | %s | %s | %s | %s | %s | %s |\n' "$issue" "$prompts" "$sessions" "$reviews" "$rounds" "$tokens" "$retro"
	rows=$((rows + 1))
done <"$TMP_DIR/rows.tsv"
[ "$rows" -gt 0 ] || printf '| – | – | – | – | – | – | – |\n\nNo entries with an issue number found.\n'
printf '\nTokens: claude-code and sub-agents (budget guideline 2 million per work package), Codex and Ollama separately in parentheses.\n'

# --- Part 2: wait time for the human per release (Gitea) ----------------------------------------------------------

printf '\n## Wait time for the human per release\n\n'
if [ "$USE_GITEA" != 1 ] || [ -z "$(env_value GITEA_TOKEN)" ]; then
	printf 'n/a (without Gitea)\n'
	exit 0
fi

# gitea_get_all <path> <query> prints all pages (50 entries each = Gitea default MAX_RESPONSE_ITEMS, at most 40 pages) as
# one JSON array. Numbers and IDs from the responses are checked for digits before being used in a path.
gitea_get_all() {
	local path=$1 query=$2 page=1 out count pages
	pages=$(mktemp "$TMP_DIR/pages.XXXXXX")
	while [ "$page" -le 40 ]; do
		out=$(gitea_api GET "$path?$query&page=$page" 2>/dev/null) || return 1
		count=$(printf '%s' "$out" | jq -e 'if type == "array" then length else error("not an array") end' 2>/dev/null) ||
			return 1
		printf '%s\n' "$out" >>"$pages"
		[ "$count" -lt 50 ] && break
		page=$((page + 1))
	done
	jq -s 'add // []' "$pages"
}

gitea_failed() {
	printf 'n/a (Gitea query failed: %s)\n' "$1"
	info "Warning: Gitea query failed ($1); the Gitea part is incomplete"
	exit 1
}

APPROVERS=$(env_value MCR_APPROVERS)
REPO=$(gitea_repo_path)

gitea_get_all "$REPO/issues" "state=all&type=issues&limit=50" >"$TMP_DIR/issues.json" || gitea_failed "Issues"

# Release issues: number, milestone ID (0 without), title (| and control characters removed).
jq -r --arg since "$SINCE" '
	[ .[] | select((.title // "") | startswith("Release v"))
		| select($since == "" or ((.created_at // "")[0:10] >= $since))
		| [.number, (.milestone.id // 0), ((.title | gsub("[|\\p{Cc}]"; " ")))] ]
	| sort_by(.[0]) | .[] | @tsv' "$TMP_DIR/issues.json" >"$TMP_DIR/releases.tsv" || gitea_failed "Release issues"

if [ ! -s "$TMP_DIR/releases.tsv" ]; then
	printf 'No release issues (title "Release v…") found.\n'
	exit 0
fi

# Acceptance→approval: text for a release from its comments (stdin).
# shellcheck disable=SC2016
IFS= read -r -d '' JQ_RELEASE <<'JQ' || true
sort_by(.id) as $c
| ($approvers | logins) as $ap
| ([range(0; $c | length)] | map(select(($c[.].body // "") | test("ready for acceptance"; "i"))) | .[0]) as $i
| if $i == null then "n/a (no \"Ready for acceptance\")"
	else ([range($i + 1; $c | length)]
		| map(select((($c[.].body // "") | test("approval"; "i"))
			and (($ap | length) == 0 or ($c[.] | login_in($ap)))))
		| .[0]) as $j
		| if $j == null then "open"
			else "\(([(($c[$j].created_at | ts) - ($c[$i].created_at | ts)) / 60, 0] | max | round)) min" end
	end
JQ

# H3 question: minutes until the first answer by a human (stdin: comments), otherwise "open".
# shellcheck disable=SC2016
IFS= read -r -d '' JQ_DECISION <<'JQ' || true
($approvers | logins) as $ap
| [ sort_by(.id)[] | select(login_in($ap)) ] | .[0] as $first
| if $first == null then "open"
	else ([(($first.created_at | ts) - ($created | ts)) / 60, 0] | max | round | tostring) end
JQ

printf '| Release | Ready for acceptance until approval | H3 questions | H3 wait time |\n|---|---|---|---|\n' >"$TMP_DIR/table.md"
unassigned=$(jq -r '[.[] | select(any(.labels[]?; .name == "type:decision")) | select((.milestone.id // 0) == 0)] | length' \
	"$TMP_DIR/issues.json")
while IFS="$(printf '\t')" read -r number milestone title; do
	case "$number" in '' | *[!0-9]*) continue ;; esac
	case "$milestone" in '' | *[!0-9]*) continue ;; esac
	comments=$(gitea_get_all "$REPO/issues/$number/comments" "limit=50") || gitea_failed "comments on #$number"
	approval=$(printf '%s' "$comments" | jq -r --arg approvers "$APPROVERS" "$JQ_DEFS $JQ_RELEASE") ||
		gitea_failed "comments on #$number cannot be evaluated"
	if [ "$milestone" = 0 ]; then
		questions='n/a (no milestone)'
		waiting='n/a (no milestone)'
	else
		questions=0
		answered=0
		open=0
		sum=0
		jq -r --argjson ms "$milestone" '
			.[] | select(any(.labels[]?; .name == "type:decision")) | select((.milestone.id // 0) == $ms)
			| [.number, .created_at] | @tsv' "$TMP_DIR/issues.json" >"$TMP_DIR/decisions.tsv"
		while IFS="$(printf '\t')" read -r dnumber dcreated; do
			case "$dnumber" in '' | *[!0-9]*) continue ;; esac
			questions=$((questions + 1))
			[ -n "$APPROVERS" ] || continue
			dcomments=$(gitea_get_all "$REPO/issues/$dnumber/comments" "limit=50") ||
				gitea_failed "comments on #$dnumber"
			minutes=$(printf '%s' "$dcomments" |
				jq -r --arg approvers "$APPROVERS" --arg created "$dcreated" "$JQ_DEFS $JQ_DECISION") ||
				gitea_failed "comments on #$dnumber cannot be evaluated"
			if [ "$minutes" = open ]; then
				open=$((open + 1))
			else
				answered=$((answered + 1))
				sum=$((sum + minutes))
			fi
		done <"$TMP_DIR/decisions.tsv"
		if [ -z "$APPROVERS" ]; then
			waiting='n/a'
		else
			waiting="$sum min"
			[ "$open" -gt 0 ] && waiting="$waiting ($open open)"
		fi
	fi
	printf '| #%s %s | %s | %s | %s |\n' "$number" "$title" "$approval" "$questions" "$waiting" >>"$TMP_DIR/table.md"
done <"$TMP_DIR/releases.tsv"
cat "$TMP_DIR/table.md"
[ "$unassigned" = 0 ] || printf '\nH3 questions without milestone (not assigned to any release): %s\n' "$unassigned"
[ -n "$APPROVERS" ] || printf '\nMCR_APPROVERS is empty: H3 wait time cannot be determined, approval counts from any login.\n'
exit 0
