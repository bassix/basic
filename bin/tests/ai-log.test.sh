#!/bin/bash
# Tests for bin/ai-log.sh and bin/lib/journal.sh (R-10-01 to R-10-06, R-10-16, AK-10-01, AK-10-02).
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/ai-log.sh"
export AI_LOG_DIR="$T_DIR/log" AI_LOG_STATE_DIR="$T_DIR/state" AI_ISSUE=12
TRANSCRIPTS="$T_DIR/transcripts"
mkdir -p "$TRANSCRIPTS/s1/subagents"

hook() {
	local event=$1
	shift
	jq -n "$@" | "$SCRIPT" claude-code "$event" >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}

# Transcript of the main session: one prompt, two answer blocks with the same message.id (count usage only once)
cat >"$TRANSCRIPTS/s1.jsonl" <<'EOF'
{"type":"user","promptId":"p1","message":{"role":"user","content":"Hello"}}
{"type":"assistant","message":{"id":"m1","model":"claude-test-1","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":7},"content":[{"type":"thinking"}]}}
{"type":"assistant","message":{"id":"m1","model":"claude-test-1","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":7},"content":[{"type":"text","text":"Hello back"}]}}
EOF

# --- AK-10-01: prompt and answer --------------------------------------------------------------------------------------
hook prompt --arg t "$TRANSCRIPTS/s1.jsonl" \
	'{session_id: "s1", transcript_path: $t, cwd: "/x", prompt_id: "p1", hook_event_name: "UserPromptSubmit", prompt: "Hello, please check."}'
assert_rc 0 "UserPromptSubmit exits with 0"
assert_eq "" "$(cat "$T_OUT")" "UserPromptSubmit writes nothing to stdout"
assert_eq 1 "$(count_files "$AI_LOG_DIR" '*/*/*/*-adam-claude-code.md')" "exactly one prompt file"
prompt_file=$(basename "$(ls "$AI_LOG_DIR"/*/*/*/*-adam-claude-code.md)")
case "$prompt_file" in [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-adam-claude-code.md)
	pass "file name YYYYMMDD-hhmmss-adam-claude-code.md" ;;
*) fail "file name YYYYMMDD-hhmmss-adam-claude-code.md" "$prompt_file" ;;
esac
P=$(log_at "$prompt_file")
assert_contains "$P" " · adam → claude-code (claude-test-1)" "header line with sender, recipient, model"
head -n 1 "$P" | grep -qE '^# [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2} CES?T · ' &&
	pass "header line with time and zone Europe/Berlin" || fail "header line with time and zone Europe/Berlin" "$(head -n 1 "$P")"
for field in 'session: s1' 'turn: 1' 'issue: 12' 'event: prompt' 'answers: null'; do
	assert_contains "$P" "$field" "YAML $field"
done
assert_contains "$P" "Hello, please check." "wording of the prompt"

hook answer --arg t "$TRANSCRIPTS/s1.jsonl" \
	'{session_id: "s1", transcript_path: $t, prompt_id: "p1", hook_event_name: "Stop", last_assistant_message: "Hello back"}'
assert_rc 0 "Stop exits with 0"
assert_eq 1 "$(count_files "$AI_LOG_DIR" '*/*/*/*-claude-code-adam.md')" "exactly one answer file"
A=$(ls "$AI_LOG_DIR"/*/*/*/*-claude-code-adam.md)
assert_contains "$A" "answers: $prompt_file" "answer points to the prompt (answers)"
assert_contains "$A" "event: answer" "YAML event answer"
assert_contains "$A" "input: 10" "usage counted once per message.id (input)"
assert_contains "$A" "cache_read: 100" "usage counted once per message.id (cache_read)"
assert_contains "$A" "Hello back" "wording of the answer"
hook answer --arg t "$TRANSCRIPTS/s1.jsonl" \
	'{session_id: "s1", transcript_path: $t, prompt_id: "p1", last_assistant_message: "Hello back"}'
assert_eq 1 "$(count_files "$AI_LOG_DIR" '*/*/*/*-claude-code-adam*.md')" "second Stop of the same turn writes nothing"

# --- inserted feedback is not a prompt from the human -----------------------------------------------------------------
hook prompt '{session_id: "s1", prompt_id: "p-agent", prompt: "<agent-message from=\"a1\">\nReport\n</agent-message>"}'
hook prompt '{session_id: "s1", prompt_id: "p-task", prompt: "  <task-notification>\n<task-id>x</task-id>"}'
assert_eq 1 "$(count_files "$AI_LOG_DIR" '*/*/*/*-adam-claude-code*.md')" "feedback from sub-agents does not count as a prompt"

# --- AK-10-02: sub-agent paired via tool_use_id -----------------------------------------------------------------------
cat >"$TRANSCRIPTS/s1/subagents/agent-aaa.jsonl" <<'EOF'
{"type":"user","message":{"role":"user","content":"Reply with pong."}}
{"type":"assistant","message":{"id":"x1","model":"claude-sub-1","usage":{"input_tokens":3,"output_tokens":1}}}
EOF
printf '{"toolUseId":"toolu_A","agentType":"general-purpose"}\n' >"$TRANSCRIPTS/s1/subagents/agent-aaa.meta.json"
cat >"$TRANSCRIPTS/s1/subagents/agent-bbb.jsonl" <<'EOF'
{"type":"user","message":{"role":"user","content":"Reply with pong."}}
EOF
printf '{"toolUseId":"toolu_B","agentType":"general-purpose"}\n' >"$TRANSCRIPTS/s1/subagents/agent-bbb.meta.json"
for id in A B; do
	hook subagent-prompt --arg id "toolu_$id" '{session_id: "s1", prompt_id: "p1", hook_event_name: "PreToolUse", tool_name: "Agent",
		tool_use_id: $id, tool_input: {description: "Pong", prompt: "Reply with pong.", subagent_type: "general-purpose", model: "haiku"}}'
done
assert_eq 2 "$(count_files "$AI_LOG_DIR" '*/*/*/*-claude-code-subagent-*.md')" "identical delegations yield two prompt files"
SP1=$(grep -l 'tool_use_id: "toolu_A"' "$AI_LOG_DIR"/*/*/*/*-claude-code-subagent-*.md)
SP2=$(grep -l 'tool_use_id: "toolu_B"' "$AI_LOG_DIR"/*/*/*/*-claude-code-subagent-*.md)
assert_contains "$SP1" "event: subagent-prompt" "event subagent-prompt"
assert_contains "$SP1" "(haiku)" "model of the sub-agent from the call"
assert_contains "$SP1" "Reply with pong." "wording of the sub-agent task"
# Answers in reverse order: pairing follows toolUseId, not the order
hook subagent-answer --arg t "$TRANSCRIPTS/s1/subagents/agent-bbb.jsonl" \
	'{session_id: "s1", prompt_id: "p1", agent_id: "bbb", agent_type: "general-purpose", agent_transcript_path: $t, last_assistant_message: "pong B"}'
hook subagent-answer --arg t "$TRANSCRIPTS/s1/subagents/agent-aaa.jsonl" \
	'{session_id: "s1", prompt_id: "p1", agent_id: "aaa", agent_type: "general-purpose", agent_transcript_path: $t, last_assistant_message: "pong A"}'
SA1=$(grep -l 'pong A' "$AI_LOG_DIR"/*/*/*/*-subagent-*-claude-code.md)
SA2=$(grep -l 'pong B' "$AI_LOG_DIR"/*/*/*/*-subagent-*-claude-code.md)
assert_contains "$SA1" "answers: $(basename "$SP1")" "answer A belongs to task A"
assert_contains "$SA2" "answers: $(basename "$SP2")" "answer B belongs to task B"
assert_contains "$SA1" "event: subagent-answer" "event subagent-answer"
assert_contains "$SA1" "(claude-sub-1)" "model from the agent transcript"
assert_not_contains "$SA1" "zuordnung" "paired answer without note"
hook subagent-answer '{session_id: "s1", prompt_id: "p1", agent_id: "helper", agent_type: "", agent_transcript_path: "/not/there.jsonl", last_assistant_message: "Reading files"}'
assert_eq 2 "$(count_files "$AI_LOG_DIR" '*/*/*/*-subagent-*-claude-code.md')" "internal helper agents without a type are not logged"
hook subagent-answer '{session_id: "s1", prompt_id: "p1", agent_id: "ccc999", agent_type: "Explore", agent_transcript_path: "/not/there.jsonl", last_assistant_message: "no pair"}'
U=$(grep -l 'no pair' "$AI_LOG_DIR"/*/*/*/*-claude-code.md)
assert_contains "$U" "mapping: unresolved" "answer without provable link noted as unresolved"

# --- File per session, collision suffix, parallelism ------------------------------------------------------------------
export AI_LOG_NOW=1792861201
for s in s2 s3 s4 s5 s6; do
	jq -n --arg s "$s" '{session_id: $s, prompt_id: ("p-" + $s), prompt: ("Prompt " + $s)}' | "$SCRIPT" claude-code prompt &
done
wait
assert_eq 5 "$(count_files "$AI_LOG_DIR" '*/*/*/20261024-190001-adam-claude-code*.md')" "five parallel sessions, five files in the same second"
assert_file "$(log_at 20261024-190001-adam-claude-code-2.md)" "collision suffix -2"
for s in s2 s3 s4 s5 s6; do
	[ "$(grep -l "^session: $s\$" "$AI_LOG_DIR"/*/*/*/20261024-190001-adam-claude-code*.md | wc -l | tr -d ' ')" = 1 ] ||
		fail "each session exactly once" "$s"
done
pass "each session exactly one file, never two agents in one file"
for i in 1 2 3 4 5 6; do
	jq -n --arg i "$i" '{session_id: "s7", prompt_id: "p7", tool_use_id: ("toolu_p" + $i), tool_input: {prompt: ("Task " + $i)}}' |
		"$SCRIPT" claude-code subagent-prompt &
done
wait
s7=$(grep -l '^session: s7$' "$AI_LOG_DIR"/*/*/*/*-claude-code-subagent-*.md)
assert_eq 6 "$(printf '%s\n' "$s7" | wc -l | tr -d ' ')" "six parallel delegations, six files"
assert_eq 6 "$(for f in $s7; do head -n 1 "$f"; done | sed -E 's/.*→ (subagent-[0-9]+) .*/\1/' | sort -u | wc -l | tr -d ' ')" \
	"parallel delegations get unique numbers"
unset AI_LOG_NOW

# --- Codex hooks: turn_id and model from the hook ---------------------------------------------------------------------
jq -n '{session_id: "c1", turn_id: "t1", prompt: "Codex question", model: "gpt-test"}' | "$SCRIPT" codex prompt
jq -n '{session_id: "c1", turn_id: "t1", last_assistant_message: "Codex answer", model: "gpt-test"}' | "$SCRIPT" codex answer
CP=$(ls "$AI_LOG_DIR"/*/*/*/*-adam-codex.md)
CA=$(ls "$AI_LOG_DIR"/*/*/*/*-codex-adam.md)
assert_contains "$CP" "(gpt-test)" "Codex prompt with model from the hook"
assert_contains "$CA" "answers: $(basename "$CP")" "Codex answer points to the prompt"

# --- Canary and redaction ---------------------------------------------------------------------------------------------
hook prompt '{session_id: "s8", prompt_id: "p8", prompt: "Token GITEA_TOKEN=canaryd00d0123456789abcdef and Authorization: token canarybeefbeefbeef"}'
C=$(grep -l '^session: s8$' "$AI_LOG_DIR"/*/*/*/*.md)
assert_not_contains "$C" "canaryd00d" "canary from KEY=value redacted"
assert_not_contains "$C" "canarybeef" "canary from Authorization header redacted"
assert_contains "$C" "redacted: true" "redaction noted"
assert_eq "" "$(grep -rl 'canaryd00d' "$AI_LOG_STATE_DIR" "$T_OUT" "$T_ERR" 2>/dev/null)" "canary neither in the state nor in the outputs"

# Metadata is redacted as well (finding review #4, round 1)
hook subagent-prompt '{session_id: "s9", prompt_id: "p9", tool_use_id: "toolu_m",
	tool_input: {prompt: "harmless", description: "Use GITEA_TOKEN=canarymeta0123456789abcdef please"}}'
M=$(grep -l '^session: s9$' "$AI_LOG_DIR"/*/*/*/*.md)
assert_not_contains "$M" "canarymeta0123456789abcdef" "canary in YAML extra fields redacted"
assert_contains "$M" "redacted: true" "redaction of the extra fields noted"
# Value from .env in single quotes is also recognized without the KEY= prefix
mkdir -p "$T_DIR/root"
printf "GITEA_TOKEN='canarysq0123456789abcdef'\n#GITEA_TOKEN=canaryreserve0123456789ab\n" >"$T_DIR/root/.env"
jq -n '{session_id: "s10", prompt_id: "p10", prompt: "The value canarysq0123456789abcdef appears here bare."}' |
	BASIC_ROOT="$T_DIR/root" "$SCRIPT" claude-code prompt
Q=$(grep -l '^session: s10$' "$AI_LOG_DIR"/*/*/*/*.md)
assert_not_contains "$Q" "canarysq0123456789abcdef" "single-quoted .env value without KEY= prefix redacted"
jq -n '{session_id: "s11", prompt_id: "p11", prompt: "Reserve canaryreserve0123456789ab in the text."}' |
	BASIC_ROOT="$T_DIR/root" "$SCRIPT" claude-code prompt
Q2=$(grep -l '^session: s11$' "$AI_LOG_DIR"/*/*/*/*.md)
assert_not_contains "$Q2" "canaryreserve0123456789ab" "value from commented-out .env line redacted"

# Header line and default fields are redacted as well (finding review #4, round 2)
mkdir -p "$T_DIR/root2"
printf 'GITEA_TOKEN=canarymodelvalue0123456789\n' >"$T_DIR/root2/.env"
jq -n '{session_id: "canarymodelvalue0123456789", turn_id: "t9", prompt: "harmless", model: "canarymodelvalue0123456789"}' |
	BASIC_ROOT="$T_DIR/root2" "$SCRIPT" codex prompt
H=$(grep -l 'harmless' "$AI_LOG_DIR"/*/*/*/*-adam-codex*.md | head -n 1)
assert_not_contains "$H" "canarymodelvalue0123456789" "secret value in model and session ID redacted (header line, YAML)"
assert_contains "$H" "redacted: true" "redaction of the default fields noted"
head -n 1 "$H" | grep -q '(\[REDACTED\])' && pass "header line carries [REDACTED] instead of the model" || fail "header line carries [REDACTED] instead of the model" "$(head -n 1 "$H")"

# Keys without prefix (SECRET, TOKEN, PASSWORD) and their bare values (finding review #4, round 4)
mkdir -p "$T_DIR/root3"
printf 'SECRET=canarybaresecret0123456789\nTOKEN=canarybaretoken01234567890\n' >"$T_DIR/root3/.env"
jq -n '{session_id: "s12", prompt_id: "p12", prompt: "SECRET=canaryinline0123456789ab PASSWORD=canarypw0123456789abcdef bare: canarybaresecret0123456789 canarybaretoken01234567890"}' |
	BASIC_ROOT="$T_DIR/root3" "$SCRIPT" claude-code prompt
B=$(grep -l '^session: s12$' "$AI_LOG_DIR"/*/*/*/*.md)
for c in canaryinline0123456789ab canarypw0123456789abcdef canarybaresecret0123456789 canarybaretoken01234567890; do
	assert_not_contains "$B" "$c" "key without prefix redacted ($c)"
done

# Quoted values with spaces and JSON-escaped quotes (pre-review for round 6)
jq -n '{session_id: "s13", prompt_id: "p13", prompt: "PASSWORD=\"canary quoted spaces 42\" TOKEN='"'"'canary single quoted 42'"'"' SECRET=\\\"canaryescquote0123\\\""}' |
	"$SCRIPT" claude-code prompt
Q3=$(grep -l '^session: s13$' "$AI_LOG_DIR"/*/*/*/*.md)
for c in "canary quoted spaces 42" "canary single quoted 42" "canaryescquote0123"; do
	assert_not_contains "$Q3" "$c" "quoted value redacted ($c)"
done

# Escaped quotes in the value, lower case, doubly escaped JSON and JSON pairs (correction check for round 5)
cat >"$T_DIR/q4.txt" <<'TXT'
PASSWORD="has \"canaryinnerquote\" inner quotes and more"
password="canary lower case value"
"db_password": "canary json pair value"
SECRET=\\\"canary double escaped\\\"
TXT
jq -n --rawfile p "$T_DIR/q4.txt" '{session_id: "s14", prompt_id: "p14", prompt: $p}' | "$SCRIPT" claude-code prompt
Q4=$(grep -l '^session: s14$' "$AI_LOG_DIR"/*/*/*/*.md)
for c in canaryinnerquote "canary lower case value" "canary json pair value" "canary double escaped"; do
	assert_not_contains "$Q4" "$c" "extended quoted value redacted ($c)"
done
assert_contains "$Q4" '"db_password": "[REDACTED]"' "JSON pair keeps the key"

# Unquoted values with special characters, not known from .env (pre-review for round 6, blocker R-10-04)
jq -n '{session_id: "s15", prompt_id: "p15", prompt: "PASSWORD=canary!0123456789abcdef x api_key=Sup3r#Secr$t9 TOKEN=$(env_value GITEA_TOKEN)"}' |
	"$SCRIPT" claude-code prompt
Q5=$(grep -l '^session: s15$' "$AI_LOG_DIR"/*/*/*/*.md)
for c in "canary!0123456789abcdef" "Sup3r#Secr"; do
	assert_not_contains "$Q5" "$c" "unquoted value with special characters redacted ($c)"
done
assert_contains "$Q5" 'TOKEN=$(env_value GITEA_TOKEN)' "variable reference stays readable"

# Whole value instead of partial redaction (review #4, round 6, blocker R-10-04): long alphanumeric prefix before a
# special character, known part from the environment before an unknown rest, `$` at the start of a password
jq -n '{session_id: "s16", prompt_id: "p16", prompt: "PASSWORD=abcdefghijklmnop0123!leakedsuffixone x DB_PASSWORD=canaryknownprefix0123!leakedsuffixtwo y SECRET=$secretvaluethree z TOKEN=$GITEA_TOKEN"}' |
	R6_TEST_PASSWORD=canaryknownprefix0123 "$SCRIPT" claude-code prompt
Q6=$(grep -l '^session: s16$' "$AI_LOG_DIR"/*/*/*/*.md)
for c in abcdefghijklmnop0123 leakedsuffixone canaryknownprefix0123 leakedsuffixtwo secretvaluethree; do
	assert_not_contains "$Q6" "$c" "whole value redacted ($c)"
done
assert_contains "$Q6" 'TOKEN=$GITEA_TOKEN' "uppercase variable reference stays readable"

# --- Error cases ------------------------------------------------------------------------------------------------------
printf 'not json' | "$SCRIPT" claude-code prompt >"$T_OUT" 2>"$T_ERR"
assert_eq 0 "$?" "invalid JSON does not block the agent (exit 0)"
printf '{}' | PATH=/nonexistent /bin/bash "$SCRIPT" claude-code prompt >"$T_OUT" 2>"$T_ERR"
T_RC=$?
assert_rc 1 "without jq abort with exit 1 (never 2)"
assert_contains "$T_ERR" "jq missing" "hint when jq is missing"
printf '{}' | "$SCRIPT" claude-code unknown >"$T_OUT" 2>"$T_ERR"
assert_eq 1 "$?" "unknown event rejected"

# --- Day folders and the older layout (issue 2704) --------------------------------------------------------------------
# journal <command…> runs a function of journal.sh against the log of this section.
journal() {
	AI_LOG_DIR="$T_DIR/mixed" AI_LOG_STATE_DIR="$T_DIR/mixed-state" bash -c \
		'. "$1/bin/lib/common.sh"; . "$1/bin/lib/journal.sh"; shift; "$@"' journal "$T_ROOT" "$@"
}
M="$T_DIR/mixed"
mkdir -p "$M/2026/10/24" "$M/2026/10/25" "$T_DIR/elsewhere/01/01"
OLD=20261023-120000-adam-claude-code.md DAY=20261024-120000-adam-claude-code.md BOTH=20261025-120000-adam-claude-code.md
printf 'old\n' >"$M/$OLD"
printf 'day\n' >"$M/2026/10/24/$DAY"
printf 'top\n' >"$M/$BOTH"
printf 'moved\n' >"$M/2026/10/25/$BOTH"
printf 'r\n' >"$M/README.md"
printf 'x\n' >"$M/2026/10/24/20261025-000000-wrong-folder.md"
ln -s "$OLD" "$M/20261026-120000-adam-link.md"
printf 'CANARY\n' >"$T_DIR/elsewhere/01/01/20250101-000000-a-b.md"
printf 'CANARY\n' >"$T_DIR/canary.md"
LINKDAY=20261027-100000-a-b.md LINKTOP=20261028-100000-a-b.md FALLBACK=20261029-100000-a-b.md
mkdir -p "$M/2026/10/27" "$M/2026/10/29"
ln -s "$T_DIR/canary.md" "$M/2026/10/27/$LINKDAY"
ln -s "$T_DIR/canary.md" "$M/$LINKTOP"
ln -s "$T_DIR/canary.md" "$M/2026/10/29/$FALLBACK"
printf 'own\n' >"$M/$FALLBACK"
ln -s "$T_DIR/elsewhere" "$M/2025"
assert_eq "$M/$OLD" "$(journal journal_path "$OLD")" "journal_path: an entry at the top"
assert_eq "$M/2026/10/24/$DAY" "$(journal journal_path "$DAY")" "journal_path: an entry in its day folder"
assert_eq "$M/2026/10/25/$BOTH" "$(journal journal_path "$BOTH")" "journal_path: the day folder comes first"
assert_eq "$M/2026/10/27/20261027-120000-a-b.md" "$(journal journal_path 20261027-120000-a-b.md)" "journal_path: the place of a new entry"
assert_eq "$M/note.md" "$(journal journal_path note.md)" "journal_path: a name without a date stays at the top"
assert_eq "" "$(journal journal_path 20250101-000000-a-b.md)" "journal_path: a linked day folder is not followed"
for name in "$LINKDAY" "$LINKTOP" 20261026-120000-adam-link.md; do
	assert_eq "" "$(journal journal_path "$name")" "journal_path: a link is no entry: $name"
done
assert_eq "$M/$FALLBACK" "$(journal journal_path "$FALLBACK")" "journal_path: a link in the day folder does not hide the file at the top"
assert_eq "$(printf '%s\n' "$M/$OLD" "$M/$FALLBACK" "$M/2026/10/24/$DAY" "$M/2026/10/25/$BOTH" | LC_ALL=C sort)" \
	"$(journal journal_list | tr '\0' '\n' | LC_ALL=C sort)" "journal_list: both layouts, no links, each name once"

ln -s "$M" "$T_DIR/mixed-link"
assert_eq 4 "$(AI_LOG_DIR="$T_DIR/mixed-link" bash -c '. "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"; journal_list' \
	"$T_ROOT" | tr '\0' '\n' | grep -c .)" "journal_list: a linked log folder gives the same entries"

# A name is unique across both layouts.
export AI_LOG_DIR="$T_DIR/unique" AI_LOG_STATE_DIR="$T_DIR/unique-state" AI_LOG_NOW=1792861201
mkdir -p "$AI_LOG_DIR"
printf 'older writer\n' >"$AI_LOG_DIR/20261024-190001-adam-claude-code.md"
hook prompt '{session_id: "u1", prompt_id: "u1", prompt: "Unique"}'
assert_file "$(log_at 20261024-190001-adam-claude-code-2.md)" "a name taken at the top gets the next suffix"
assert_eq 'older writer' "$(cat "$AI_LOG_DIR/20261024-190001-adam-claude-code.md")" "the older entry is untouched"
[ ! -e "$(log_at 20261024-190001-adam-claude-code.md)" ] && pass "no second entry of the same name" ||
	fail "no second entry of the same name" "$AI_LOG_DIR"
ln -s "$T_DIR/canary.md" "$(log_at 20261024-190001-adam-claude-code-3.md)"
hook prompt '{session_id: "u2", prompt_id: "u2", prompt: "Unique again"}'
assert_file "$(log_at 20261024-190001-adam-claude-code-4.md)" "a name held by a link is taken"
assert_eq CANARY "$(cat "$T_DIR/canary.md")" "nothing is written through the link"

# State is never written behind a link (issue 2704): journal_write checks before it creates anything.
export AI_LOG_DIR="$T_DIR/stateful"
for linked in state keys; do
	outside="$T_DIR/outside-$linked" state="$T_DIR/linked-$linked"
	mkdir -p "$outside"
	if [ "$linked" = state ]; then ln -s "$outside" "$state"; else mkdir "$state" && ln -s "$outside" "$state/keys"; fi
	printf 'body of %s\n' "$linked" >"$T_DIR/body"
	# shellcheck disable=SC2016
	write='J_AGENT=codex J_SENDER=adam J_RECIPIENT=codex J_EVENT=prompt J_SESSION=$2; journal_write "$1" $3; rc=$?; echo "$JOURNAL_FILE"; exit $rc'
	write_linked() {
		AI_LOG_STATE_DIR="$state" bash -c '. "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"; eval "$4"' \
			"$T_ROOT" "$T_DIR/body" "$linked" "${1:-}" "$write" >"$T_OUT" 2>"$T_ERR"
		T_RC=$?
	}
	write_linked
	assert_rc 0 "a linked $linked folder: the entry is written"
	assert_contains "$(log_at "$(sed 's#^ai-log/##' "$T_OUT")")" "body of $linked" "a linked $linked folder: with its text"
	assert_eq 1 "$(grep -c 'without a marker' "$T_ERR")" "a linked $linked folder: one warning"
	assert_eq "" "$(find "$outside" -mindepth 1)" "a linked $linked folder: nothing is written behind it"
	write_linked alias
	assert_rc 1 "a linked $linked folder: a receipt is not written"
	assert_contains "$T_ERR" "the receipt is not written" "a linked $linked folder: and says so"
	assert_eq "" "$(find "$outside" -mindepth 1)" "a linked $linked folder: the receipt leaves nothing behind it"
done

# A receipt without its marker finds its entry again, and never takes another file at its name for it (issue 2704).
export AI_LOG_DIR="$T_DIR/receipt-log" AI_LOG_STATE_DIR="$T_DIR/receipt-state"
printf 'body of the receipt\n' >"$T_DIR/body"
receipt() {
	# shellcheck disable=SC2016
	run bash -c '. "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"
		J_AGENT=codex J_SENDER=adam J_RECIPIENT=codex J_EVENT=prompt J_SESSION=r1
		journal_write "$1" alias; rc=$?; echo "$JOURNAL_DUP ${JOURNAL_FILE#ai-log/}"; exit $rc' "$T_ROOT" "$T_DIR/body"
}
receipt
read -r dup first <"$T_OUT"
assert_eq 0 "$dup" "a receipt writes its entry"
rm -f "$AI_LOG_STATE_DIR"/keys/*
receipt
assert_eq "1 $first" "$(cat "$T_OUT")" "with a lost marker it finds its entry"
for kind in foreign unreadable; do
	rm -rf "${AI_LOG_DIR:?}" "${AI_LOG_STATE_DIR:?}"
	mkdir -p "$(dirname "$(log_at "$first")")"
	printf 'something else\n' >"$(log_at "$first")"
	[ "$kind" = foreign ] || chmod 000 "$(log_at "$first")"
	receipt
	assert_rc 0 "$kind file at the reserved name: the receipt succeeds"
	read -r dup name <"$T_OUT"
	assert_eq "0 ${first%.md}-2.md" "$dup $name" "$kind: the message is written under a free name"
	assert_contains "$(log_at "$name")" "body of the receipt" "$kind: with its text"
	assert_eq 1 "$(grep -c 'holds something else' "$T_ERR")" "$kind: one warning"
	assert_eq "$name" "$(cat "$AI_LOG_STATE_DIR"/keys/*)" "$kind: the marker names that file"
	chmod 600 "$(log_at "$first")"
	assert_eq 'something else' "$(cat "$(log_at "$first")")" "$kind: the other file is unchanged"
	receipt
	assert_eq "1 $name" "$(cat "$T_OUT")" "$kind: a replay is a duplicate of it"
done

# A marker suppresses a message only while the entry it names exists, in either layout (issue 2704).
export AI_LOG_DIR="$T_DIR/named-log" AI_LOG_STATE_DIR="$T_DIR/named-state"
# say <session> [receipt alias] writes one message and prints "<dup> <name>".
say() {
	# shellcheck disable=SC2016
	bash -c '. "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"
		J_AGENT=codex J_SENDER=adam J_RECIPIENT=codex J_EVENT=prompt J_SESSION=$2
		journal_write "$1" $3; rc=$?; echo "$JOURNAL_DUP ${JOURNAL_FILE#ai-log/}"; exit $rc' \
		"$T_ROOT" "$T_DIR/body" "$1" "${2:-}"
}
for alias in '' alias; do
	what="marker${alias:+ of a receipt}"
	run say "n$alias" $alias
	read -r dup first <"$T_OUT"
	run say "n$alias" $alias
	assert_eq "1 $first" "$(cat "$T_OUT")" "$what: target in the day folder is a duplicate"
	mv "$(log_at "$first")" "$AI_LOG_DIR/$first"
	run say "n$alias" $alias
	assert_eq "1 $first" "$(cat "$T_OUT")" "$what: target at the top is a duplicate"
	rm -f "$AI_LOG_DIR/$first"
	run say "n$alias" $alias
	read -r dup name <"$T_OUT"
	assert_eq 0 "$dup" "$what: a missing target is written again"
	assert_contains "$(log_at "$name")" "body of the receipt" "$what: with its text"
	assert_eq 1 "$(grep -lx "$name" "$AI_LOG_STATE_DIR"/keys/* | wc -l | tr -d ' ')" "$what: and the marker names it"
done

# The publication lock covers the marker and entry: two writers of one key give one entry.
export AI_LOG_DIR="$T_DIR/race-log" AI_LOG_STATE_DIR="$T_DIR/race-state"
# shellcheck disable=SC2016
run bash -c '. "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"
	J_AGENT=codex J_SENDER=adam J_RECIPIENT=codex J_EVENT=prompt
	for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
		J_SESSION=race$i
		(journal_write "$1") &
		(journal_write "$1") &
	done
	wait' "$T_ROOT" "$T_DIR/body"
assert_eq 20 "$(find "$AI_LOG_DIR" -type f -name '*.md' | wc -l | tr -d ' ')" "twenty keys, two writers each: twenty entries"
export AI_LOG_DIR="$T_DIR/old-log" AI_LOG_STATE_DIR="$T_DIR/old-state"
mkdir -p "$AI_LOG_STATE_DIR/keys"
# shellcheck disable=SC2016
marker=$(bash -c '. "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"
	J_AGENT=codex J_EVENT=prompt J_SESSION=old; journal_key_marker' "$T_ROOT")
: >"$marker"
run say old
read -r dup young <"$T_OUT"
assert_eq 0 "$dup" "a young empty marker cannot block a retry"
assert_contains "$(log_at "$young")" "body of the receipt" "the retry has its text"
rm -f "$(log_at "$young")"
: >"$marker"
touch -t 202601010000 "$marker"
run say old
read -r dup name <"$T_OUT"
assert_eq 0 "$dup" "an old empty marker is abandoned"
assert_contains "$(log_at "$name")" "body of the receipt" "the message is not lost"
assert_eq 1 "$(grep -c 'was abandoned' "$T_ERR")" "one warning"
assert_eq "$name" "$(cat "$marker")" "the marker names the entry"

# The complete hook with a linked state folder: every entry is written, nothing behind the link, one warning each.
export AI_LOG_DIR="$T_DIR/hook-log" AI_LOG_STATE_DIR="$T_DIR/hook-state"
mkdir -p "$T_DIR/hook-outside"
ln -s "$T_DIR/hook-outside" "$AI_LOG_STATE_DIR"
for event in prompt answer subagent-prompt subagent-answer; do
	hook "$event" --arg e "$event" '{session_id: "h1", prompt_id: "h1", prompt: ("text of " + $e),
		last_assistant_message: ("text of " + $e), tool_use_id: "t1", tool_input: {prompt: ("text of " + $e)},
		agent_id: (if $e == "prompt" then null else "a1" end), agent_type: "general-purpose"}'
	assert_rc 0 "linked state: the hook $event exits with 0"
	assert_eq 1 "$(grep -rl "text of $event\$" "$AI_LOG_DIR" | wc -l | tr -d ' ')" "linked state: $event is logged"
	assert_eq 1 "$(grep -c 'without a marker' "$T_ERR")" "linked state: $event warns once"
	assert_eq 1 "$(grep -c . "$T_ERR")" "linked state: $event says nothing else"
done
assert_eq "" "$(find "$T_DIR/hook-outside" -mindepth 1)" "linked state: nothing is written behind the link"

# The state table of the publisher (issue 2704), one row per state of the marker. A regular marker has a second name
# outside the state folder, which must keep its content.
export AI_LOG_DIR="$T_DIR/table-log" AI_LOG_STATE_DIR="$T_DIR/table-state"
entries() {
	find "$AI_LOG_DIR" -type f -name '*.md' | wc -l | tr -d ' '
}
inode() {
	ls -i "$1" 2>/dev/null | awk '{ print $1 }'
}
# row <state> <dup> <entries> <marker: new|left> <warnings> [receipt alias]
row() {
	local state=$1 alias=${6:-} marker first entry before held what="table: $1${6:+, receipt}" after
	rm -rf "${AI_LOG_DIR:?}" "${AI_LOG_STATE_DIR:?}"
	run say t $alias
	read -r _ first <"$T_OUT"
	marker=$(ls "$AI_LOG_STATE_DIR"/keys/*)
	entry=$(log_at "$first")
	case "$state" in
	missing) rm -f "$marker" "$entry" ;;
	fresh) : >"$marker" && rm -f "$entry" ;;
	old) : >"$marker" && touch -t 202601010000 "$marker" && rm -f "$entry" ;;
	existing) ;;
	gone) rm -f "$entry" ;;
	foreign) printf 'CANARY\n' >"$marker" && rm -f "$entry" ;;
	esac
	held=$T_DIR/second-name
	rm -f "$held"
	[ ! -e "$marker" ] || ln "$marker" "$held"
	before=$(cat "$held" 2>/dev/null)
	after=$(inode "$marker")
	run say t $alias
	read -r dup _ <"$T_OUT"
	assert_eq "$2 $3" "$dup $(entries)" "$what: duplicate and number of entries"
	if [ "$(inode "$marker")" = "$after" ]; then assert_eq "$4" left "$what: marker"; else assert_eq "$4" new "$what: marker"; fi
	assert_eq "$5" "$(grep -c 'ai-log:' "$T_ERR")" "$what: warnings"
	assert_eq "$before" "$(cat "$held" 2>/dev/null)" "$what: the second name keeps its content"
	assert_eq "" "$(find "$AI_LOG_STATE_DIR/keys" -type f ! -path "$marker" -name '*.??????')" "$what: no draft stays"
}
row missing 0 1 new 0
row fresh 0 1 new 1
row old 0 1 new 1
row existing 1 1 left 0
row gone 0 1 new 0
row foreign 0 1 left 1
# The receipt: an empty marker is its reservation at any age, and it takes no existing file for its message on trust.
row missing 0 1 new 0 alias
row fresh 0 1 new 0 alias
row old 0 1 new 0 alias
row existing 1 1 left 0 alias
row gone 0 1 left 0 alias
row foreign 0 1 left 1 alias

# A second writer must wait for the first publication and return that entry.
rm -rf "${AI_LOG_DIR:?}" "${AI_LOG_STATE_DIR:?}"
say p >"$T_DIR/first" &
pid=$!
run say p
wait "$pid"
read -r dup first <"$T_DIR/first"
assert_eq "1 $first" "$(cat "$T_DIR/first" "$T_OUT" | sort | tail -1)" "the second writer sees the published name"
assert_eq "0 $first" "$(cat "$T_DIR/first" "$T_OUT" | sort | head -1)" "one writer publishes"
assert_eq 1 "$(entries)" "no second entry"

# A valid name is insufficient, even in the same session and second.
export AI_LOG_DIR="$T_DIR/paired" AI_LOG_STATE_DIR="$T_DIR/pairs"
for turn in first second; do
	hook prompt --arg t "$turn" '{session_id:"pair",prompt_id:$t,prompt:$t}'
done
read -r _ first <"$AI_LOG_STATE_DIR/claude-code/pair/turn-first"
read -r _ second <"$AI_LOG_STATE_DIR/claude-code/pair/turn-second"
marker=$(grep -lx "$first" "$AI_LOG_STATE_DIR"/keys/*)
printf '%s\n' "$second" >"$marker"
rm -f "$(log_at "$first")"
hook prompt '{session_id:"pair",prompt_id:"first",prompt:"recovered"}'
assert_eq 2 "$(entries)" "a marker naming a different prompt cannot suppress this turn"
assert_contains "$(log_at "$(cat "$marker")")" recovered "the marker names the recovered prompt"
assert_contains "$(log_at "$second")" second "the foreign prompt stays intact"

# Concurrent prompt retries must not advance the turn or leave an empty pairing.
export AI_LOG_DIR="$T_DIR/twins" AI_LOG_STATE_DIR="$T_DIR/twin-state"
for i in 1 2; do
	printf '%s\n' '{"session_id":"twins","turn_id":"t","prompt":"one"}' | "$SCRIPT" codex prompt &
done
wait
assert_eq 1 "$(entries)" "two complete hooks publish one entry"
assert_eq 1 "$(cat "$AI_LOG_STATE_DIR/codex/twins/turn")" "one turn allocated"
read -r turn first <"$AI_LOG_STATE_DIR/codex/twins/last-prompt"
assert_eq "1 $first" "$(cat "$AI_LOG_STATE_DIR/codex/twins/turn-t")" "both mappings agree"
assert_contains "$(log_at "$first")" "turn: 1" "the entry agrees with the mapping"
printf '%s\n' '{"session_id":"twins","turn_id":"t","last_assistant_message":"two"}' | "$SCRIPT" codex answer
assert_contains "$(grep -l '^event: answer' "$AI_LOG_DIR"/*/*/*/*.md)" "answers: $first" "the answer finds the one prompt"

# Stop the actual publisher on either side of the atomic link. A retry in a
# different second proves that the marker, not a filename collision, recovers it.
for point in before after; do
	export AI_LOG_DIR="$T_DIR/kill-$point" AI_LOG_STATE_DIR="$T_DIR/kill-state-$point"
	run say "$point"
	read -r _ name <"$T_OUT"
	marker=$(ls "$AI_LOG_STATE_DIR"/keys/*)
	entry=$(log_at "$name")
	sed '/^journal_key: /d' "$entry" >"$T_DIR/prepared"
	rm -f "$entry" "$marker"
	run python3 - "$T_ROOT/bin/lib/journal-receipt.py" "$AI_LOG_DIR" "$marker" "${name%.md}" "$T_DIR/prepared" "$point" <<'PY'
import os, runpy, signal, sys
_, script, log, marker, base, body, point = sys.argv
link = os.link
def interrupted(*args, **kwargs):
    if point == "after":
        link(*args, **kwargs)
    os.kill(os.getpid(), signal.SIGKILL)
os.link = interrupted
sys.path.insert(0, os.path.dirname(script))
sys.argv = [script, log, marker, base, body, "", "prompt", r"[0-9a-z-]+\.md"]
runpy.run_path(script, run_name="__main__")
PY
	assert_rc 137 "publisher killed $point the link"
	assert_eq "$name" "$(cat "$marker")" "interrupted writer recorded its target"
	AI_LOG_NOW=1792861210 run say "$point"
	assert_rc 0 "immediate retry $point the link"
	read -r dup recovered <"$T_OUT"
	if [ "$point" = after ]; then
		assert_eq "1 $name" "$dup $recovered" "completed publication recovered"
	else
		assert_eq 0 "$dup" "missing publication retried"
	fi
	assert_eq 1 "$(entries)" "one visible entry $point the link"
	assert_contains "$(log_at "$recovered")" "body of the receipt" "complete after retry"
done

finish
