#!/bin/bash
# The operator's way to the persona keys on a host whose .env belongs to root (#2095): bin/deploy-persona.sh, called through one sudo rule,
# and bin/mail-accounts.sh --installation on the other side. The real tool runs from a release that deploy-root.sh created; ssh, sudo and
# the console of the stack are stand-ins, nothing is contacted.
set -u
. "$(dirname "$0")/lib.sh"
if ! command -v node >/dev/null 2>&1; then echo 'SKIP: node is missing (the persona tool is Node)'; finish; fi
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
: "${T_DIR:?}" "${base:?}" "${state:?}" "${etc:?}" "${inst:?}"
real_node=$(command -v node)
make_stub node <<SH
#!/bin/bash
printf 'node %s\n' "\$*" >> "$calls.node"
case "\$*" in *'--host-operation apply'*) [ ! -e "$T_DIR/watch.cjs" ] || WATCHED="$calls.order" exec "$real_node" --require "$T_DIR/watch.cjs" "\$@" ;; esac
exec "$real_node" "\$@"
SH
# The console of the stack and the private address of its mail catcher.
make_stub docker <<'SH'
#!/bin/bash
case "$1 $2 $3 $4" in
  'ps '*) ;; # the wrapper asks whether this host carries a production
  'inspect '*' acme-dev_mailer') echo '{"acme-dev_internal":{"IPAddress":"172.31.254.9"}}' ;;
  'exec -i acme-dev_php php') cat > /dev/null
    case "$*" in *app:staff:ensure*) echo '{"status":"created","password":"synthetic-app-password"}' ;; esac ;;
  *) exit 9 ;;
esac
SH
mkdir -p "$work/mcr/tools" "$work/mcr/server"
cp "$T_ROOT/mcr/tools/ensure-role-accounts.mjs" "$work/mcr/tools/"
cp "$T_ROOT"/mcr/server/*.mjs "$work/mcr/server/"
head=$(commit_on develop 'with the persona tool')
printf 'APP_NAME=acme-dev\nDOCKER_MODE=staging\nAPP_SECRET=synthetic-host-secret\n' > "$base/.env"
call "deploy dev $head"
assert_rc 0 'control: the release is deployed by the wrapper'
mkdir -p "$etc/operators"
echo acme-dev > "$etc/operators/anna"
stub_reset() { stub_set account anna; stub_set flock_busy 0; }
stub_reset
persona() { # $1 standard input
  : > "$calls.node"
  run env -i PATH=/usr/bin:/bin SUDO_USER="$(cat "$stubstate/account")" bash "$inst/deploy-persona.sh" < <(printf '%s' "$1")
}
refused() { # $1 expected exit code, $2 text of the message, $3 description, $4 standard input
  persona "${4-persona config dev acme-dev$'\n'}"
  assert_rc "$1" "$3"
  assert_contains "$T_ERR" "$2" "$3: the reason is named"
  assert_eq '' "$(cat "$calls.node")" "$3: the tool did not start"
}

# ---- what an operator may ask ----
persona $'persona config dev acme-dev\n'
assert_rc 0 'the configuration of the stack is read as root'
assert_contains "$T_OUT" '"config":' 'the tool answers'
assert_not_contains "$T_OUT" synthetic-host-secret 'and gives out nothing but the mail settings'
assert_contains "$calls.node" "$base/releases/$head/mcr/tools/ensure-role-accounts.mjs --host-operation config --environment dev --env-file $base/.env" \
  'the tool of the running release got the .env of the stack, both from the configuration of the host'
for line in '' 'persona' 'persona config dev' 'persona config prod acme-dev' 'persona delete dev acme-dev' 'persona config dev acme-dev extra' 'persona config dev ../acme-dev' \
  "persona config dev acme-dev;touch $canary" 'deploy dev acme-dev' ' persona config dev acme-dev' "$(printf 'x%.0s' $(seq 1 300))"; do
  refused 2 'the first line is not' "refused: '${line:0:34}'" "$line"$'\n'
done
refused 2 'may not change the stack acme-live' 'a stack that is not on the list of the operator' $'persona config dev acme-live\n'
with_stub account carl refused 2 'carl may not change the stack' 'a login without a list'
with_stub account root refused 2 'no operator' 'a call that did not come through sudo'
chmod 666 "$etc/operators/anna"; refused 2 'may not change the stack' 'a list that others can write'; chmod 644 "$etc/operators/anna"
echo acme-stage >> "$etc/operators/anna"
refused 2 'no configuration names the stack' 'a stack without a configuration' $'persona config stage acme-stage\n'
write_conf prod
echo acme-prod >> "$etc/operators/anna"
refused 2 'the first line is not' 'production, also when it is on the list' $'persona config prod acme-prod\n'
rm "$etc/$account/prod.conf"
run env -i PATH=/usr/bin:/bin SUDO_USER=anna bash "$inst/deploy-persona.sh" config </dev/null
assert_rc 2 'an argument is refused'
assert_eq missing "$([ -e "$canary" ] && echo present || echo missing)" 'no refused input was executed'

# ---- nothing that somebody else could have written runs as root ----
chmod 660 "$base/.env"; refused 2 'not owned by root or can be written' 'an .env that a group can write'; chmod 600 "$base/.env"
mv "$state/acme-dev/releases/$head" "$T_DIR/mark"
refused 2 'was not created by deploy-root.sh' 'a release that the wrapper did not create'
mv "$T_DIR/mark" "$state/acme-dev/releases/$head"
chmod 777 "$base/releases/$head"; refused 2 'was not created by deploy-root.sh' 'a release that others can write'; chmod 755 "$base/releases/$head"
with_stub flock_busy 1 refused 1 'a deployment holds the lock' 'a change while a deployment runs' $'persona apply dev acme-dev\n{}'
# A deployment ends in the moment before the lock is taken: the tool of the release that runs now is the one that counts, and this release has none.
running_before=$(readlink "$base/current"); mkdir "$base/releases/$sha"; chmod 755 "$base/releases/$sha"; : > "$state/acme-dev/releases/$sha"
printf 'ln -sfn "%s" "%s"\n' "$base/releases/$sha" "$base/current" > "$stubstate/at_lock"
refused 1 'the running release has no tool' 'a change while a deployment ends' $'persona apply dev acme-dev\n{}'
: > "$stubstate/at_lock"; ln -sfn "$running_before" "$base/current"
persona $'persona apply dev acme-dev\n{"environment":"dev","users":[]}'
assert_rc 2 'the tool itself refuses a wrong request'
assert_not_contains "$base/.env" MAIL_PERSONA 'and the .env is unchanged'

# ---- the whole way from the operator's machine ----
make_stub ssh <<'SH'
#!/bin/bash
printf '%s\n' "$*" >> @@CALLS@@.ssh
[ "$1 $2 $3 $5" = '-T -o BatchMode=yes --' ] || exit 9
shift 5
exec "$@"
SH
# A server that loses its power while the .env is written keeps a whole backup of it: the copy is on the disk before the file is touched.
cat > "$T_DIR/watch.cjs" <<'JS'
const fs = require("node:fs"), names = new Map(), log = (what, name) => fs.appendFileSync.call(fs, process.env.WATCHED, `${what} ${name.split("/").slice(-1)[0].replace(/^[0-9-]+-env$/, "copy")}\n`);
const { openSync, writeFileSync, fsyncSync } = fs;
fs.openSync = (path, ...rest) => { const descriptor = openSync(path, ...rest); names.set(descriptor, String(path)); return descriptor; };
fs.writeFileSync = (target, ...rest) => { const name = String(names.get(target) ?? target); if (/env$/.test(name)) log("write", name); return writeFileSync(target, ...rest); };
fs.fsyncSync = (descriptor) => { log("sync", names.get(descriptor)); return fsyncSync(descriptor); };
require("node:module").syncBuiltinESMExports();
JS
accounts="$T_DIR/accounts.json"
(umask 077; echo '{"version":1,"accounts":[]}' > "$accounts")
provision() { # further options
  : > "$calls.ssh"
  run bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --opt-in --environment dev --accounts-file "$accounts" --runtime docker:acme-dev_php "$@"
}
before=$(cat "$base/.env")
provision --ssh anna@host.example.test --installation "$inst"
assert_contains "$T_ERR" 'deploy-admin.sh <environment> <stack> again), then run this command again' 'the operator is told what comes next'
assert_eq "-T -o BatchMode=yes anna@host.example.test -- sudo -n -- $inst/deploy-persona.sh" "$(sort -u "$calls.ssh")" 'only the fixed command crosses the connection; the request and the passwords go through standard input'
assert_eq "$before" "$(head -n 3 "$base/.env")" 'the own lines of the .env are unchanged'
assert_eq 7 "$(tail -n +4 "$base/.env" | grep -c '^MAIL_PERSONA')" 'the persona keys were added by root'
assert_eq -rw------- "$(ls -l "$base/.env" | cut -c1-10)" 'the .env stays closed'
assert_eq 'write copy;sync copy;sync .archive;sync acme-dev;write .env;sync .env' "$(paste -sd ';' "$calls.order")" 'the first backup of the .env, its new folder and the name of that folder are on the disk before the file is touched, and then the file'
password=$(sed -n 's/^MAIL_PERSONA_ADMIN_PASSWORD=//p' "$base/.env")
[ -n "$password" ] && ! grep -qF "$password" "$T_OUT" "$T_ERR" "$calls.ssh" "$calls.node" && pass 'no mailbox password in output or arguments' || fail 'a mailbox password leaked'
provision --ssh anna@host.example.test --installation "$inst" --stack-dir "$base"
assert_rc 2 'the new and the older way exclude each other'
provision --installation "$inst"
assert_rc 2 'an installation without a host is refused'
provision --ssh anna@host.example.test --installation relative/dir
assert_rc 2 'a relative installation is refused'
assert_eq '' "$(cat "$calls.ssh")" 'and no host is asked'
finish
