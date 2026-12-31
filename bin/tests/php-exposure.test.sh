#!/bin/bash
# A real PHP HTTP response must not disclose the runtime version.
set -u
system_curl=$(command -v curl || true)
. "$(dirname "$0")/lib.sh"

php_bin=$(command -v php || true)
php_ini=${PHP_EXPOSURE_INI:-$T_ROOT/docker/php/conf.d/app.ini}
if [ -z "$php_bin" ]; then
	fail 'PHP CLI is required for the runtime header regression test'
	finish
fi
if [ -z "$system_curl" ]; then
	fail 'curl is required for the runtime header regression test'
	finish
fi

server_pid=''
cleanup() {
	if [ -n "$server_pid" ]; then
		kill "$server_pid" 2>/dev/null || true
		wait "$server_pid" 2>/dev/null || true
	fi
	rm -rf "$T_DIR"
}
trap cleanup EXIT

probe_name="probe-$$-$RANDOM.php"
probe_body="php-exposure-$$-$RANDOM"
printf '%s\n' "$probe_body" >"$T_DIR/expected-body"
cat >"$T_DIR/$probe_name" <<PHP
<?php
header('Content-Type: text/plain');
echo '$probe_body' . "\\n";
PHP

# Ask the OS for an unused loopback port; PHP closes the reservation before the server binds it.
port=$(
	"$php_bin" -r '$socket = stream_socket_server("tcp://127.0.0.1:0", $error, $message); if (!$socket) { fwrite(STDERR, $message); exit(1); } $address = stream_socket_get_name($socket, false); fclose($socket); echo substr($address, strrpos($address, ":") + 1);'
)
if [ -z "$port" ]; then
	fail 'PHP selects a free loopback port'
	finish
fi
# Probe the shared ini directly; the deployed API check covers the assembled image.
"$php_bin" -c "$php_ini" -S "127.0.0.1:$port" -t "$T_DIR" >"$T_DIR/server.log" 2>&1 &
server_pid=$!
ready=0
i=0
while [ "$i" -lt 50 ]; do
	if ! kill -0 "$server_pid" 2>/dev/null; then
		break
	fi
	if "$system_curl" --silent --show-error --fail --noproxy '*' --max-time 1 -D "$T_DIR/headers" -o "$T_DIR/body" "http://127.0.0.1:$port/$probe_name" 2>/dev/null; then
		ready=1
		break
	fi
	i=$((i + 1))
	sleep 0.1
done
if [ "$ready" -ne 1 ]; then
	fail 'PHP built-in server starts for the configured probe' "$(cat "$T_DIR/server.log")"
	finish
fi
pass 'PHP built-in server starts for the configured probe'
if cmp -s "$T_DIR/expected-body" "$T_DIR/body"; then
	pass 'the probe returns its exact unique response body'
else
	fail 'the probe returns its exact unique response body'
fi
if grep -qi '^X-Powered-By:' "$T_DIR/headers"; then
	fail 'PHP HTTP responses omit X-Powered-By' "$(grep -i '^X-Powered-By:' "$T_DIR/headers")"
else
	pass 'PHP HTTP responses omit X-Powered-By'
fi

# The directive must be installed in the shared base stage before any target forks from it.
if awk '/^FROM / { stages++; if (stages > 1) exit } /COPY docker\/php\/conf\.d\/app\.ini \$PHP_INI_DIR\/conf\.d\/app\.ini/ { found = 1 } END { exit !found }' "$T_ROOT/docker/php/Dockerfile"; then
	pass 'shared PHP base stage installs app.ini before target stages'
else
	fail 'shared PHP base stage installs app.ini before target stages'
fi

finish
