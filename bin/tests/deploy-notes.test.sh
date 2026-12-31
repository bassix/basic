#!/bin/bash
# Every note that bin/deploy-host.sh reads, damaged in five ways (#2095, fixtures/damage.sh). Only two answers are right: it refuses and changes nothing,
# or it takes the choice that removes nothing and starts nothing that the note would forbid. Stubs only (fixtures/deploy-stack.sh). The notes of root are in
# deploy-notes-root.test.sh, those of a backup in backup.test.sh.
set -u
. "$(dirname "$0")/lib.sh"
WITHOUT_FAILURES=1 . "$T_ROOT/bin/tests/fixtures/deploy-fail.sh"
. "$T_ROOT/bin/tests/fixtures/damage.sh"
: "${DEPLOY_CALLS:?}" "${base:?}" "${prod:?}" "${DAMAGES:?}"
# What a run may not call when it refuses: a backup, a migration, a start, a stop, a removal, the page.
does='bin/backup.sh|migrations:migrate| up -d| stop | down |docker start|touch /data/maintenance|rm -f /data/maintenance'
now() { printf 'current %s, page %s, workers %s, runs %s' "$(readlink "$place/current" 2>/dev/null)" "$([ -e "$DEPLOY_CALLS.mark" ] && echo on || echo off)" \
  "$(sort "$DEPLOY_CALLS.workers" 2>/dev/null | paste -sd, -)" "$(cat "$DEPLOY_CALLS.live" 2>/dev/null)"; }
refused() { # $1 text of the reason: prints what is wrong
  [ "$T_RC" != 0 ] || echo 'it says success'
  grep -qF "$1" "$T_OUT" "$T_ERR" || echo "the reason is not named: $(cat "$T_ERR" "$T_OUT" | grep -v '^$' | tail -n 1 | cut -c1-160)"
  [ "$(now)" = "$before" ] || echo "changed: $before -> $(now)"
  ! grep -qE "$does" "$DEPLOY_CALLS" || echo "called: $(grep -E "$does" "$DEPLOY_CALLS" | head -n 1 | cut -c1-160)"
}
row() { # $1 name, $2 file below the stack, $3 commit, $4 verified or back, $5 judge, $6 its argument, $7 the damages if not all
  local kind wrong gaps=''
  for kind in ${7:-$DAMAGES}; do
    back; damage "$place/$2" "$kind"; before=$(now)
    deploy "$3" "$4"
    wrong=$("$5" "$6"); [ -z "$wrong" ] || gaps="$gaps"$'\n'"       [$kind: $(printf '%s' "$wrong" | tr '\n' ';')]"
  done
  [ -z "$gaps" ] && pass "$1, damaged: ${7:-$DAMAGES}" || fail "$1" "$gaps"
}

place=$base; mkdir -p "$place/releases"
older=$(release ''); deploy "$older"; former=$(release ''); deploy "$former"
assert_rc 0 'control: two releases have run'
next=$(release ''); listed=$(release Version20270115120000)
keep

# ---- the note of a closed site ----
STUB_MIGRATE_FAIL=1 deploy "$listed"
[ -s "$place/.deploy-maintenance" ] && [ -e "$DEPLOY_CALLS.mark" ] && pass 'control: a listed migration has closed the site' || fail 'the site is not closed' "$(tail -n 5 "$T_ERR")"
mv "$T_DIR/kept" "$T_DIR/kept-open"; keep
row 'the note of a closed site, a release that does not know the migration' .deploy-maintenance "$next" verified refused .deploy-maintenance
row 'the note of a closed site, the same release again' .deploy-maintenance "$listed" verified refused 'cannot read in' 'empty cut short doubled'
row 'the note of a closed site, the way back' .deploy-maintenance "$older" back refused 'cannot read in' 'empty cut short doubled'
export DEPLOY_BACKUP_RESTORED=1
row 'the note of a closed site, after a restored backup' .deploy-maintenance "$former" verified refused 'cannot read in' 'empty cut short doubled'
unset DEPLOY_BACKUP_RESTORED
# It names an archive that no backup can have written, so nobody could protect it: the migration does not start.
rm -rf "$T_DIR/kept"; mv "$T_DIR/kept-open" "$T_DIR/kept"
back; STUB_BACKUP_NAME=nonsense deploy "$listed"
[ "$T_RC" != 0 ] && ! grep -q migrations:migrate "$DEPLOY_CALLS" && [ ! -e "$place/.deploy-maintenance" ] && pass 'a note that nobody could read later is not written' || fail 'the migration started with a useless note'

# ---- the list of the migrations that close a site, in the release that comes. deploy-root.sh compares it with the repository; here only what the text shows ----
row 'the list of a release' "releases/$listed/backend/migrations/needs-maintenance.txt" "$listed" verified refused 'Cannot read which migrations' 'empty cut unreadable'
closes() { [ "$T_RC" = 0 ] && grep -q 'touch /data/maintenance/on' "$DEPLOY_CALLS" || echo "the site was not closed (exit code $T_RC)"; }
row 'the list of a release' "releases/$listed/backend/migrations/needs-maintenance.txt" "$listed" verified closes '' 'short doubled'

# ---- which release runs ----
row 'current' current "$next" verified refused ''
row 'current, the way back' current "$older" back refused ''

# ---- the networks: a note that is not the present one replaces all containers in one step, which nobody has to fear ----
careful() { [ "$T_RC" = 0 ] && grep -q 'all containers are replaced together' "$T_OUT" && [ -s "$place/.deploy-networks" ] || echo "not the careful way (exit code $T_RC)"; }
row 'the note about the networks' .deploy-networks "$next" verified careful '' 'empty cut doubled'
row 'the note about the networks' .deploy-networks "$next" verified refused 'is not what a deployment makes there' unreadable

# ---- the lock of the backups ----
row 'the lock for backups' .work-lock "$next" verified refused 'is not what a deployment makes there' unreadable

# ---- the version of a release that ran before: only a label for the former release, but the way back asks for it ----
row 'the version of a release, the way back' "releases/$older/.deploy-version" "$older" back refused 'it must be a release that has run here'
serves() { [ "$T_RC" != 0 ] && [ "$(basename "$(readlink "$place/current")")" = "$former" ] && [ "$(cat "$DEPLOY_CALLS.live")" = "sha-${former:0:12}" ] || echo 'the former release does not serve'; }
export STUB_HEALTH_FAIL=1
row 'the version of the former release, when the new one is ill' "releases/$former/.deploy-version" "$next" verified serves ''
export STUB_HEALTH_FAIL=0

# ---- production: the environment ----
place=$prod former=''; rm -rf "${DEPLOY_CALLS:?}".*; : > "$DEPLOY_CALLS"
first=$(release ''); deploy "$first"; assert_rc 0 'control: the first deployment of production'; second=$(release ''); keep
row 'the environment of a stack' .deploy-environment "$second" verified refused 'Cannot read in' 'empty cut short doubled'
row 'the environment of a stack' .deploy-environment "$second" verified refused 'is not what a deployment makes there' unreadable
finish
