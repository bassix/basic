#!/bin/bash
# The e2e job's smtp4dev is chosen by its run-unique host name, never by the first address of the shared alias (#265).
set -u
. "$(dirname "$0")/lib.sh"
SELECTOR="$T_ROOT/.gitea/scripts/select-mailer-service.sh"
export GITHUB_ENV="$T_DIR/github-env" MAILER_CALLS="$T_DIR/calls"
mkdir -p "$T_DIR/stubs"
cat >"$T_DIR/stubs/getent" <<'STUB'
#!/bin/bash
[ "$1" = ahostsv4 ] && [ "$2" = mailer ] || exit 2
printf '%s\n' '172.22.0.5 STREAM mailer' '172.22.0.4 DGRAM mailer' '172.22.0.4 STREAM mailer' '172.22.0.6 STREAM mailer'
STUB
# 172.22.0.5 is another run's sink, 172.22.0.6 answers nothing yet, 172.22.0.4 is this job's.
cat >"$T_DIR/stubs/curl" <<'STUB'
#!/bin/bash
url=${!#}
printf '%s\n' "$url" >>"$MAILER_CALLS"
case "$url" in
  http://172.22.0.4:8025/api/server) printf '{"hostName":"%s","port":10226}\n' "${MAILER_THIS:-e2e-41-1}" ;;
  http://172.22.0.5:8025/api/server) printf '{"hostName":"e2e-40-1","port":10226}\n' ;;
  *) exit 7 ;;
esac
STUB
# Port probes are recorded per address; MAILER_CLOSED names closed "address:port" pairs.
cat >"$T_DIR/stubs/timeout" <<'STUB'
#!/bin/bash
target=$(printf '%s' "$4" | sed -n 's#.*/dev/tcp/\$1/\$2.*#tcp#p')
printf "probe %s:%s\n" "$6" "$7" >>"$MAILER_CALLS"
case " ${MAILER_CLOSED:-} " in *" $6:$7 "*) exit 1 ;; esac
[ "$target" = tcp ] || exit 2
STUB
chmod +x "$T_DIR/stubs/getent" "$T_DIR/stubs/curl" "$T_DIR/stubs/timeout"
export PATH="$T_DIR/stubs:$PATH" SELECT_MAILER_DEADLINE=0
run env -u GITHUB_ENV MAILER_EXPECTED_HOSTNAME=e2e-41-1 bash "$SELECTOR"
assert_rc 1 'GITHUB_ENV is required'
run env -u MAILER_EXPECTED_HOSTNAME bash "$SELECTOR"
assert_rc 1 'the expected host name is required'
run env MAILER_EXPECTED_HOSTNAME=e2e-41-1 SELECT_MAILER_DEADLINE=soon bash "$SELECTOR"
assert_rc 1 'an invalid deadline is refused'
: >"$GITHUB_ENV"
run env MAILER_EXPECTED_HOSTNAME=e2e-41-1 bash "$SELECTOR"
assert_rc 0 'the sink with this run host name is found'
assert_eq "$(printf 'DEV_NATIVE_MAILER_HOST=172.22.0.4\nDEV_NATIVE_MAILER_IMAP_PORT=1143\nE2E_MAILER_URL=http://172.22.0.4:8025')" "$(cat "$GITHUB_ENV")" 'its address and IMAP port go to GITHUB_ENV for dev-native and Playwright'
assert_contains "$T_OUT" 'mailer tried 172.22.0.4; using 172.22.0.4 (SMTP 10251, IMAP 1143)' 'the selection and its protocol ports are logged'
assert_contains "$MAILER_CALLS" 'http://172.22.0.4:8025/api/server' 'the sink is asked for its host name'
assert_contains "$MAILER_CALLS" 'probe 172.22.0.4:10251' 'the matched sink is probed for SMTP 10251'
assert_contains "$MAILER_CALLS" 'probe 172.22.0.4:1143' 'the matched sink is probed for IMAP 1143, not the native 10254'
assert_not_contains "$MAILER_CALLS" 'probe 172.22.0.5' 'a foreign run'"'"'s sink is never probed beyond its host name'
assert_not_contains "$GITHUB_ENV" 'PASSWORD' 'no credential goes to GITHUB_ENV'
# The right host whose IMAP listener is not up: no ready configuration, a red step naming the protocol.
: >"$GITHUB_ENV"; : >"$MAILER_CALLS"
run env MAILER_EXPECTED_HOSTNAME=e2e-41-1 MAILER_CLOSED='172.22.0.4:1143' bash "$SELECTOR"
assert_rc 1 'the run host without IMAP is not ready'
assert_eq '' "$(cat "$GITHUB_ENV")" 'nothing is exported without IMAP'
assert_contains "$T_ERR" 'does not accept IMAP 1143' 'the failure names the missing IMAP listener'
: >"$GITHUB_ENV"
run env MAILER_EXPECTED_HOSTNAME=e2e-41-1 MAILER_CLOSED='172.22.0.4:10251 172.22.0.4:1143' bash "$SELECTOR"
assert_rc 1 'the run host without SMTP and IMAP is not ready'
assert_contains "$T_ERR" 'SMTP 10251 and IMAP 1143' 'both missing listeners are named'
assert_eq '' "$(cat "$GITHUB_ENV")" 'nothing is exported without SMTP'
# A foreign run's sink with the right ports open is never accepted.
: >"$GITHUB_ENV"; : >"$MAILER_CALLS"
run env MAILER_EXPECTED_HOSTNAME=e2e-40-2 bash "$SELECTOR"
assert_rc 1 'a similar foreign host name is not accepted'
assert_not_contains "$MAILER_CALLS" 'probe ' 'no port of a foreign sink is probed'
: >"$GITHUB_ENV"
run env MAILER_EXPECTED_HOSTNAME=e2e-42-1 bash "$SELECTOR"
assert_rc 1 'no sink of this run: red after the deadline'
assert_eq '' "$(cat "$GITHUB_ENV")" 'nothing is written without a match'
assert_contains "$T_ERR" 'no smtp4dev of this job behind mailer' 'the failure names the alias'
assert_contains "$T_ERR" '172.22.0.4, 172.22.0.5, 172.22.0.6' 'the failure lists the addresses tried'
finish
