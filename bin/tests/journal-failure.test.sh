#!/bin/bash
# Failed assembly or masking must leave the same event available for an immediate retry.
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR" AI_LOG_DIR="$T_DIR/log" AI_LOG_STATE_DIR="$T_DIR/state" AI_ISSUE=2898
export TMPDIR="$T_DIR/tmp"
mkdir "$TMPDIR"
. "$T_ROOT/bin/lib/common.sh"
. "$T_ROOT/bin/lib/journal.sh"

J_AGENT=codex J_SESSION=retry J_TURN=1 J_EVENT=prompt J_SENDER=adam J_RECIPIENT=codex
printf 'Please retry this message. canary-journal-retry\n' >"$T_DIR/body"
marker=$(journal_key_marker)
for failure in body tail selection filter filename; do
	# Simulate read errors even when the runner can read mode 000 files.
	if [ "$failure" = body ]; then
		journal_secret_values() { : >"$1"; }
		cat() { if [ "${1:-}" = "$T_DIR/body" ]; then return 1; fi; command cat "$@"; }
	elif [ "$failure" = tail ]; then
		unset -f cat
		tail() { if [ "${3:-}" = "$T_DIR/body" ]; then return 1; fi; command tail "$@"; }
	elif [ "$failure" = selection ]; then
		unset -f tail
		journal_secret_values() { return 1; }
	elif [ "$failure" = filter ]; then
		journal_secret_values() { : >"$1"; }
		jq() { printf 'partial'; return 1; }
	else
		unset -f jq
		journal_secret_values() {
			[ ! -e "$T_DIR/scanned" ] || return 1
			: >"$T_DIR/scanned"
		}
	fi
	run journal_write "$T_DIR/body"
	assert_rc 1 "$failure failure reaches the caller"
	assert_contains "$T_ERR" 'entry not written' "reports the missing log entry"
	assert_eq '' "$JOURNAL_FILE" "no published name"
	assert_eq 0 "$JOURNAL_DUP" "no duplicate"
	assert_eq 0 "$(count_files "$TMPDIR" '*')" "no temporary files"
	assert_eq 0 "$(count_files "$AI_LOG_STATE_DIR/keys" '*')" "no reservation"
	assert_eq '' "$(find "$AI_LOG_DIR" -type f)" "no empty or partial log"
done
journal_secret_values() { printf 'canary-journal-retry\n' >"$1"; }
run journal_write "$T_DIR/body"
assert_rc 0 "the same event can be retried"
assert_eq 0 "$JOURNAL_DUP" "retry writes the entry"
assert_contains "$(log_at "${JOURNAL_FILE#ai-log/}")" 'Please retry this message.' "retry preserves the message"
assert_not_contains "$(log_at "${JOURNAL_FILE#ai-log/}")" 'canary-journal-retry' "retry masks the canary"
assert_contains "$(log_at "${JOURNAL_FILE#ai-log/}")" 'redacted: true' "retry marks the redaction"

. "$T_ROOT/bin/lib/review-rounds.sh"
printf '  \n' >"$T_DIR/blank"
run review_payload "$T_DIR/blank" REQUEST_CHANGES 1111111111111111111111111111111111111111
assert_rc 1 "a blank masked review cannot produce a verdict"
assert_eq '' "$(cat "$T_OUT")" "no payload path returned"

# A receipt uses an existing marker without reserving it.
printf 'previous\n' >"$marker"
journal_secret_values() { return 1; }
run journal_write "$T_DIR/body" alias
assert_rc 1 "receipt masking failed"
assert_eq previous "$(cat "$marker")" "the receipt did not own the marker"
finish
