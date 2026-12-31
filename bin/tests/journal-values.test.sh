#!/bin/bash
# Keep the environment order deterministic even when the host sorts exported variables.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
BASIC_ROOT=$T_DIR
TMPDIR=$T_DIR
main_path() { printf '%s\n' "$T_DIR/$1"; }
. "$T_ROOT/bin/lib/journal.sh"

env() {
	case "$position" in
	first) printf '%s\n' "$short" "$one" "$two" ;;
	middle) printf '%s\n' "$one" "$short" "$two" ;;
	last) printf '%s\n' "$one" "$two" "$short" ;;
	only) printf '%s\n' "$short" ;;
	bytes) printf 'LANG=bad\374\n%s\n' "$two" ;;
	none) printf '%s\n' 'LANG=C' ;;
	esac
}
short=GIT_CONFIG_KEY_0=gc.auto
one=TEST_TOKEN=abcdefgh
two=TEST_DSN=ijklmnopq
for position in first middle last only none; do
	printf '%s\n' 'gc.auto abcdefgh ijklmnopq' >"$T_DIR/input"
	journal_redact "$T_DIR/input" "$T_DIR/output"
	case "$position" in
	only | none) expected='gc.auto abcdefgh ijklmnopq' ;;
	*) expected='gc.auto [REDACTED] [REDACTED]' ;;
	esac
	assert_eq "$expected" "$(cat "$T_DIR/output")" "short value $position"
done

export LC_ALL=en_US.UTF-8
position=bytes
for position_in_file in before middle inside; do
	case "$position_in_file" in
	before) printf '# \374\n%s\n' "$one" ;;
	middle) printf '%s\n# \374\n%s\n' "$one" 'TEST_KEY=lastcanary' ;;
	inside) printf 'TEST_TOKEN=abcd\374efgh\n%s\n' 'TEST_KEY=lastcanary' ;;
	esac >"$T_DIR/.env"
	case "$position_in_file" in
	before) printf 'abcdefgh ijklmnopq\n' ;;
	middle) printf 'abcdefgh lastcanary\n' ;;
	inside) printf 'abcd\374efgh lastcanary\n' ;;
	esac >"$T_DIR/input"
	journal_redact "$T_DIR/input" "$T_DIR/output"
	assert_eq '[REDACTED] [REDACTED]' "$(cat "$T_DIR/output")" "invalid byte $position_in_file"
done

(
	. "$T_ROOT/bin/lib/common.sh"
	unset TEST_KEY
	GITEA_ENV_ONLY=0
	[ "$(env_value TEST_KEY)" = lastcanary ]
) && pass 'shared lookup reads past invalid bytes' || fail 'shared lookup' 'value missing'

set +e
set +o pipefail
# Fail one source at a time even with errexit disabled by a caller.
awk() {
	if [ "$failure" = file ] && [ "$#" -eq 4 ]; then return 2; fi
	if [ "$failure" = environment ] && [ "$#" -eq 3 ]; then return 2; fi
	command awk "$@"
}
printf '"lastcanary ijklmnopq"\n' >"$T_DIR/input"
for failure in file environment; do
	for mode in journal_redact journal_redact_stream journal_redact_json; do
		printf 'stale\n' >"$T_DIR/output"
		if [ "$mode" = journal_redact_stream ]; then
			run "$mode" <"$T_DIR/input"
			output=$T_OUT
		else
			run "$mode" "$T_DIR/input" "$T_DIR/output"
			output=$T_DIR/output
		fi
		assert_rc 1 "$mode rejects a failed $failure selector"
		assert_contains "$T_ERR" 'output withheld' "$mode explains the failure"
		if [ -s "$output" ]; then fail "$mode leaked output" "$failure"; else pass "$mode withheld output"; fi
	done
done
finish
