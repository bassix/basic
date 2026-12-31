#!/bin/bash
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/reviewer-availability.sh"
for marker in "You've hit your weekly limit · resets Nov 10, 8am" 'usage limit reached' 'API refusal: quota exceeded' 'REVIEWER_UNAVAILABLE: native provider'; do
	printf '%s\n' "$marker" >"$T_DIR/provider"
	run flow_unavailable "$T_DIR/provider"
	assert_rc 0 "recognize genuine provider-only envelope: $marker"
done
for text in 'REQUEST_CHANGES\nBlocker IDs: quota@a\nusage limit reached' 'APPROVED\nBlocker IDs: none\nusage limit reached' 'guard refusal\nusage limit reached' 'Traceback: provider failed\nusage limit reached' 'Source quotes usage limit reached' 'An arbitrary error' 'ERROR: runtime failed\nusage limit reached' '{"summary":"usage limit reached"}'; do
	printf '%b\n' "$text" >"$T_DIR/provider"
	run flow_unavailable "$T_DIR/provider"
	assert_rc 1 "verdict/guard/error/content cannot claim availability: $text"
done
finish
