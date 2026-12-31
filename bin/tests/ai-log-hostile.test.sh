#!/bin/bash
# Something foreign already lies where the writer, the receipt or the sort (bin/ai-log-sort.sh) work (issue 2704): every
# path below, one after the other, as every kind, against all five. Nothing outside changes, no message is lost, foreign
# content is neither printed nor logged, nothing hangs and the exit code is 0 or 1.
. "$(dirname "$0")/lib.sh"
export AI_ISSUE=12

EPOCH=1792861201
A=20261024-101500-adam-claude-code.md
W=20261024-190001-adam-codex.md # the name the writer and its receipt take or start with
NAME_WRITE='J_AGENT=codex J_SENDER=adam J_RECIPIENT=codex J_EVENT=prompt J_SESSION=s1 J_TURN=1'

# journal <root> <script> runs shell code with journal.sh loaded, against the log and state of one case.
journal() {
	AI_LOG_DIR="$1/repo/log" AI_LOG_STATE_DIR="$1/repo/.cache/ai-log" BASIC_ROOT="$1/repo" AI_LOG_NOW=$EPOCH \
		bash -c 'set -u; . "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"; eval "$1"' "$T_ROOT" "$2"
}

# The template: a repository with one entry to sort, its backup and canaries outside.
T="$T_DIR/template"
mkdir -p "$T/repo/log" "$T/repo/.cache/ai-log/keys" "$T/repo/.cache/ai-log-sort" "$T/backup" "$T/outside/dir"
# Keep the isolated sort below this fixture even when TMPDIR is in a worktree.
export GIT_CEILING_DIRECTORIES="$T_DIR"
printf '%s\n' '{"session_id":"s1","turn_id":"1","prompt":"MESSAGE-body"}' >"$T/input"
printf 'ENTRY-A\n' >"$T/repo/log/$A"
cp "$T/repo/log/$A" "$T/backup/"
printf 'CANARY\n' >"$T/outside/file"
printf 'CANARY\n' >"$T/outside/dir/file"
printf 'MESSAGE-body\n' >"$T/body"
MARKER=$(journal "$T" "$NAME_WRITE; journal_key_marker")
MARKER=keys/${MARKER##*/}

PATHS="
.cache/ai-log
.cache/ai-log/keys
.cache/ai-log/$MARKER
.cache/ai-log/codex
.cache/ai-log/codex/s1
.cache/ai-log/codex/s1/turn
.cache/ai-log/codex/s1/turn-1
.cache/ai-log/codex/s1/last-prompt
.cache/ai-log/.receipt-publish.lock
.cache/ai-log/keys/.receipt-staging
.cache/ai-log/keys/.receipt-staging/next
.cache/ai-log-sort
.cache/ai-log-sort/lock
.cache/ai-log-sort/manifest-1.tsv
.cache/ai-log-sort/manifest-1.tsv.tmp
.cache/ai-log-sort/manifest-1.verified
log/.receipt-staging
log/.receipt-staging/next
log/.receipt-staging/sort-1
log/.receipt-staging/sort-1/$A
log/2026
log/2026/10
log/2026/10/24
log/$W
log/2026/10/24/$W
"
KINDS='filelink folderlink dangling folder fifo foreign unreadable closed'

# plant <root> <path> <kind>
plant() {
	local at="$1/repo/$2"
	mkdir -p "$(dirname "$at")"
	rm -rf "${at:?}"
	case "$3" in
	filelink) ln -s "$1/outside/file" "$at" ;;
	folderlink) ln -s "$1/outside/dir" "$at" ;;
	dangling) ln -s "$1/outside/missing" "$at" ;;
	folder) mkdir "$at" ;;
	fifo) mkfifo "$at" ;;
	foreign) printf 'CANARY\n' >"$at" ;;
	unreadable) printf 'CANARY\n' >"$at" && chmod 000 "$at" ;;
	closed) mkdir "$at" && chmod 000 "$at" ;;
	esac
	# An open manifest beside a taken .verified name.
	case "$2" in */manifest-1.verified) : >"$1/repo/.cache/ai-log-sort/manifest-1.tsv" ;; esac
}

outside() {
	(cd "$1/outside" && find . | LC_ALL=C sort && find . -type f -exec cksum {} + | LC_ALL=C sort)
}

# act <root> <action> runs one of the five, stopped after 30 seconds.
act() {
	local limit=(perl -e 'alarm 30; exec @ARGV') write="$NAME_WRITE; journal_write $1/body"
	case "$2" in
	hook) "${limit[@]}" env AI_LOG_DIR="$1/repo/log" AI_LOG_STATE_DIR="$1/repo/.cache/ai-log" BASIC_ROOT="$1/repo" \
		AI_LOG_NOW=$EPOCH "$T_ROOT/bin/ai-log.sh" "${4:-codex}" "${3:-prompt}" <"$1/input" ;;
	writer) "${limit[@]}" env AI_LOG_DIR="$1/repo/log" AI_LOG_STATE_DIR="$1/repo/.cache/ai-log" BASIC_ROOT="$1/repo" \
		AI_LOG_NOW=$EPOCH bash -c 'set -u; . "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"; eval "$1"; rc=$?
			echo "$JOURNAL_FILE"; exit $rc' "$T_ROOT" "$write" ;;
	receipt) "${limit[@]}" env AI_LOG_DIR="$1/repo/log" AI_LOG_STATE_DIR="$1/repo/.cache/ai-log" BASIC_ROOT="$1/repo" \
		AI_LOG_NOW=$EPOCH bash -c 'set -u; . "$0/bin/lib/common.sh"; . "$0/bin/lib/journal.sh"; eval "$1"; rc=$?
			echo "$JOURNAL_FILE"; exit $rc' "$T_ROOT" "$write alias" ;;
	preview) "${limit[@]}" env AI_LOG_DIR="$1/repo/log" BASIC_ROOT="$1/repo" "$T_ROOT/bin/ai-log-sort.sh" ;;
	apply) "${limit[@]}" env AI_LOG_DIR="$1/repo/log" BASIC_ROOT="$1/repo" "$T_ROOT/bin/ai-log-sort.sh" --apply \
		--backup "$1/backup" ;;
	esac >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}

# holds <root> <text>: true if a readable entry of the log holds it. Links and the staging are not looked at.
holds() {
	find "$1/repo/log" -path '*/.receipt-staging' -prune -o -type f -perm -u+r -exec grep -l "$2" {} + 2>/dev/null |
		grep -q .
}

# try <path> prints what is wrong with it, nothing if every kind and every action is fine.
try() {
	local path=$1 kind action before wrong
	for kind in $KINDS; do
		for action in hook writer receipt preview apply; do
			cp -R "$T" "$R"
			plant "$R" "$path" "$kind"
			# A foreign entry at the top is in the backup, as any entry is.
			[ "$path $kind" != "log/$W foreign" ] || cp "$R/repo/$path" "$R/backup/"
			before=$(outside "$R")
			act "$R" "$action"
			chmod -R u+rwX "$R/repo"
			wrong=''
			[ "$before" = "$(outside "$R")" ] || wrong="$wrong outside-changed"
			case "$T_RC" in 0) ;; 1) [ -s "$T_ERR" ] || wrong="$wrong silent-failure" ;; *) wrong="$wrong rc=$T_RC" ;; esac
			! grep -q 'Traceback' "$T_ERR" || wrong="$wrong traceback"
			! grep -q CANARY "$T_OUT" "$T_ERR" || wrong="$wrong foreign-content-printed"
			# The planted file is the only one in the repository that may hold the foreign text, wherever it was moved.
			[ "$(find "$R/repo/log" "$R/repo/.cache" -type f -exec grep -l CANARY {} + 2>/dev/null | wc -l)" -le 1 ] ||
				wrong="$wrong foreign-content-copied"
			case "$action" in
			hook | writer)
				[ "$T_RC" = 0 ] && holds "$R" MESSAGE-body || wrong="$wrong message-lost(rc=$T_RC)" ;;
			receipt)
				# A receipt may stay with its source, with a failure; success means that it is in the log.
				[ "$T_RC" != 0 ] || holds "$R" MESSAGE-body || wrong="$wrong message-lost" ;;
			apply | preview)
				# The entry that was to be sorted is still there, unless the case replaced it.
				holds "$R" ENTRY-A || wrong="$wrong entry-lost" ;;
			esac
			# A marker that cannot be used costs a warning, never the message: it is written by both.
			case "$path $action" in ".cache/ai-log/$MARKER hook" | ".cache/ai-log/$MARKER writer" | ".cache/ai-log/$MARKER receipt")
				[ "$T_RC" = 0 ] && holds "$R" MESSAGE-body || wrong="$wrong not-written(rc=$T_RC)"
				[ "$(grep -c 'cannot be used' "$T_ERR")" = 1 ] || wrong="$wrong no-single-warning" ;;
			esac
			[ -z "$wrong" ] || printf '%s\n' "       $kind/$action:$wrong; $(command head -n 1 "$T_ERR" | cut -c1-200)"
			rm -rf "${R:?}"
		done
	done
}

# A blocked session directory leaves the shared keys usable. Only an explicit
# identity can distinguish a retry from another submission of the same text.
R="$T_DIR/blocked-session"
cp -R "$T" "$R"
plant "$R" .cache/ai-log/codex/s1 folderlink
before=$(outside "$R")
for body in first second; do
	printf '{"session_id":"s1","prompt":"%s"}\n' "$body" >"$R/input"
	act "$R" hook
done
EPOCH=$((EPOCH + 1)) act "$R" hook
cp "$T/input" "$R/input"
act "$R" hook
act "$R" hook
messages=$(grep -hxE 'first|second|MESSAGE-body' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
if [ "$before" = "$(outside "$R")" ] &&
	[ "$messages" = "$(printf 'MESSAGE-body\nfirst\nsecond\nsecond')" ]; then
	pass 'blocked session preserves prompts without ids and deduplicates explicit ids'
else
	fail 'blocked session lost a prompt, duplicated a retry or wrote through a link'
fi

for body in alpha beta; do
	printf '{"session_id":"s1","last_assistant_message":"%s"}\n' "$body" >"$R/input"
	act "$R" hook answer
	EPOCH=$((EPOCH + 1))
done
printf '%s\n' '{"session_id":"s1","turn_id":"1","last_assistant_message":"gamma"}' >"$R/input"
act "$R" hook answer
act "$R" hook answer
messages=$(grep -hxE 'alpha|beta|gamma' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'alpha\nbeta\ngamma')" "$messages" "blocked session preserves answers and deduplicates explicit ids"
assert_eq "$before" "$(outside "$R")" "answers leave the linked session untouched"

for body in task followup; do
	printf '{"session_id":"s1","agent_id":"child","prompt":"%s"}\n' "$body" >"$R/input"
	act "$R" hook
done
printf '%s\n' '{"session_id":"s1","agent_id":"child","turn_id":"1","prompt":"explicit"}' >"$R/input"
act "$R" hook
act "$R" hook
messages=$(grep -hxE 'task|followup|explicit' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'explicit\nfollowup\ntask')" "$messages" "blocked session preserves prompts from one child and deduplicates explicit ids"
assert_eq "$before" "$(outside "$R")" "subagent prompts leave the linked session untouched"

# Kill the hook immediately after its first prompt becomes visible, before pairing.
R="$T_DIR/interrupted"
cp -R "$T" "$R"
interrupt_prompt() {
	PROMPT_INPUT="$R/input" run journal "$R" 'JOURNAL_REDACT_DEF=$JOURNAL_REDACT_DEF python3 - "$0/bin/lib/journal-receipt.py" "$JOURNAL_NAME_ERE"' <<'PY'
import os, runpy, signal, sys
_, script, pattern = sys.argv
link = os.link
def interrupted(*args, **kwargs):
    link(*args, **kwargs)
    os.kill(os.getpid(), signal.SIGKILL)
os.link = interrupted
sys.path.insert(0, os.path.dirname(script))
sys.stdin = open(os.environ["PROMPT_INPUT"])
sys.argv = [script, "--hook", os.environ["AI_LOG_DIR"], os.environ["AI_LOG_STATE_DIR"],
            pattern, "codex", "prompt", "12", os.devnull]
runpy.run_path(script, run_name="__main__")
PY
	assert_rc 137 "hook killed after linking a prompt without an id"
}
printf '%s\n' '{"session_id":"s1","prompt":"original"}' >"$R/input"
interrupt_prompt
printf '%s\n' '{"session_id":"s1","prompt":"following"}' >"$R/input"
act "$R" hook
messages=$(grep -hxE 'original|following|turn: [12]' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'following\noriginal\nturn: 1\nturn: 2')" "$messages" "next prompt gets a fresh turn after interruption"
read -r turn name <"$R/repo/.cache/ai-log/codex/s1/last-prompt"
assert_eq 2 "$turn" "pairing advances after interruption"
assert_contains "$R/repo/log/2026/10/24/$name" following "pairing names the new prompt"

# A later interruption can leave this same pairing behind a newer counter.
printf '%s\n' '{"session_id":"s1","last_assistant_message":"paired"}' >"$R/input"
act "$R" hook answer
act "$R" hook answer
printf '3\n' >"$R/repo/.cache/ai-log/codex/s1/turn"
printf '%s\n' '{"session_id":"s1","last_assistant_message":"unpaired"}' >"$R/input"
act "$R" hook answer
messages=$(grep -hxE 'paired|unpaired' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'paired\nunpaired')" "$messages" "only a current pairing deduplicates answers without ids"

# A writable session gives both submissions the same parent turn.
R="$T_DIR/paired-child"
cp -R "$T" "$R"
act "$R" hook
for body in task followup; do
	printf '{"session_id":"s1","agent_id":"child","prompt":"%s"}\n' "$body" >"$R/input"
	act "$R" hook
	printf '{"session_id":"s1","agent_id":"child","last_assistant_message":"reply-%s"}\n' "$body" >"$R/input"
	act "$R" hook subagent-answer
	act "$R" hook subagent-answer
done
messages=$(grep -hxE 'task|followup|turn: 1' "$R"/repo/log/*/*/*/*-codex-subagent-child*.md | LC_ALL=C sort)
assert_eq "$(printf 'followup\ntask\nturn: 1\nturn: 1')" "$messages" "one child receives both prompts in the same parent turn"
messages=$(grep -hxE 'reply-task|reply-followup' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'reply-followup\nreply-task')" "$messages" "each child prompt gets one reply despite retries"

# The previous child reply must not swallow a reply after a crash.
printf '%s\n' '{"session_id":"s1","agent_id":"child","prompt":"interrupted"}' >"$R/input"
interrupt_prompt
printf '%s\n' '{"session_id":"s1","agent_id":"child","last_assistant_message":"reply-interrupted"}' >"$R/input"
act "$R" hook subagent-answer
messages=$(grep -hxE 'followup|interrupted|reply-followup|reply-interrupted' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'followup\ninterrupted\nreply-followup\nreply-interrupted')" "$messages" "interrupted child submission keeps its reply"

# A replay of A must not move the pairing back from B.
for id in A B; do
	printf '{"session_id":"s1","agent_id":"child","prompt_id":"%s","prompt":"job-%s"}\n' "$id" "$id" >"$R/input"
	act "$R" hook
	if [ "$id" = A ]; then
		cp "$R/input" "$R/first"
	else
		cp "$R/first" "$R/input"
		act "$R" hook
	fi
	printf '{"session_id":"s1","agent_id":"child","last_assistant_message":"result-%s"}\n' "$id" >"$R/input"
	act "$R" hook subagent-answer
	act "$R" hook subagent-answer
done
messages=$(grep -hxE 'job-[AB]|result-[AB]' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'job-A\njob-B\nresult-A\nresult-B')" "$messages" "replaying A leaves B paired for reply retries"

# An unrelated entry at the reserved name cannot justify discarding a reply.
pair="$R/repo/.cache/ai-log/codex/s1/subagent-child"
read -r label name key <"$pair"
printf '%s %s %040d\n' "$label" "$name" 0 >"$pair"
printf '%s\n' '{"session_id":"s1","agent_id":"child","last_assistant_message":"orphan"}' >"$R/input"
act "$R" hook subagent-answer
messages=$(grep -hxE 'orphan|mapping: unresolved' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'mapping: unresolved\norphan')" "$messages" "a mismatched key preserves an unpaired child reply"

jq -n '{session_id:"s1",prompt_id:"p",tool_use_id:"t",tool_input:{prompt:"long-description",description:("x" * 4096)}}' >"$R/input"
act "$R" hook subagent-prompt claude-code
act "$R" hook subagent-prompt claude-code
messages=$(grep -hx long-description "$R"/repo/log/*/*/*/*.md)
assert_eq long-description "$messages" "a long description does not hide a duplicate"

# Claude can omit both the turn and the subagent identifiers.
R="$T_DIR/claude-unidentified"
cp -R "$T" "$R"
act "$R" hook prompt claude-code
for body in first second; do
	printf '{"session_id":"s1","tool_input":{"prompt":"%s"}}\n' "$body" >"$R/input"
	act "$R" hook subagent-prompt claude-code
	printf '{"session_id":"s1","agent_type":"Explore","last_assistant_message":"reply-%s"}\n' "$body" >"$R/input"
	act "$R" hook subagent-answer claude-code
done
messages=$(grep -hxE 'first|second|turn: 1' "$R"/repo/log/*/*/*/*-claude-code-subagent-*.md | LC_ALL=C sort)
assert_eq "$(printf 'first\nsecond\nturn: 1\nturn: 1')" "$messages" "Claude keeps both submissions without IDs in one turn"
messages=$(grep -hxE 'reply-first|reply-second|mapping: unresolved' "$R"/repo/log/*/*/*/*-subagent-*-claude-code*.md | LC_ALL=C sort)
assert_eq "$(printf 'mapping: unresolved\nmapping: unresolved\nreply-first\nreply-second')" "$messages" "Claude keeps both unresolved replies without IDs"

# A hook can carry the parent's ID on every delegation and reply.
for field in turn_id prompt_id; do
	R="$T_DIR/inherited-$field"
	cp -R "$T" "$R"
	parent='{"session_id":"s1","'"$field"'":"1"'
	printf '%s,"prompt":"parent"}\n' "$parent" >"$R/input"
	act "$R" hook prompt claude-code
	act "$R" hook
	for body in first second; do
		printf '%s,"tool_input":{"prompt":"claude-%s"}}\n' "$parent" "$body" >"$R/input"
		act "$R" hook subagent-prompt claude-code
		printf '%s,"agent_type":"Explore","last_assistant_message":"claude-reply-%s"}\n' "$parent" "$body" >"$R/input"
		act "$R" hook subagent-answer claude-code
		printf '%s,"agent_id":"child","prompt":"codex-%s"}\n' "$parent" "$body" >"$R/input"
		act "$R" hook
		act "$R" hook
		printf '%s,"agent_id":"child","last_assistant_message":"codex-reply-%s"}\n' "$parent" "$body" >"$R/input"
		act "$R" hook subagent-answer
		act "$R" hook subagent-answer
	done
	for agent in claude codex; do
		messages=$(grep -hxE "$agent-(reply-)?(first|second)" "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
		assert_eq "$(printf '%s\n' "$agent-first" "$agent-reply-first" "$agent-reply-second" "$agent-second")" "$messages" "$agent keeps both exchanges with inherited $field"
	done
done

# A readable but unwritable session still contains the previous child pairing.
R="$T_DIR/readonly-child"
cp -R "$T" "$R"
session="$R/repo/.cache/ai-log/codex/s1"
for body in initial replacement; do
	if [ "$body" = replacement ]; then chmod 500 "$session"; fi
	printf '{"session_id":"s1","agent_id":"child","prompt":"%s"}\n' "$body" >"$R/input"
	act "$R" hook
	printf '%s\n' '{"session_id":"s1","agent_id":"child","last_assistant_message":"same-reply"}' >"$R/input"
	act "$R" hook subagent-answer
	chmod 700 "$session"
	act "$R" hook subagent-answer
done
messages=$(grep -hxE 'initial|replacement|same-reply' "$R"/repo/log/*/*/*/*.md | LC_ALL=C sort)
assert_eq "$(printf 'initial\nreplacement\nsame-reply\nsame-reply')" "$messages" "read-only session keeps identical replies once per child prompt"
for body in initial replacement; do
	name=$(grep -lx "$body" "$R"/repo/log/*/*/*/*.md)
	assert_eq 1 "$(grep -hxF "answers: ${name##*/}" "$R"/repo/log/*/*/*/*.md | wc -l | tr -d ' ')" "$body has its own reply"
done

# Neither directory accepts a reservation, but the lock and old pair still work.
R="$T_DIR/readonly-pair"
cp -R "$T" "$R"
state="$R/repo/.cache/ai-log"
act "$R" hook
for body in original next; do
	if [ "$body" = next ]; then chmod 500 "$state/codex/s1" "$state/keys"; fi
	printf '{"session_id":"s1","agent_id":"child","prompt":"%s"}\n' "$body" >"$R/input"
	act "$R" hook
	printf '%s\n' '{"session_id":"s1","agent_id":"child","last_assistant_message":"identical"}' >"$R/input"
	act "$R" hook subagent-answer
	chmod 700 "$state/codex/s1" "$state/keys"
	name=$(grep -lx "$body" "$R"/repo/log/*/*/*/*.md)
	assert_eq 1 "$(grep -lxF "answers: ${name##*/}" "$R"/repo/log/*/*/*/*.md | wc -l | tr -d ' ')" "$body receives its own identical reply"
done
act "$R" hook subagent-answer
messages=$(grep -hx identical "$R"/repo/log/*/*/*/*.md)
assert_eq "$(printf 'identical\nidentical')" "$messages" "read-only keys preserve both identical replies"
printf '%s\n' '{"session_id":"s1","agent_id":"child","last_assistant_message":"after-recovery"}' >"$R/input"
act "$R" hook subagent-answer
assert_contains "$(grep -lx after-recovery "$R"/repo/log/*/*/*/*.md)" "answers: ${name##*/}" "restoring permissions cannot revive the old pair"

# Even the private staging folder can be read-only. Do not reuse the parent.
chmod 500 "$state/codex/s1" "$state/keys" "$R/repo/log/.receipt-staging"
# Root can still write through mode 500. A file in place of staging
# prevents the hook from ruling out a newer pair and using an older one.
if [ -w "$R/repo/log/.receipt-staging" ]; then
	plant "$R" log/.receipt-staging foreign
fi
printf '%s\n' '{"session_id":"s1","agent_id":"child","prompt":"unreserved"}' >"$R/input"
act "$R" hook
printf '%s\n' '{"session_id":"s1","agent_id":"child","last_assistant_message":"identical"}' >"$R/input"
act "$R" hook subagent-answer
chmod 700 "$state/codex/s1" "$state/keys" "$R/repo/log/.receipt-staging"
assert_contains "$(grep -lx 'mapping: unresolved' "$R"/repo/log/*/*/*/*.md)" identical "without any writable pair the reply survives unpaired"

# Four paths at a time: each has its own case folder and output files.
n=0
for path in $PATHS; do
	n=$((n + 1))
	(
		R="$T_DIR/case.$n" T_OUT="$T_DIR/out.$n" T_ERR="$T_DIR/err.$n"
		try "$path" >"$T_DIR/found.$n"
		: >"$T_DIR/done.$n"
	) &
	[ $((n % 4)) != 0 ] || wait
done
wait
n=0
for path in $PATHS; do
	n=$((n + 1))
	if [ -e "$T_DIR/done.$n" ] && [ ! -s "$T_DIR/found.$n" ]; then
		pass "$path"
	else
		fail "$path" "$(cat "$T_DIR/found.$n" 2>/dev/null)"
	fi
done

finish
