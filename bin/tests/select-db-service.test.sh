#!/bin/bash
# Shared DNS aliases must select only the service accepting this job's credentials, without leaking them.
set -u
. "$(dirname "$0")/lib.sh"
SELECTOR="$T_ROOT/.gitea/scripts/select-db-service.sh"
export REAL_PHP="$(command -v php)" DB_CALLS="$T_DIR/calls" GITHUB_ENV="$T_DIR/github-env"
mkdir -p "$T_DIR/stubs"
cat >"$T_DIR/stubs/getent" <<'STUB'
#!/bin/bash
[ "$1" = ahostsv4 ] && [ "$2" = "$EXPECTED_HOST" ] || exit 2
[ "${DNS_FAIL:-0}" = 0 ] || exit 2
if [ -n "${DNS_RETRY_MARKER:-}" ] && [ ! -f "$DNS_RETRY_MARKER" ]; then
  touch "$DNS_RETRY_MARKER"
  exit 2
fi
printf '%s\n' '172.22.0.5 STREAM service' '172.22.0.4 DGRAM service' '172.22.0.4 STREAM service' '172.22.0.4 STREAM service'
STUB
cat >"$T_DIR/stubs/php" <<'STUB'
#!/bin/bash
# Inspect the environment, never accept credentials as arguments. Use real PHP to verify URL decoding.
case "$*" in *canary*|*p%40ss*) exit 2 ;; esac
[ "$1" = -r ] || exit 2
"$REAL_PHP" -r '
  exit(rawurldecode(getenv("SELECT_DB_USER")) === "basic+ci" && rawurldecode(getenv("SELECT_DB_PASSWORD")) === "canary:p@ss+word" ? 0 : 1);
' || exit 2
[ "$SELECT_DB_PORT" = "$EXPECTED_PORT" ] && [ "$SELECT_DB_DATABASE" = basic_test ] || exit 2
[ "$SELECT_DB_SCHEME" = "$EXPECTED_SCHEME" ] || exit 2
printf '%s\n' "$SELECT_DB_ADDRESS" >>"$DB_CALLS"
[ "$SELECT_DB_ADDRESS" = "${ACCEPT_ADDRESS:-172.22.0.4}" ]
STUB
chmod +x "$T_DIR/stubs/getent" "$T_DIR/stubs/php"
export PATH="$T_DIR/stubs:$PATH" SELECT_DB_SERVICE_DEADLINE=0
unset DB DATABASE_URL
run bash "$SELECTOR"
assert_rc 0 'unset DB is a no-op'
run env DB=sqlite bash "$SELECTOR"
assert_rc 0 'SQLite needs neither URL nor GITHUB_ENV'
assert_eq no "$([ -f "$GITHUB_ENV" ] && echo yes || echo no)" 'no-op does not write GITHUB_ENV'
for db in mariadb postgres; do
  export DB="$db" EXPECTED_HOST=mariadb EXPECTED_PORT=3306 EXPECTED_SCHEME=mysql
  if [ "$db" = postgres ]; then EXPECTED_HOST=postgres; EXPECTED_PORT=5432; EXPECTED_SCHEME=postgresql; fi
  export DATABASE_URL="$EXPECTED_SCHEME://basic%2Bci:canary%3Ap%40ss%2Bword@$EXPECTED_HOST:$EXPECTED_PORT/basic_test?serverVersion=17&charset=utf8"
  : >"$GITHUB_ENV"
  : >"$DB_CALLS"
  run bash "$SELECTOR"
  assert_rc 0 "$db first address accepts credentials"
  assert_eq 172.22.0.4 "$(cat "$DB_CALLS")" "$db stops after first success"
  assert_eq "DATABASE_URL=${DATABASE_URL/@$EXPECTED_HOST:/@172.22.0.4:}" "$(cat "$GITHUB_ENV")" "$db preserves encoded credentials, port, path and query"
  assert_contains "$T_OUT" "$EXPECTED_HOST resolves to 2 address(es): 172.22.0.4, 172.22.0.5; using 172.22.0.4" "$db prints only DNS selection"
  assert_not_contains "$T_OUT" canary "$db credentials stay out of stdout"
  assert_not_contains "$T_ERR" canary "$db credentials stay out of stderr"
  : >"$DB_CALLS"
  run env SELECT_DB_SERVICE_DEADLINE=10 ACCEPT_ADDRESS=172.22.0.5 bash "$SELECTOR"
  assert_rc 0 "$db ignores the other job's service"
  assert_eq "$(printf '172.22.0.4\n172.22.0.5')" "$(cat "$DB_CALLS")" "$db tries both addresses in order"
done
: >"$GITHUB_ENV"
run env ACCEPT_ADDRESS=none bash "$SELECTOR"
assert_rc 1 'total authentication failure is red with a short deadline'
assert_eq '' "$(cat "$GITHUB_ENV")" 'failure does not publish a database URL'
assert_not_contains "$T_ERR" canary 'failure never logs credentials'
run env DNS_FAIL=1 bash "$SELECTOR"
assert_rc 1 'DNS failure is red'
run env DNS_RETRY_MARKER="$T_DIR/dns-retry" SELECT_DB_SERVICE_DEADLINE=10 bash "$SELECTOR"
assert_rc 0 'temporary DNS failure is retried and resolved again'
run env -u GITHUB_ENV bash "$SELECTOR"
assert_rc 1 'server selection requires GITHUB_ENV'
run env DATABASE_URL=invalid bash "$SELECTOR"
assert_rc 1 'invalid URL is red without echoing input'
# Pure parser and rewriter can also be sourced without running selection.
run bash -c '. "$1"; parse_database_url "mysql://u:p@mariadb:3306/basic_test"; rewrite_database_url 172.22.0.9' _ "$SELECTOR"
assert_rc 0 'pure parser accepts URL without a query'
assert_eq 'mysql://u:p@172.22.0.9:3306/basic_test' "$(cat "$T_OUT")" 'pure rewrite changes only the host'
run env DATABASE_URL="$DATABASE_URL"$'\nINJECTED=value' bash "$SELECTOR"
assert_rc 1 'multiline URL cannot inject GITHUB_ENV entries'
finish
