#!/bin/bash
printf 'yarn %s\n' "$*" >>"$FAKE_LOG"
case "$1" in
--version) phase=probe-yarn ;;
install) phase=install ;;
tokens:build) phase=tokens ;;
*) exit 2 ;;
esac
if [ "$phase" = install ] && [ "${FAKE_PRESSURE_AFTER_INSTALL:-0}" = 1 ]; then
	: >"$FAKE_STOPPED.pressure"
fi
if [ "${FAKE_FAIL_STEP:-}" = "$phase" ]; then
	progress_lines=30
	for ((line = 1; line <= progress_lines; line++)); do
		printf 'progress line %02d\n' "$line"
	done
	printf 'fixture %s failure\n' "$phase" >&2
	exit "$FAKE_FAILURE_EXIT"
fi
if [ "$phase" = install ]; then
	cp yarn.lock node_modules/.yarn-state.yml
	if [ "${FAKE_MUTATE_INPUT:-0}" = 1 ]; then
		printf 'changed during install\n' >>yarn.lock
	fi
fi
