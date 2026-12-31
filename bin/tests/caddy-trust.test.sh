#!/bin/bash
# Worktree-safe public CA export; no implicit trust-store mutations.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout with spaces"
mkdir -p "$root/bin" "$T_DIR/stubs"
cp "$T_ROOT"/bin/{_base,_project,_docker,docker-list,caddy-trust}.sh "$root/bin/"
mkdir -p "$root/bin/lib"; cp "$T_ROOT/bin/lib/compose-defaults.sh" "$T_ROOT/bin/lib/env-value.sh" "$root/bin/lib/"
cp "$T_ROOT"/docker-compose* "$root/"
cp "$T_ROOT/.env.dist" "$root/.env"
export DOCKER_LIST_ROOT="$root" DOCKER_HISTORY="$T_DIR/docker-history"
export TRUST_CALLS="$T_DIR/trust-calls" TEST_CA="$T_DIR/ca.crt" TEST_RUNNING=0 TEST_OS=Darwin
unset DOCKER_ENV_FILE DB DOCKER_MODE
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T_DIR/ca.key" -out "$TEST_CA" -days 1 -subj /CN=Test-Caddy-CA >/dev/null 2>&1
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf '%s\n' "$*" >> "$DOCKER_HISTORY"
while [ $# -gt 0 ]; do
  case "$1" in
    ps) [ "$TEST_RUNNING" = 0 ] || echo test-caddy; exit 0 ;;
    cp) [ "$2" = caddy:/data/caddy/pki/authorities/local/root.crt ] || exit 1
        cp "$TEST_CA" "$3"; exit $? ;;
  esac
  shift
done
exit 1
SH
cat > "$T_DIR/stubs/security" <<'SH'
#!/bin/bash
printf '%s\n' "$@" >> "$TRUST_CALLS"
SH
cat > "$T_DIR/stubs/uname" <<'SH'
#!/bin/bash
printf '%s\n' "$TEST_OS"
SH
chmod +x "$T_DIR/stubs/"*
PATH="$T_DIR/stubs:$PATH"
export PATH
run "$root/bin/caddy-trust.sh"
assert_rc 1 'missing running container fails'
assert_contains "$T_ERR" 'Caddy is not running' 'missing container error is actionable'
[ ! -d "$root/docker-data/caddy" ] && pass 'missing container creates no export' || fail 'unexpected export directory'
export TEST_RUNNING=1
run "$root/bin/caddy-trust.sh" --db sqlite
assert_rc 0 'CA export succeeds with stack selection and a spaced checkout path'
assert_file "$root/docker-data/caddy/root.crt" 'public CA is exported inside the selected checkout'
run cmp "$TEST_CA" "$root/docker-data/caddy/root.crt"
assert_rc 0 'export contains the public CA from Caddy'
run "$root/bin/caddy-trust.sh"
assert_contains "$T_OUT" 'Fingerprint=' 'export prints its SHA-256 fingerprint'
assert_contains "$T_OUT" "$root/docker-data/caddy/root.crt" 'export prints the full certificate path'
assert_contains "$T_OUT" 'curl --cacert docker-data/caddy/root.crt' 'curl trust instructions are printed'
assert_contains "$T_OUT" NODE_EXTRA_CA_CERTS 'Node trust instructions are printed'
[ ! -f "$TRUST_CALLS" ] && pass 'default export never changes the trust store' || fail 'implicit keychain change'
run "$root/bin/caddy-trust.sh" --install
assert_rc 0 'explicit human installation uses the macOS user keychain'
assert_contains "$TRUST_CALLS" "$HOME/Library/Keychains/login.keychain-db" 'installation targets the user keychain'
assert_not_contains "$TRUST_CALLS" sudo 'installation never requests system privileges'
rm "$TRUST_CALLS"
export TEST_OS=Linux
run "$root/bin/caddy-trust.sh" --install
assert_rc 0 'Linux prints installation instructions'
assert_contains "$T_OUT" update-ca-certificates 'Linux instructions name the trust update command'
[ ! -f "$TRUST_CALLS" ] && pass 'Linux does not invoke keychain tooling' || fail 'unexpected trust command'
run "$root/bin/caddy-trust.sh" --without caddy
assert_rc 1 'deselected Caddy is rejected'
finish
