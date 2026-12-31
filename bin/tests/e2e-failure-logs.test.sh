#!/bin/bash
# The e2e failure step must surface a 500 and the application error among request noise (#93).
set -u
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/.gitea/scripts/e2e-failure-logs.sh"
root="$T_DIR/repo"
mkdir -p "$root/var" "$root/backend/var/log"

# php -S 8.5 prints no status code: only the stderr lines of PHP distinguish a request that failed.
{
  for i in $(seq 1 200); do
    echo "[Mon Oct 26 16:00:00 2026] 127.0.0.1:5$i Accepted"
    echo "[Mon Oct 26 16:00:00 2026] 127.0.0.1:5$i [200]: GET /api/health"
    echo "[Mon Oct 26 16:00:00 2026] 127.0.0.1:5$i Closing"
  done
  echo "[Mon Oct 26 16:00:01 2026] PHP Warning:  Undefined variable \$token in /app/src/Foo.php on line 12"
  echo "[Mon Oct 26 16:00:02 2026] 127.0.0.1:6001 [500]: GET /api/operator"
  echo "[Mon Oct 26 16:00:03 2026] 127.0.0.1:6002 [302]: GET /old"
  echo "[Mon Oct 26 16:00:04 2026] 127.0.0.1:6003 [404]: GET /missing"
} >"$root/var/dev-native-backend.log"
echo "frontend line without noise filter [200]: kept" >"$root/var/dev-native-public.log"
{
  for i in $(seq 1 200); do echo "[2026-10-26T16:00:00+00:00] request.INFO: Matched route \"r$i\". [] []"; done
  echo '[2026-10-26T16:00:05+00:00] request.CRITICAL: Uncaught PHP Exception RuntimeException: "APP_SECRET is empty" [] []'
} >"$root/backend/var/log/dev.log"
for i in $(seq 1 100); do echo "[2026-10-26T16:00:00+00:00] app.INFO: quiet log line $i [] []"; done >"$root/backend/var/log/prod.log"

run bash "$SCRIPT" "$root"
assert_rc 0 'the script always exits 0'
assert_contains "$T_OUT" '== var/dev-native-backend.log' 'the backend service log is headed'
assert_contains "$T_OUT" 'PHP Warning:  Undefined variable $token' 'a PHP warning of the backend log is shown'
assert_contains "$T_OUT" '[500]: GET /api/operator' 'a 500 access line is shown'
assert_contains "$T_OUT" '[404]: GET /missing' 'a 404 access line is shown'
assert_not_contains "$T_OUT" 'Accepted' 'Accepted noise is dropped'
assert_not_contains "$T_OUT" 'Closing' 'Closing noise is dropped'
assert_not_contains "$T_OUT" '[200]: GET /api/health' '2xx access lines are dropped'
assert_not_contains "$T_OUT" '[302]: GET /old' '3xx access lines are dropped'
assert_contains "$T_OUT" 'frontend line without noise filter [200]: kept' 'other service logs stay a plain tail'
assert_contains "$T_OUT" '== backend/var/log/dev.log (error lines' 'the application log is headed as filtered'
assert_contains "$T_OUT" 'APP_SECRET is empty' 'the application critical line is shown'
assert_not_contains "$T_OUT" 'Matched route' 'application INFO noise is dropped when error lines exist'
assert_contains "$T_OUT" '== backend/var/log/prod.log (no error line' 'a log without errors falls back to its tail'
assert_contains "$T_OUT" 'quiet log line 100' 'the fallback tail shows the last line'

# Symfony CLI records: a 5xx request line stays, INFO/DEBUG records and 2xx lines go.
printf '%s\n' \
  '[Application] Oct 26 16:10:10 |INFO   | REQUES Matched route "x"' \
  '[Application] Oct 26 16:10:10 |DEBUG  | SECURI Checking' \
  '[Web Server ] Oct 26 16:10:10 |INFO   | SERVER GET  (200) /api/operator' \
  '[Web Server ] Oct 26 16:10:11 |INFO   | SERVER GET  (500) /api/operator' >"$root/var/dev-native-backend.log"
run bash "$SCRIPT" "$root"
assert_contains "$T_OUT" 'SERVER GET  (500) /api/operator' 'a Symfony CLI 5xx line is shown'
assert_not_contains "$T_OUT" 'Matched route' 'Symfony CLI INFO records are dropped'
assert_not_contains "$T_OUT" '(200)' 'Symfony CLI 2xx lines are dropped'

rm -rf "$root/var" "$root/backend"
run bash "$SCRIPT" "$root"
assert_rc 0 'missing log directories are not an error'
finish
