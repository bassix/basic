#!/bin/bash
# The contention notice must precede the blocking call. Exercise the wrapper with a real signal and a local release.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/deploy-target.sh"
. "$T_ROOT/bin/lib/fs-probe.sh"
. "$T_ROOT/bin/lib/deploy-root-config.sh"

state=$T_DIR/state
mkdir -p "$state/releases"
flock() {
  case "$*" in
    '-n 9') return 1 ;;
    '-w 60 9') echo blocking >&2 ;;
    *) return 1 ;;
  esac
}
run wait_for_deployment
assert_eq $'Waiting up to 60 seconds for another deployment\nblocking' "$(cat "$T_ERR")" 'fetching before the progress file exists is normal'
for step in start backup migration; do
  case "$step" in start) work='another deployment' ;; backup) work='a backup' ;; migration) work='the migration of the previous deployment' ;; esac
  printf '%s\n' start "$step" > "$state/progress"
  run wait_for_deployment
  assert_eq "Waiting up to 60 seconds for $work"$'\nblocking' "$(cat "$T_ERR")" "$step: one notice before the wait"
done
tail() { echo migration; return 2; }
run wait_for_deployment
assert_eq $'Cannot read deployment progress\nWaiting up to 60 seconds for another deployment\nblocking' "$(cat "$T_ERR")" 'a failed read cannot identify the work'
unset -f tail

cfg_base=$T_DIR/stack
cfg_env=dev cfg_keep=2 cfg_url=https://example.invalid cfg_repository_url=https://example.invalid/site.git
cfg_stack=example-dev cfg_nginx=10200 cfg_caddy=10210 cfg_repository=example/site
sha=$(printf '%040d' 1)
release=$cfg_base/releases/$sha
mkdir -p "$cfg_base/releases" "$T_DIR/fail"
run mark_new_release "$sha" ''
assert_eq 1 "$DEPLOY_NEW_RELEASE" 'a successful listing without a match permits cleanup'
assert_eq '' "$(cat "$T_ERR")" 'no match is normal'
for tool in ls grep; do
  printf '#!/bin/sh\nexit 2\n' > "$T_DIR/fail/$tool"
  chmod +x "$T_DIR/fail/$tool"
  DEPLOY_NEW_RELEASE=1
  PATH="$T_DIR/fail:$PATH" run mark_new_release "$sha" ''
  assert_rc 0 "$tool: the deployment continues"
  assert_eq 0 "$DEPLOY_NEW_RELEASE" "$tool: the release and images stay"
  assert_eq 'Cannot tell whether the release is new. A failed build will keep the release and its images' "$(cat "$T_ERR")" "$tool: one warning"
  rm "$T_DIR/fail/$tool"
done
mkdir -p "$release/bin"
run mark_new_release "$sha" ''
assert_eq 0 "$DEPLOY_NEW_RELEASE" 'an existing release stays'
touch "$state/releases/$sha"
ln -s "$release" "$cfg_base/current"
TRUSTED_OWNER_UIDS="0 $(id -u)"
cat > "$release/bin/deploy-host.sh" <<'SH'
#!/bin/bash
# Deployment freshness guard v1.
: origin_check=${12:-remote}
[ -z "$STEP" ] || echo "$STEP" >&4
echo 'last child diagnostic' >&2
kill -"$STOP" "$$"
SH
# The old argument contract alone does not protect an interrupted administrator switch.
run takes_words "$sha"
assert_rc 0 'control: the older script accepts verified and back'
run script_for "$sha"
assert_rc 1 'no safe administrator script is available'
newer=$(printf '%040d' 2)
mkdir -p "$cfg_base/releases/$newer/bin"
touch "$state/releases/$newer"
cp "$T_ROOT/bin/deploy-host.sh" "$cfg_base/releases/$newer/bin/"
selected=$(script_for "$sha" "$newer")
assert_eq "$newer" "$selected" 'the real host script can recover the older release'
# After the kill current already names the target and only the volume remembers the page.
recover() (
  sed -n '/^health() {/,/^}/p; /^reports_release() {/,/^}/p; /^maintenance_end() {/,/^}/p' \
    "$cfg_base/releases/$selected/bin/deploy-host.sh" > "$T_DIR/recover.sh"
  . "$T_DIR/recover.sh"
  base=$cfg_base marked=0 maintenance_mark=/data/maintenance/on APP_VERSION=develop APP_COMMIT=${sha:0:12}
  dc() {
    case "$*" in
      'cp caddy:'*) return 0 ;;
      *'echo on') echo on ;;
      *'caddy wget '*) printf '{"version":"develop","commit":"%s"}' "$APP_COMMIT" ;;
      *'rm -f '*) echo opened ;;
      *) return 1 ;;
    esac
  }
  check_behind_page() { echo 'public page failed'; return 1; }
  health
)
run recover
assert_rc 1 'a matching internal API cannot override a failed public page on recovery'
assert_eq 'public page failed' "$(cat "$T_OUT")" 'the chosen script checked the page and never removed the mark'
# Keep the wrapper's traps and descriptor changes inside its own shell.
invoke() ( host_script "$sha" develop verified 'PRIVATE=canary' )
for step in start migration migrated; do
  case "$step" in
    start) site='not closed for maintenance. Check the address' db='was not changed by this run' STOP=TERM ;;
    migration) site=closed db='may have changed' STOP=KILL; touch "$cfg_base/.deploy-maintenance" ;;
    migrated) site='not closed for maintenance. Check the address' db='completed migration' STOP=KILL; rm "$cfg_base/.deploy-maintenance" ;;
  esac
  export STOP
  STEP=$step run invoke
  assert_rc 1 "$step: the wrapper reports failure"
  assert_eq "last child diagnostic"$'\n'"Deployment interrupted. Site $site. The database $db. Run bin/deploy.sh dev $sha" "$(cat "$T_ERR")" "$step: only the diagnostic and the recovery line reach the caller"
  assert_eq "$step" "$(cat "$state/progress")" "$step: the lock holder names its work"
done
STEP='' run invoke
assert_eq "Deployment interrupted. Site not closed for maintenance. Check the address. The database may have changed. Run bin/deploy.sh dev $sha" "$(tail -n 1 "$T_ERR")" 'an older release sends no phase'
host_state() {
  if [ "$2" = "$cfg_base/.deploy-maintenance" ]; then echo error; else sh -c "$fs_probe" sh "$1" "$2"; fi
}
STEP=start run invoke
assert_contains "$T_ERR" 'Deployment interrupted. Site status unknown.' 'a failed maintenance lookup cannot confirm the site is closed'
. "$T_ROOT/bin/lib/fs-probe.sh"
# Exercise the release functions with the real copier. No build, backup or migration runs.
cat > "$release/bin/deploy-host.sh" <<'SH'
#!/bin/bash
# Deployment freshness guard v1.
# Maintenance through public checks v1.
set -eu
origin_check=${12:-remote}
base=$1 sha=$2 env=$6 stack=$8
. "$T_ROOT/bin/lib/fs-probe.sh"
. "$T_ROOT/bin/lib/deploy-target.sh"
. "$T_ROOT/bin/lib/deploy-log.sh"
maintenance_page() { return 0; }
maintenance_note_value() { echo example; }
backup_is_gone() { return 1; }
SH
sed -n '/^progress() {/,/^echo "Log on this host:/p; /^maintenance_help() {/,/^}/p; /^end_log() {/,/^}/p' "$T_ROOT/bin/deploy-host.sh" >> "$release/bin/deploy-host.sh"
cat >> "$release/bin/deploy-host.sh" <<'SH'
trap 'maintenance_help; end_log 130; exit 130' TERM
progress migration
echo 'last child diagnostic'
kill -"$STOP" "$$"
SH
touch "$cfg_base/.deploy-maintenance"
unset action DEPLOY_REPORT DEPLOY_RECOVERY DEPLOY_ADMIN_ACTION
STOP=TERM run bash "$release/bin/deploy-host.sh" "$cfg_base" "$sha" url 2 develop dev repository "$cfg_stack" 4>&-
assert_rc 130 'an older wrapper provides no descriptor'
assert_eq "Deployment interrupted. Site closed. The database may have changed. Run bin/deploy.sh dev $sha" "$(tail -n 1 "$T_OUT")" 'the release reports on its own'
for cfg_env in dev stage prod admin; do
  case "$cfg_env" in
    dev) instruction="Run bin/deploy.sh dev $sha" ;;
    stage) instruction='Run the release job of the Release workflow again on the same tag' ;;
    prod) instruction='Use Actions > Production > Run workflow with the same tag, a new run and not "Re-run"' ;;
    admin) cfg_env=prod; action=again; instruction="Run deploy-admin.sh prod $cfg_stack again" ;;
  esac
  for STOP in TERM KILL; do
    expected="Deployment interrupted. Site closed. The database may have changed. $instruction"
    wrapped() ( host_script "$sha" develop verified 'PRIVATE=canary' "${action:+$sha}" 2>&1 )
    run wrapped
    assert_rc 1 "$STOP $instruction"
    assert_eq '' "$(cat "$T_ERR")" 'no shell diagnostics'
    assert_eq "$expected" "$(tail -n 1 "$T_OUT")" "$STOP: caller recovery"
    assert_eq 1 "$(grep -c 'Deployment interrupted' "$T_OUT")" "$STOP: one report"
    log=$(sed -n 's/^Log on this host: //p' "$T_OUT")
    assert_eq "$expected" "$(tail -n 1 "$log")" "$STOP: host recovery"
    if [ "$STOP" = TERM ]; then
      assert_contains "$log" 'A failed health check after a listed migration leaves .deploy-confirmations and blocks the next deployment.' 'a retry can be blocked'
      assert_contains "$log" 'follow "Interrupted confirmation cleanup" in docs/cd.md before retrying' 'the operator can find the recovery steps'
      assert_contains "$log" "Way 1, first choice: repeat. $instruction. It continues here." 'maintenance gives the same instruction and continuation together'
      assert_eq 1 "$(grep -Fc '.deploy-confirmations' "$log")" 'one confirmation note'
      assert_contains "$log" 'Keep deployments locked and writers stopped. Remove the note only after cleanup succeeds. Way 2 needs no manual cleanup.' 'only a repeat needs cleanup'
      assert_eq 1 "$(sed '/^Way 1,/q' "$log" | grep -Fc '.deploy-confirmations')" 'the warning precedes both choices'
    fi
  done
done
name=20000101T000000Z-${sha:0:12}.log
echo keep > "$T_DIR/other"
ln -s "$T_DIR/other" "$cfg_base/logs/$name"
printf 'start\nlog %s 99999999\n' "$name" > "$state/progress"
run interrupted_log "$sha" unsafe
assert_rc 1 'a linked log is refused'
assert_eq keep "$(cat "$T_DIR/other")" 'the wrapper never appends through a link'
cfg_env=dev
unset action
rm "$cfg_base/.deploy-maintenance"
sed -n '/^progress() {/,/^}/p' "$T_ROOT/bin/deploy-host.sh" > "$T_DIR/progress.sh"
run bash -ec '. "$1"; DEPLOY_REPORT=1; progress start 4>/dev/null; progress migrated 4>&-; echo "$phase"' test "$T_DIR/progress.sh"
assert_rc 0 'a lost progress descriptor does not fail a completed migration'
assert_eq migrated "$(cat "$T_OUT")" 'the host still knows the phase'
run bash -ec '. "$1"; DEPLOY_REPORT=1; progress start 4>&-' test "$T_DIR/progress.sh"
assert_rc 1 'a failed initial handshake still stops the deployment'
assert_eq "Cannot write to the file 'progress' in the deployment state directory, so nothing was changed." "$(cat "$T_ERR")" 'the first write failure names the file and confirms the site is unchanged'
# A failed build normally has no exported images. Check Docker separately from a missing tag.
sed -n '/^clean_failed_build() {/,/^}/p' "$T_ROOT/bin/deploy-host.sh" > "$T_DIR/cleanup.sh"
cleanup() (
  . "$T_DIR/cleanup.sh"
  cache_ids() { :; }
  before='' check_images=1 repository=example IMAGE_TAG=test existing=''
  docker() {
    case "$*" in
      'image inspect '*) return 1 ;;
      'image ls') return "$list_rc" ;;
      *) echo "unexpected $*" >&2; return 1 ;;
    esac
  }
  clean_failed_build
)
list_rc=0 run cleanup
assert_eq '' "$(cat "$T_ERR")" 'no message for absent partial images'
list_rc=1 run cleanup
assert_eq 'Cannot list partial images. Check docker image ls' "$(cat "$T_ERR")" 'one warning when Docker does not answer'
finish
