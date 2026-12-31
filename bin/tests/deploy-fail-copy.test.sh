#!/bin/bash
# bin/deploy-host.sh in production with a copy of the backup outside the host (#2626): every call that the copy adds fails once. The other calls are in
# deploy-fail-prod and its two neighbours. The frame and the judge of the site are in fixtures/deploy-fail.sh.
set -u
. "$(dirname "$0")/lib.sh"
needs_php sodium zlib
T_DIR=$(cd "$T_DIR" && pwd -P); T_OUT="$T_DIR/stdout"; T_ERR="$T_DIR/stderr" # a target is named without a link, and a Mac has one in this path
STUB_PHP=$(command -v php); export STUB_PHP STUB_BACKEND="$T_DIR/backend" STUB_FIXTURES="$T_ROOT/bin/tests/fixtures" STUB_APP=acme-prod STUB_BACKUP_NAME=now
. "$T_ROOT/bin/tests/fixtures/sealing.sh"; sealing_backend "$STUB_BACKEND"
. "$T_ROOT/bin/tests/fixtures/share-stat.sh"
mkdir "$T_DIR/stubs"; share_stat "$T_DIR/stubs" "$T_DIR/share" # before every tool gets its failure
. "$T_ROOT/bin/tests/fixtures/deploy-fail.sh"
: "${prod:?}" "${FAIL:?}" "${FAIL_PLAIN:?}"
share="$T_DIR/share"; mkdir "$share"; echo acme-prod > "$share/.backup-target"
"$STUB_PHP" "$STUB_BACKEND/bin/backup-seal.php" keygen > "$T_DIR/key"
place=$prod former=''
first=$(release ''); keep; back; deploy "$first"; former=$first
assert_rc 0 'the first deployment succeeds'
ordinary=$(release ''); listed=$(release Version20270115120000); keep
closed() { rm -rf "$share"/*.sealed*; back; } # the way back to the start, with an empty share
copied() { # the site is as it should be, and nothing migrates without a whole copy on the share
  local file good=''
  honest
  for file in "$share"/*.sealed; do
    [ -e "$file" ] || continue
    [ "$(head -n 1 "$file.sha256" 2>/dev/null)" = "$(shasum -a 256 < "$file" | cut -d' ' -f1)  ${file##*/}" ] && good=yes || printf ' a copy has its name and is not good;'
  done
  [ -n "$good" ] || ! grep -q 'doctrine:migrations:migrate' "$DEPLOY_CALLS" || printf ' the migration ran without a copy;'
  [ -z "$(find "$share" -name '.unfinished-*')" ] || grep -q 'cannot be removed' "$T_OUT" "$place"/logs/*.log || printf ' something unfinished stays without a word'
}
with_copy() { # $1 name, $2 commit, $3 may the site be closed, $4 so many cases at least
  target=$2 word=verified closes=${3:-}
  sed -i.plain '/^BACKUP_/d' "$place/.env"; rm "$place/.env.plain"; keep; back
  : > "$FAIL/calls"; deploy "$target" "$word"; sort -u "$FAIL/calls" "$FAIL/seen" > "$FAIL/skip"; wanted=$(site)
  back; printf 'BACKUP_TARGET=%s\nBACKUP_PUBLIC_KEY=%s\n' "$share" "$("$STUB_PHP" "$STUB_BACKEND/bin/backup-seal.php" public-key < "$T_DIR/key")" >> "$place/.env"; keep
  start() { deploy "$target" "$word"; }
  FAIL_LEAST=${4:-20} FAIL_SKIP="$FAIL/skip" fail_table "$1" closed start copied '^(docker image inspect [^-]|dd iflag=nocache count=0$)'
}
: > "$FAIL/seen"; with_copy 'ordinary deployment with a copy' "$ordinary"
sed 's/^[0-9]* //' "$FAIL/all" > "$FAIL/seen" # the second table fails only the calls that the first one does not have
STUB_BREAKING=1 with_copy 'deployment with a listed migration and a copy' "$listed" closes 1
finish
