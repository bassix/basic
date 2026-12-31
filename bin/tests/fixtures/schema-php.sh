#!/bin/bash
# Console stand-in for the schema wrapper test; the output filter always runs with real PHP.
set -eu
if [ "${1:-}" = -d ] && [ "${3:-}" = bin/console ]; then
    [ "$2" = memory_limit=512M ] || exit 9
    printf '%s' "${SCHEMA_TEST_DUMP:-}"
    exit "${SCHEMA_TEST_CONSOLE_EXIT:-0}"
fi
exec "$SCHEMA_TEST_REAL_PHP" "$@"
