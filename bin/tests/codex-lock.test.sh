#!/bin/bash
# Admission path security regression tests; no model, network or shared host locks.
. "$(dirname "$0")/lib.sh"
LOCK_TEST_ROOT="$T_DIR" run python3 "$T_ROOT/bin/tests/codex-lock.test.py"
assert_rc 0 'Codex admission rejects untrusted roots and redirected owner/guard files'
[ "$T_RC" -eq 0 ] || cat "$T_OUT" "$T_ERR"
finish
