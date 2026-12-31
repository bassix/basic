#!/bin/bash
# Only installer probes are fault-injected; host output capture and the test harness use real temporary files.
case "$*" in
*basic-installer-temp*) phase=probe-temp ;;
*basic-installer-modules*) phase=probe-modules ;;
*) exec "$FAKE_REAL_MKTEMP" "$@" ;;
esac
printf '%s\n' "$phase" >>"$FAKE_LOG"
if [ "${FAKE_FAIL_STEP:-}" = "$phase" ]; then
	printf 'fixture %s failure: Read-only file system\n' "$phase" >&2
	exit "$FAKE_FAILURE_EXIT"
fi
exec "$FAKE_REAL_MKTEMP" "$@"
