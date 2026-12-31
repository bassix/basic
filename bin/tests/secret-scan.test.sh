#!/bin/bash
# Full-history mode must include every ref, refuse incomplete history and preserve scanner failures.
. "$(dirname "$0")/lib.sh"
fixture="$T_DIR/repository"
stubs="$T_DIR/tools"
mkdir -p "$fixture" "$stubs"
export SCAN_CALLS="$T_DIR/calls"
cat >"$stubs/git" <<'SH'
#!/bin/bash
case "$*" in
  *--is-shallow-repository*) echo "${SCAN_SHALLOW:-false}" ;;
  *rev-parse*) exit 0 ;;
  *ls-files*|*log*) exit 0 ;;
  *) exit 99 ;;
esac
SH
cat >"$stubs/gitleaks" <<'SH'
#!/bin/bash
printf '%s\n' "$@" >>"$SCAN_CALLS"
exit "${SCAN_EXIT:-0}"
SH
chmod +x "$stubs/git" "$stubs/gitleaks"
scan() {
  env BASIC_ROOT="$fixture" PATH="$stubs:/usr/bin:/bin" "$@" bash "$T_ROOT/bin/check/secret-scan.sh" --all-history
}
run scan SECRET_SCAN_RANGE=HEAD~1..HEAD CHECK_FILES=ignored CHECK_MODE=fast
assert_rc 0 'full scan succeeds and overrides a narrow range and fast selection'
assert_contains "$SCAN_CALLS" '--log-opts=--all HEAD' 'scanner receives all refs and the detached run commit'
assert_contains "$SCAN_CALLS" '--redact' 'scanner masks findings'
run scan SCAN_EXIT=7
assert_rc 1 'a scanner failure fails the wrapper'
rm "$SCAN_CALLS"
run scan SCAN_SHALLOW=true
assert_rc 1 'a shallow checkout cannot claim a full scan'
[ ! -f "$SCAN_CALLS" ] && pass 'incomplete history never reaches the scanner' || fail 'incomplete history reached the scanner'
assert_contains "$T_ERR" 'unshallow clone' 'refusal explains the missing history'
rm "$stubs/gitleaks"
run scan
assert_rc 1 'a missing scanner fails closed'
assert_contains "$T_ERR" 'brew install gitleaks' 'missing scanner gives installation instructions'
finish
