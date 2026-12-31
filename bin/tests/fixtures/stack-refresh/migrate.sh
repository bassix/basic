#!/bin/bash
printf 'migrate\n' >>"$FAKE_LOG"
if [ "${FAKE_FAIL_STEP:-}" = migrate ]; then
	printf 'fixture migration failure\n' >&2
	exit "$FAKE_FAILURE_EXIT"
fi
