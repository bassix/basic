#!/bin/bash
# bin/project-env.sh: the local environment of a build-out is derived from its name (port block, EDGE subnet, Gitea repository,
# image/compose name) without touching what was set by hand (#1030). Docker, lsof are stubs.
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/project-env.sh"
mkdir -p "$T_DIR/stubs"
# docker stub: published ports and network subnets come from files so a test can place a "running" stack.
cat >"$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
case "$1" in
	info) exit 0 ;;
	ps) cat "$STUB_PORTS" 2>/dev/null ;;
	network) case "$2" in ls) echo n1; echo n2 ;; inspect) cat "$STUB_SUBNETS" 2>/dev/null ;; esac ;;
esac
SH
printf '#!/bin/bash\nexit 0\n' >"$T_DIR/stubs/lsof"
chmod +x "$T_DIR/stubs/docker" "$T_DIR/stubs/lsof"
export PATH="$T_DIR/stubs:$PATH" STUB_PORTS="$T_DIR/ports" STUB_SUBNETS="$T_DIR/subnets"
: >"$STUB_PORTS"; : >"$STUB_SUBNETS"
E="$T_DIR/env"
val() { sed -n "s/^$1=//p" "$E"; }

run "$SCRIPT"; assert_rc 1 "no arguments is a usage error"
run "$SCRIPT" "Bad_Name" --env-file "$E"; assert_rc 1 "an invalid name is refused"
run "$SCRIPT" kind --number 02 --env-file "$E"; assert_rc 1 "block 02 belongs to the starter"
run "$SCRIPT" kind --number 7 --env-file "$E"; assert_rc 1 "a number needs two digits"
[ ! -e "$E" ] && pass "refused calls write nothing" || fail "refused calls write nothing"

run "$SCRIPT" basic --env-file "$E"
assert_rc 0 "the starter name derives nothing"
[ ! -e "$E" ] && pass "the starter project creates no file" || fail "the starter project creates no file"

# Starter running (102xx, edge 250 and stage 251 are never offered), a build-out on 103xx and edge 252.
printf '127.0.0.1:10200->80/tcp, 127.0.0.1:10260->3306/tcp\n0.0.0.0:10310->8443/tcp\n' >"$STUB_PORTS"
printf '172.30.250.0/29\n172.30.252.0/29\n' >"$STUB_SUBNETS"
run "$SCRIPT" acme-shop --remote git@git.example.invalid:acme/acme-shop.git --env-file "$E"
assert_rc 0 "a build-out environment is derived"
assert_eq 10400 "$(val NGINX_PORT)" "the first block without a published or listening port is taken (103 is busy)"
assert_eq http://localhost:10400 "$(val SSR_API_BASE_URL)" "URLs holding a port follow the block"
assert_eq 10490 "$(val MCR_PORT)" "every 102NN value moves to the block"
assert_eq 10410 "$(val CADDY_PORT)" "the Caddy port keeps its offset in the block"
assert_eq 172.30.253.0/29 "$(val EDGE_SUBNET)" "the subnet skips existing Docker networks"
assert_eq 172.30.253.2 "$(val EDGE_CADDY_ADDR)" "Caddy address follows the subnet"
assert_eq 172.30.253.3 "$(val EDGE_NGINX_ADDR)" "nginx address follows the subnet"
assert_eq acme-shop "$(val APP_NAME)" "APP_NAME is the project name"
assert_eq acme-shop "$(val IMAGE_REPOSITORY)" "images are named after the project"
assert_eq '"acme"' "$(val GITEA_OWNER)" "the Gitea owner comes from the remote"
assert_eq '"acme-shop"' "$(val GITEA_REPO)" "the Gitea repository comes from the remote"
assert_eq 0 "$(grep -v "^#" "$E" | grep -cE "(^|[^0-9])102[0-9][0-9]([^0-9]|$)")" "no starter port is left"
case "$(ls -l "$E")" in -rw-------*) pass "the new environment file is mode 600" ;; *) fail "mode 600" ;; esac
assert_contains "$T_ERR" "acme-shop-backup-" "the output names the backup prefix"
assert_contains "$T_ERR" "10400-10499" "the output prints the port block"
assert_contains "$T_ERR" "172.30.253.0/29" "the output prints the subnet"

cp "$E" "$T_DIR/first"
run "$SCRIPT" acme-shop --env-file "$E"
assert_rc 0 "a second run succeeds"
cmp -s "$E" "$T_DIR/first" && pass "a second run changes nothing" || fail "a second run changes nothing"

# A secret that happens to contain 102NN survives (the first run and a re-run); only port and URL keys are rewritten (#1049).
perl -pi -e 's/^DB_PASSWORD=.*/DB_PASSWORD=ab10234cd/; s/^SETUP_TOKEN=.*/SETUP_TOKEN=10299/' "$E"
run "$SCRIPT" acme-shop --env-file "$E"
assert_rc 0 "a re-run with a secret holding 102NN succeeds"
assert_eq ab10234cd "$(val DB_PASSWORD)" "a secret containing 102NN is not touched"
assert_eq 10299 "$(val SETUP_TOKEN)" "a secret that is a 102NN number is not touched"
rm -f "$E"; cp "$T_ROOT/.env.dist" "$E"
perl -pi -e 's/^DB_PASSWORD=.*/DB_PASSWORD=ab10234cd/' "$E"
run "$SCRIPT" acme-shop --number 08 --env-file "$E"
assert_eq ab10234cd "$(val DB_PASSWORD)" "the first run leaves the secret alone as well"
assert_eq 10890 "$(val MCR_PORT)" "the port keys still move"

# Values set by hand stay; --number decides the block.
rm -f "$E"; cp "$T_ROOT/.env.dist" "$E"
perl -pi -e 's/^NGINX_PORT=.*/NGINX_PORT=18000/; s/^EDGE_SUBNET=.*/EDGE_SUBNET=172.30.100.0\/29/; s/^GITEA_REPO=.*/GITEA_REPO="mine"/' "$E"
run "$SCRIPT" cust --remote https://git.example.invalid/o/r.git --env-file "$E"
assert_rc 0 "a partly configured environment is accepted"
assert_eq 18000 "$(val NGINX_PORT)" "a port set by hand stays"
assert_eq 10200 "$(val ADMIN_DEV_PORT | sed 's/43$/00/')" "the other ports stay too (no mixed blocks)"
assert_eq 172.30.100.0/29 "$(val EDGE_SUBNET)" "a subnet set by hand stays"
assert_eq '"mine"' "$(val GITEA_REPO)" "a Gitea repository set by hand stays"
assert_eq cust "$(val APP_NAME)" "APP_NAME is still derived"

# The new .env of a checkout is a local environment (#1997); a named file, for example for a server, keeps prod of the template.
C="$T_DIR/checkout"
mkdir -p "$C/bin/lib"
cp "$SCRIPT" "$C/bin/"; cp "$T_ROOT/bin/lib/common.sh" "$C/bin/lib/"; cp "$T_ROOT/.env.dist" "$C/"
mode_of() { sed -n 's/^DOCKER_MODE=//p' "$1"; }
run env -u DOCKER_MODE "$C/bin/project-env.sh" cust --number 55 --dry-run
assert_contains "$T_ERR" "local environment; for a server see docs/go-live.md" "the output names the local mode"
[ ! -e "$C/.env" ] && pass "a dry run in a checkout writes nothing" || fail "a dry run in a checkout writes nothing"
run env -u DOCKER_MODE "$C/bin/project-env.sh" cust --number 55
assert_eq dev "$(mode_of "$C/.env")" "the new .env of a checkout is for local work"
run env DOCKER_MODE=prod "$C/bin/project-env.sh" cust --number 55
assert_eq dev "$(mode_of "$C/.env")" "an existing .env keeps its mode"
rm -f "$C/.env"
run env DOCKER_MODE=prod "$C/bin/project-env.sh" cust --number 55
assert_eq prod "$(mode_of "$C/.env")" "an explicit mode wins"
rm -f "$E"
run env -u DOCKER_MODE "$SCRIPT" cust --number 55 --env-file "$E"
assert_eq prod "$(mode_of "$E")" "a named environment file keeps the strict mode"

rm -f "$E"
run "$SCRIPT" cust --number 55 --dry-run --env-file "$E"
assert_rc 0 "a dry run succeeds"
[ ! -e "$E" ] && pass "a dry run writes nothing" || fail "a dry run writes nothing"
assert_contains "$T_ERR" "15500-15599" "a dry run prints the chosen block"
run "$SCRIPT" cust --number 55 --env-file "$E"
assert_eq 15500 "$(val NGINX_PORT)" "--number chooses the block"

# Every candidate subnet taken: refuse instead of colliding.
rm -f "$E"; : >"$STUB_PORTS"
printf '172.30.0.0/16\n' >"$STUB_SUBNETS"
run "$SCRIPT" cust --env-file "$E"
assert_rc 1 "no free subnet is an error"
assert_contains "$T_ERR" "No free /29" "the error names the cause"

# Without Docker nothing is verified, and the output says so.
rm -f "$E"; : >"$STUB_SUBNETS"
printf '#!/bin/bash\nexit 1\n' >"$T_DIR/stubs/docker"
run "$SCRIPT" cust --env-file "$E"
assert_rc 0 "without Docker a default is taken"
assert_contains "$T_ERR" "no Docker" "the unverified choice is flagged"

finish
