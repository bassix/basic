#!/bin/bash
# bin/deploy-host.sh on dev, where every call fails once (#2284, #2095): an ordinary deployment; what the backup of a first deployment may say; and a
# folder of the stack that nobody can list. The other deployments are in deploy-fail and deploy-fail-listed.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-fail-dev.sh"
# No answer of the backup is not "no database yet". Only SQLite can have none, only in a stack that nobody has set up by hand, and the backup has to say it.
none='backup: no SQLite database yet, nothing to back up'
starts() { # $1 what, $2 yes or no, $3… settings of the stand-ins
  back; if [ "${engine:-}" = sqlite ]; then { sed '/^DB=/d' "$place/.env"; echo DB=sqlite; } > "$T_DIR/c"; cat "$T_DIR/c" > "$place/.env"; fi
  export "${@:3}"; deploy "$first"; unset STUB_BACKUP_SAYS STUB_CONTAINERS
  grep -q 'doctrine:migrations:migrate' "$DEPLOY_CALLS" && now=yes || now=no
  assert_eq "$2" "$now" "$1"
}
export STUB_CONTAINERS_OF=basic-dev
starts 'the backup of a first deployment says nothing: no migration' no STUB_BACKUP_SAYS=' '
starts 'nor with MariaDB when it speaks of SQLite' no "STUB_BACKUP_SAYS=$none"
engine=sqlite
starts 'SQLite without a file: the first deployment goes on' yes "STUB_BACKUP_SAYS=$none"
starts 'SQLite, and the backup says nothing: no migration' no STUB_BACKUP_SAYS=' '
starts 'SQLite, and the backup says something else: no migration' no STUB_BACKUP_SAYS='backup: done'
starts 'SQLite in a stack that somebody has set up by hand: no migration without an archive' no "STUB_BACKUP_SAYS=$none" STUB_CONTAINERS=id
two_releases
kind 'ordinary deployment' "$ordinary" verified
# From the n-th look on nobody can list the folder of the stack: is there a note of a closed site? Nobody knows, and a healthy site must not be closed for it.
mv "$T_DIR/stubs/ls" "$T_DIR/ls-aside"
cat > "$T_DIR/stubs/ls" <<SH
#!/bin/bash
if [ "\$1 \$2" = "-A $place" ]; then echo x >> "$DEPLOY_CALLS.looks"; [ "\$(wc -l < "$DEPLOY_CALLS.looks")" -lt "\$STUB_BLIND" ] || exit 2; fi
exec $(PATH=$FAIL_PLAIN command -v ls) "\$@"
SH
chmod +x "$T_DIR/stubs/ls"
for target in "$ordinary" "$listed"; do
  closes=''; [ "$target" = "$ordinary" ] || closes=closes
  STUB_BLIND=999; export STUB_BLIND; back; deploy "$target"; wanted=$(site); gaps=''
  for STUB_BLIND in $(seq 1 60); do
    back; deploy "$target"; wrong=$(honest); [ -z "$wrong" ] || gaps="$gaps [from look $STUB_BLIND: $wrong]"
    [ "$T_RC" != 0 ] || break
  done
  [ -z "$gaps" ] && [ "$STUB_BLIND" -gt 5 ] && [ "$T_RC" = 0 ] && pass "blind from any of $STUB_BLIND looks on: no healthy site is closed" || fail "blind from a look on ($STUB_BLIND)" "$gaps"
done
mv "$T_DIR/ls-aside" "$T_DIR/stubs/ls"
finish
