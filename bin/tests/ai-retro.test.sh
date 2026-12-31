#!/bin/bash
# Test for bin/ai-retro.sh and bin/ai-log-stats.sh (AK-10-05, R-10-10, R-10-11) with a sample log in T_DIR and
# the curl stub for the Gitea part. For issue 12 the log contains two prompts from adam in two sessions, three
# answers, a sub-agent pair and Codex entries in three header line variants (two review-pr rounds, one draft);
# plus one entry each for issue 13 and issue 11 (older), one without an issue (null) and a legacy log without a YAML block.
# BASIC_ROOT points to an empty temp directory: the repository's real .env is never read.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

RETRO="$T_ROOT/bin/ai-retro.sh"
STATS="$T_ROOT/bin/ai-log-stats.sh"
TOKEN=stub-token-4711
export BASIC_ROOT="$T_DIR/root"
export AI_LOG_DIR="$T_DIR/ai-log"
export RETRO_DIR="$T_DIR/retro"
export RETRO_TEMPLATE="$T_ROOT/docs/retro/_template.md"
export GITEA_URL=https://gitea.test GITEA_OWNER=owner GITEA_REPO=repo
export AI_LOG_NOW=1792869448
mkdir -p "$BASIC_ROOT" "$AI_LOG_DIR"
unset GITEA_TOKEN MCR_APPROVERS GITEA_TOKEN_VAR

# entry <file-name> <header-line> <yaml-lines…>: writes a log entry with sample text.
entry() {
	local file=$1 head=$2
	shift 2
	{
		printf '# %s\n\n```yaml\n' "$head"
		printf '%s\n' "$@"
		printf '```\n\nWording of the message.\n\n```yaml\nissue: 999\n```\n'
	} >"$AI_LOG_DIR/$file"
}

# --- Sample log issue 12 -----------------------------------------------------------------------------------
entry 20261024-100000-adam-claude-code.md '2026-10-24 10:00:00 CEST · adam → claude-code (claude-opus-5-5)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: prompt' 'answers: null'
entry 20261024-100500-claude-code-subagent-1.md '2026-10-24 10:05:00 CEST · claude-code → subagent-1 (sonnet)' \
	'session: s1' 'turn: null' 'issue: 12' 'event: subagent-prompt' 'answers: null'
entry 20261024-100800-subagent-1-claude-code.md '2026-10-24 10:08:00 CEST · subagent-1 → claude-code (sonnet)' \
	'session: s1' 'turn: null' 'issue: 12' 'event: subagent-answer' 'answers: 20261024-100500-claude-code-subagent-1.md' \
	'tokens:' '  input: 10' '  output: 20' '  cache_read: 30' '  cache_creation: 40'
entry 20261024-101000-claude-code-adam.md '2026-10-24 10:10:00 CEST · claude-code → adam (claude-opus-5-5)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: answer' 'answers: 20261024-100000-adam-claude-code.md' \
	'tokens:' '  input: 4' '  output: 249' '  cache_read: 35348' '  cache_creation: 13173'
entry 20261024-101500-claude-code-codex.md '2026-10-24 10:15:00 CEST · claude-code → codex (gpt-6.1-sol)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: review' 'answers: null' 'role: review-pr'
entry 20261024-101700-codex-claude-code.md '2026-10-24 10:17:00 CEST · codex (gpt-6.1-sol) → claude-code' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: review' 'answers: 20261024-101500-claude-code-codex.md' 'role: review-pr' \
	'verdict: REQUEST_CHANGES' 'tokens:' '  total: 5000'
entry 20261024-102000-claude-code-codex.md '2026-10-24 10:20:00 CEST · claude-code → codex (gpt-6.1-sol)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: review' 'answers: null' 'role: review-pr'
entry 20261024-102200-codex-claude-code.md '2026-10-24 10:22:00 CEST · codex → claude-code (gpt-6.1-sol)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: review' 'answers: 20261024-102000-claude-code-codex.md' 'role: review-pr' \
	'round: 2' 'verdict: APPROVED' 'tokens:' '  input: 100' '  output: 200' '  cache_read: 300' '  cache_creation: 400'
# Aborted runs (R-10-17): without verdict (Codex error) and with verdict but aborted before posting (same round 2)
entry 20261024-102100-codex-claude-code.md '2026-10-24 10:21:00 CEST · codex → claude-code (gpt-6.1-sol)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: review' 'answers: null' 'role: review-pr'
entry 20261024-102130-codex-claude-code.md '2026-10-24 10:21:30 CEST · codex → claude-code (gpt-6.1-sol)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: review' 'answers: null' 'role: review-pr' 'round: 2' 'verdict: REQUEST_CHANGES'
entry 20261024-102500-codex-claude-code.md '2026-10-24 10:25:00 CEST · codex → claude-code (gpt-6.1-sol)' \
	'session: s1' 'turn: 1' 'issue: 12' 'event: review' 'answers: null' 'role: draft'
entry 20261024-103000-claude-code-adam.md '2026-10-24 10:30:00 CEST · claude-code → adam (claude-opus-5-5)' \
	'session: s1' 'turn: 2' 'issue: 12' 'event: answer' 'answers: null' \
	'tokens:' '  input: 1' '  output: 2' '  cache_read: 3' '  cache_creation: 4'
entry 20261024-111500-adam-claude-code.md '2026-10-24 11:15:00 CEST · adam → claude-code (claude-opus-5-5)' \
	'session: s2' 'turn: 1' 'issue: 12' 'event: prompt' 'answers: null'
entry 20261024-112000-claude-code-adam.md '2026-10-24 11:20:00 CEST · claude-code → adam (claude-opus-5-5)' \
	'session: s2' 'turn: 1' 'issue: 12' 'event: answer' 'answers: 20261024-111500-adam-claude-code.md'

# --- other issues, main branch and legacy log ----------------------------------------------------------------------
entry 20261024-120000-adam-claude-code.md '2026-10-24 12:00:00 CEST · adam → claude-code (claude-opus-5-5)' \
	'session: s3' 'turn: 1' 'issue: 13' 'event: prompt' 'answers: null'
entry 20261020-090000-adam-claude-code.md '2026-10-20 09:00:00 CEST · adam → claude-code (claude-opus-5-5)' \
	'session: s0' 'turn: 1' 'issue: 11' 'event: prompt' 'answers: null'
entry 20261024-130000-adam-claude-code.md '2026-10-24 13:00:00 CEST · adam → claude-code (claude-opus-5-5)' \
	'session: s4' 'turn: 1' 'issue: null' 'event: prompt' 'answers: null'
printf '# 2026-10-23 14:50:01 CEST · adam → claude-code (claude-fable-5-1)\n\nLegacy log without YAML block, issue 12 in the text.\n' \
	>"$AI_LOG_DIR/20261023-145001-adam-claude-code.md"
printf '# ai-log\n\nDescription of the directory.\n' >"$AI_LOG_DIR/README.md"

# --- Template -------------------------------------------------------------------------------------------------------
assert_file "$RETRO_TEMPLATE" "template docs/retro/_template.md present"
for placeholder in issue prompts_by_sender sessions agents reviews review_rounds wait_human tokens created; do
	assert_contains "$RETRO_TEMPLATE" "{{$placeholder}}" "template contains {{$placeholder}}"
done
for field in '## Attempts' '## Rework' '## Misunderstandings' '## Cause' '## Lesson' '## Follow-up' 'Prompt quote' 'Misreading' \
	'plan/01-lessons.md' 'R-10-12'; do
	assert_contains "$RETRO_TEMPLATE" "$field" "template contains $field"
done

# --- Day folders (issue 2704): part of the entries moved, one name in both places, the figures stay the same ----------------
mkdir -p "$AI_LOG_DIR/2026/10/24" "$AI_LOG_DIR/2026/10/20"
mv "$AI_LOG_DIR"/20261024-10* "$AI_LOG_DIR/2026/10/24/"
mv "$AI_LOG_DIR"/20261020-* "$AI_LOG_DIR/2026/10/20/"
cp "$AI_LOG_DIR"/20261024-111500-adam-claude-code.md "$AI_LOG_DIR/2026/10/24/"
# Links in both places to an entry outside: it would add a prompt for issue 12, and is never read.
printf '# 2026-10-24 14:00:00 CEST · adam → claude-code\n\n```yaml\nsession: canary\nissue: 12\nevent: prompt\n```\n' >"$T_DIR/canary.md"
ln -s "$T_DIR/canary.md" "$AI_LOG_DIR/20261024-140000-adam-claude-code.md"
ln -s "$T_DIR/canary.md" "$AI_LOG_DIR/2026/10/24/20261024-141000-adam-claude-code.md"

# --- ai-retro.sh ---------------------------------------------------------------------------------------------------
run "$RETRO" 12
assert_rc 0 "ai-retro.sh 12 succeeds"
assert_eq "$RETRO_DIR/12.md" "$(cat "$T_OUT")" "output is the path of the file"
R="$RETRO_DIR/12.md"
assert_file "$R" "12.md created"
assert_contains "$R" '# Retrospective issue #12' "heading with issue number"
assert_contains "$R" 'Created on 2026-10-24 ' "creation time from AI_LOG_NOW"
assert_contains "$R" '- adam: 2' "prompts from adam: 2"
assert_contains "$R" '- claude-code: 1' "prompts from claude-code (sub-agent task): 1"
assert_not_contains "$R" '- codex: 1' "review requests do not count as prompts"
assert_contains "$R" '- Sessions: 2' "Sessions: 2"
assert_contains "$R" '- Agents involved: claude-code, codex, subagent-1' "agents without adam, sorted"
assert_contains "$R" '- Reviews (Codex): 5' "Reviews: 5 (four review-pr answers, one draft)"
assert_contains "$R" '- Review rounds (`review-pr`): 2' "Review rounds: 2 (aborted runs do not count, R-10-17)"
assert_contains "$R" '- Wait time for the human: 45 min' "wait time: 45 min (last answer 10:30 to prompt 11:15)"
assert_contains "$R" '- claude-code: 13433' "tokens claude-code without cache_read: 13426 + 7"
assert_contains "$R" '- subagent-*: 70' "tokens sub-agents without cache_read: 70"
assert_contains "$R" '- codex: 5700' "tokens codex: total 5000 + three fields 700"
assert_contains "$R" '- Sum: 19203' "tokens sum without cache_read"
assert_not_contains "$R" '{{' "no placeholders left"
assert_contains "$R" 'OPEN' "fields to fill in stay open"
assert_contains "$R" 'R-10-12' "note R-10-12 carried over"

cp "$R" "$T_DIR/12.before"
run "$RETRO" 12
assert_rc 1 "second call aborts"
assert_contains "$T_ERR" 'already exists, nothing is overwritten' "message names the overwriting"
assert_eq "" "$(cat "$T_OUT")" "second call prints no path"
if cmp -s "$R" "$T_DIR/12.before"; then pass "second call changes nothing"; else fail "second call changes nothing"; fi

mv "$R" "$T_DIR/12.real"
link_log "$AI_LOG_DIR"
run "$RETRO" 12
if cmp -s "$R" "$T_DIR/12.before"; then pass "linked log folder: the same retrospective"; else fail "linked log folder: the same retrospective" "$(cat "$T_ERR")"; fi
unlink_log "$AI_LOG_DIR"
mv "$T_DIR/12.real" "$R"

run "$RETRO" 13
assert_rc 0 "ai-retro.sh 13 succeeds"
assert_contains "$RETRO_DIR/13.md" '- adam: 1' "issue 13: one prompt"
assert_contains "$RETRO_DIR/13.md" '- Sessions: 1' "issue 13: one session"
assert_contains "$RETRO_DIR/13.md" '- Reviews (Codex): 0' "issue 13: no reviews"
assert_contains "$RETRO_DIR/13.md" '- Wait time for the human: 0 min' "issue 13: no wait time (first prompt does not count)"
assert_contains "$RETRO_DIR/13.md" '- no data in the log' "issue 13: no tokens"
assert_contains "$RETRO_DIR/13.md" '- Agents involved: claude-code' "issue 13: only its own agents"
assert_not_contains "$RETRO_DIR/13.md" 'codex' "issue 13: entries of other issues do not flow in"

RETRO_DIR="$BASIC_ROOT/docs/retro" run "$RETRO" 13
assert_rc 0 "RETRO_DIR below BASIC_ROOT: creation succeeds"
assert_eq "docs/retro/13.md" "$(cat "$T_OUT")" "path is printed relative to the repository"
rm -rf "$BASIC_ROOT/docs"
run "$RETRO" 77
assert_rc 0 "issue without entries: file is created anyway"
assert_contains "$T_ERR" 'no entries with issue: 77' "issue without entries: warning"
assert_contains "$RETRO_DIR/77.md" '- Sessions: 0' "issue without entries: sessions 0"
assert_contains "$RETRO_DIR/77.md" '- Agents involved: none' "issue without entries: no agents"

run "$RETRO" abc
assert_rc 2 "input 'abc' is rejected"
run "$RETRO" '1;rm'
assert_rc 2 "input with special characters is rejected"
run "$RETRO"
assert_rc 2 "without argument: usage hint"
run "$RETRO" 0
assert_rc 2 "issue 0 is rejected"
assert_eq 0 "$(count_files "$RETRO_DIR" '0*.md')" "rejected inputs create no file"

# --- ai-log-stats.sh without Gitea ------------------------------------------------------------------------------------
rm -f "$RETRO_DIR/13.md" "$RETRO_DIR/77.md"
run "$STATS" --no-gitea
assert_rc 0 "ai-log-stats.sh --no-gitea succeeds"
assert_contains "$T_OUT" '| Issue | Prompts | Sessions | Reviews | Review rounds | Tokens | Retro |' "table header"
assert_contains "$T_OUT" '| 12 | 3 | 2 | 5 | 2 | 13503 (+5700 Codex/Ollama) | yes |' "row issue 12 with retro yes"
assert_contains "$T_OUT" '| 13 | 1 | 1 | 0 | 0 | 0 | no |' "row issue 13 with retro no"
assert_contains "$T_OUT" '| 11 | 1 | 1 | 0 | 0 | 0 | no |' "row issue 11 (older entry)"
assert_not_contains "$T_OUT" '| 999 |' "YAML block in the wording does not count"
assert_not_contains "$T_OUT" 'null' "entries without issue do not appear"
assert_contains "$T_OUT" 'n/a (without Gitea)' "Gitea part: n/a (without Gitea)"
first=$(grep -n '^| 11 ' "$T_OUT" | cut -d: -f1)
second=$(grep -n '^| 12 ' "$T_OUT" | cut -d: -f1)
third=$(grep -n '^| 13 ' "$T_OUT" | cut -d: -f1)
if [ -n "$first" ] && [ "$first" -lt "$second" ] && [ "$second" -lt "$third" ]; then
	pass "issues in ascending numeric order"
else
	fail "issues in ascending numeric order" "lines $first $second $third"
fi

run "$STATS" --no-gitea
table=$(cat "$T_OUT")
link_log "$AI_LOG_DIR"
run "$STATS" --no-gitea
assert_eq "$table" "$(cat "$T_OUT")" "linked log folder: the same statistics"
unlink_log "$AI_LOG_DIR"

run "$STATS" --no-gitea --since 2026-10-24
assert_rc 0 "--since succeeds"
assert_contains "$T_OUT" '| 12 | 3 | 2 | 5 | 2 |' "--since: issue 12 stays"
assert_not_contains "$T_OUT" '| 11 |' "--since hides older entries"
run "$STATS" --no-gitea --since=2026-10-01
assert_contains "$T_OUT" '| 11 | 1 |' "--since=2026-10-01 shows issue 11 again"
run "$STATS" --no-gitea --since 2026-10-25
assert_contains "$T_OUT" 'No entries with an issue number found.' "--since after all entries: hint"
run "$STATS" --since 24.10.2026
assert_rc 2 "invalid date is rejected"
run "$STATS" --since
assert_rc 2 "--since without value is rejected"
run "$STATS" --unknown
assert_rc 2 "unknown option is rejected"

run "$STATS"
assert_rc 0 "without GITEA_TOKEN: no abort"
assert_contains "$T_OUT" 'n/a (without Gitea)' "empty GITEA_TOKEN: n/a (without Gitea)"

# Shared day store. A file edit alone leaves the folder stamp unchanged.
old_log=$AI_LOG_DIR
export AI_LOG_DIR="$T_DIR/days" AI_LOG_STATS_ROOT="$T_DIR/work"
export TZ=UTC
store="$AI_LOG_STATS_ROOT/.cache/ai-log-stats"
saved="$store/20261020.cache"
day="$AI_LOG_DIR/2026/10/20"
mkdir -m 0700 "$AI_LOG_STATS_ROOT"
mkdir -p "$day" "$AI_LOG_DIR/2026/10/23" "$AI_LOG_DIR/2026/10/24"
sample() {
	entry "$1" 'time · adam → codex (model-canary)' "issue: $2" 'event: prompt' 'unused: private-canary'
}
old=2026/10/20/20261020-090000-adam-codex.md
previous=2026/10/23/20261023-090000-adam-codex.md
current=2026/10/24/20261024-090000-adam-codex.md
loose=20261019-090000-adam-codex.md
sample "$old" 80
sample "$previous" 81
sample "$current" 82
sample "$loose" 83
printf '```yaml\nissue: 93\nsession: message-canary\n' >"$day/20261020-110000-adam-codex.md"
printf '```yaml\nissue: 94\n```yaml\nrole: nested-canary\n```\n' >"$day/20261020-120000-adam-codex.md"
run "$STATS" --no-gitea
assert_rc 0 "cold statistics"
cold=$(cat "$T_OUT")
assert_file "$saved" "finished day stored"
assert_eq 1 "$(count_files "$store" '*.cache')" "only the finished day is stored"
assert_not_contains "$saved" 'canary' "model and unused field stay out"
assert_not_contains "$saved" 'Wording' "message stays out"
assert_not_contains "$T_OUT" '| 93 |' "unclosed header ignored at next file"
assert_not_contains "$T_OUT" '| 94 |' "nested fence cannot close a broken header at EOF"
run "$STATS" --no-gitea
assert_eq "$cold" "$(cat "$T_OUT")" "warm statistics match cold"
run "$STATS" --no-gitea --fresh
assert_eq "$cold" "$(cat "$T_OUT")" "full statistics match fresh"
run "$STATS" --no-gitea --since 2026-10-20
filtered=$(cat "$T_OUT")
assert_contains "$T_OUT" '| 80 |' "inclusive cached boundary"
assert_not_contains "$T_OUT" '| 83 |' "older loose entry excluded"
run "$STATS" --fresh --no-gitea --since 2026-10-20
assert_eq "$filtered" "$(cat "$T_OUT")" "fresh and warm date filter agree"
sample "$old" 84
sample "$previous" 85
sample "$current" 86
sample "$loose" 87
run "$STATS" --no-gitea
assert_contains "$T_OUT" '| 80 |' "unchanged folder reused"
for number in 85 86 87; do
	assert_contains "$T_OUT" "| $number |" "live entry $number read again"
done
run "$RETRO" 80
assert_rc 0 "retro uses statistics store"
assert_contains "$RETRO_DIR/80.md" 'adam: 1' "retro sees stored prompt"
run "$RETRO" --fresh 84
assert_rc 0 "fresh retro"
assert_contains "$RETRO_DIR/84.md" 'adam: 1' "fresh retro reads changed header"
sample "$old" 88
run "$STATS" --no-gitea
assert_contains "$T_OUT" '| 84 |' "statistics use retro store"
run "$STATS" --no-gitea --fresh
assert_contains "$T_OUT" '| 88 |' "fresh statistics ignore store"
sample "$old" 89
touch -t 202610211200 "$day"
run "$STATS" --no-gitea
assert_contains "$T_OUT" '| 89 |' "folder stamp invalidates"
sample 2026/10/20/20261020-100000-adam-codex.md 90
touch -t 202610211200 "$day"
run "$STATS" --no-gitea
assert_contains "$T_OUT" '| 90 |' "count invalidates with same stamp"
good=$(cat "$saved")
for damage in 'truncated' "0${good#1}" "$(printf '%s' "$good" | sed 's/"89"/"91"/')"; do
	printf '%s\n' "$damage" >"$saved"
	run "$STATS" --no-gitea
	assert_contains "$T_OUT" '| 89 |' "broken, old or altered store ignored"
	assert_eq "$good" "$(cat "$saved")" "store repaired"
done
for parent in "$AI_LOG_STATS_ROOT/.cache" "$AI_LOG_STATS_ROOT"; do
	chmod 0775 "$parent"
	sample "$old" 92
	run "$STATS" --no-gitea
	assert_contains "$T_OUT" '| 92 |' "writable parent prevents cache reads"
	run "$STATS" --no-gitea --fresh
	assert_rc 0 "fresh report still works with a writable parent"
	assert_eq "$good" "$(cat "$saved")" "writable parent prevents cache replacement"
	chmod 0700 "$parent"
done
mv "$store" "$store.real"
ln -s "$store.real" "$store"
sample "$old" 92
run "$STATS" --no-gitea
assert_contains "$T_OUT" '| 92 |' "linked store falls back to log"
assert_eq "$good" "$(cat "$saved")" "linked store untouched"
export AI_LOG_DIR=$old_log
unset AI_LOG_STATS_ROOT

# --- ai-log-stats.sh with Gitea (curl stub) ---------------------------------------------------------------------------
stub_api_init
export GITEA_TOKEN="$TOKEN" MCR_APPROVERS="Adam, max"
ISSUES='[
 {"number":7,"title":"Release v0.1.0","created_at":"2026-10-24T17:00:00+02:00","milestone":{"id":1,"title":"v0.1.0"},"labels":[]},
 {"number":8,"title":"Release v0.2.0","created_at":"2026-10-25T09:00:00Z","milestone":{"id":2,"title":"v0.2.0"},"labels":[]},
 {"number":9,"title":"Question about mail","created_at":"2026-10-24T17:00:00+02:00","milestone":{"id":1,"title":"v0.1.0"},"labels":[{"name":"type:decision"}]},
 {"number":10,"title":"Question about layout","created_at":"2026-10-24T18:00:00+02:00","milestone":{"id":1,"title":"v0.1.0"},"labels":[{"name":"type:decision"}]},
 {"number":11,"title":"Question without milestone","created_at":"2026-10-24T18:00:00+02:00","milestone":null,"labels":[{"name":"type:decision"}]},
 {"number":2,"title":"Tooling","created_at":"2026-10-23T10:00:00Z","milestone":{"id":1,"title":"v0.1.0"},"labels":[{"name":"type:feature"}]}
]'
stub_route GET '/issues\?state=all&type=issues&limit=50&page=1$' 200 "$ISSUES"
# Ready for acceptance 18:00+02:00 = 16:00Z; an agent note with "Approval" before it does not count; approval by adam 17:30Z.
stub_route GET '/issues/7/comments\?limit=50&page=1$' 200 '[
 {"id":3,"user":{"login":"adam"},"body":"Approval v0.1.0 abc123 continue with the next stage per plan","created_at":"2026-10-24T17:30:00Z"},
 {"id":1,"user":{"login":"bassix"},"body":"Ready for acceptance: v0.1.0-rc.1, approval follows","created_at":"2026-10-24T18:00:00+02:00"},
 {"id":2,"user":{"login":"bassix"},"body":"Approval requested","created_at":"2026-10-24T16:30:00Z"}
]'
stub_route GET '/issues/8/comments\?limit=50&page=1$' 200 '[
 {"id":4,"user":{"login":"bassix"},"body":"Ready for acceptance","created_at":"2026-10-25T10:00:00Z"}
]'
# Question 9 (15:00Z): first comment by a human at 15:35Z, before it one from codex-bot. Question 10 (16:00Z) without an answer.
stub_route GET '/issues/9/comments\?limit=50&page=1$' 200 '[
 {"id":5,"user":{"login":"codex-bot"},"body":"Follow-up question","created_at":"2026-10-24T15:05:00Z"},
 {"id":6,"user":{"login":"max"},"body":"Option A","created_at":"2026-10-24T15:35:00Z"}
]'
stub_route GET '/issues/10/comments\?limit=50&page=1$' 200 '[]'

run "$STATS" --since 2026-10-01
assert_rc 0 "ai-log-stats.sh with Gitea succeeds"
assert_contains "$T_OUT" '| Release | Ready for acceptance until approval | H3 questions | H3 wait time |' "release table"
assert_contains "$T_OUT" '| #7 Release v0.1.0 | 90 min | 2 | 35 min (1 open) |' "Release v0.1.0: 90 min, two H3 questions, 35 min (1 open)"
assert_contains "$T_OUT" '| #8 Release v0.2.0 | open | 0 | 0 min |' "Release v0.2.0: ready for acceptance without approval = open"
assert_not_contains "$T_OUT" 'Tooling' "issues without title Release v… do not appear"
assert_contains "$T_OUT" 'H3 questions without milestone (not assigned to any release): 1' "H3 question without milestone reported"
assert_not_contains "$T_OUT" 'n/a (without Gitea)' "with Gitea no \"without Gitea\""
assert_eq 5 "$(requests_matching '^GET /api/v1/repos/owner/repo/issues')" "one issue query and four comment queries"
assert_not_contains "$STUB_API_DIR/argv.log" "$TOKEN" "token never in the process list"
assert_not_contains "$T_OUT" "$TOKEN" "token never in the output"
assert_not_contains "$T_ERR" "$TOKEN" "token never in the messages"

run "$STATS" --since 2026-10-25
assert_contains "$T_OUT" '| #8 Release v0.2.0 |' "--since also applies to release issues (created 25 Oct)"
assert_not_contains "$T_OUT" '| #7 ' "--since hides the older release issue"

: >"$STUB_API_DIR/requests.log"
MCR_APPROVERS='' run "$STATS" --since 2026-10-01
assert_rc 0 "without MCR_APPROVERS: no abort"
# Without approver logins every comment with "Approval" counts: the note by bassix (16:30Z) gives 30 min.
assert_contains "$T_OUT" '| #7 Release v0.1.0 | 30 min | 2 | n/a |' "without MCR_APPROVERS: approval from any login, H3 wait time n/a"
assert_contains "$T_OUT" 'MCR_APPROVERS is empty' "without MCR_APPROVERS: hint"

run "$STATS" --no-gitea
assert_contains "$T_OUT" 'n/a (without Gitea)' "--no-gitea also applies with a token set"
: >"$STUB_API_DIR/requests.log"
run "$STATS" --no-gitea
assert_eq 0 "$(requests_matching '.')" "--no-gitea does not query Gitea"

stub_api_init
stub_route GET '/issues\?state=all&type=issues&limit=50&page=1$' 500 '{"message":"broken"}'
run "$STATS"
assert_rc 1 "Gitea error: exit 1"
assert_contains "$T_OUT" 'n/a (Gitea query failed: Issues)' "Gitea error: output names the reason"
assert_contains "$T_OUT" '| 12 | 3 |' "Gitea error: ai-log table stays"

stub_api_init
stub_route GET '/issues\?state=all&type=issues&limit=50&page=1$' 200 '[{"number":2,"title":"Tooling","created_at":"2026-10-23T10:00:00Z","labels":[]}]'
run "$STATS"
assert_rc 0 "without release issues: no abort"
assert_contains "$T_OUT" 'No release issues' "without release issues: hint"

finish
