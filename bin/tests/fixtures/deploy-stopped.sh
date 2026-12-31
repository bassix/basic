# shellcheck shell=bash
# The table of bin/deploy-host.sh stopped and killed at every step (#2095), for the suites deploy-killed*, deploy-stopped*, deploy-stopped-ill* and
# deploy-power-host*. An operator may stop a deployment (docs/cd.md, pkill -TERM), also while it goes back to the former release or closes the site, and
# a server can lose its power at any moment. Whatever arrives and whenever, one of these is true afterwards: the former release serves, the new one
# serves and has passed its check, or the site is closed with a note that says how it goes on. After a kill the same request works again, and if it
# fails it goes back to a release that was well. Stubs only (fixtures/deploy-stack.sh). Sourced after lib.sh.
#   TERM        once, at every step of a deployment that works
#   ill, TERM   once, at every step of a deployment whose release does not pass its check: also while the script goes back or closes the site
#   KILL        at every step, then the same deployment again: once with a release that is ill, once with one that is well
#   power       a power failure after every step (fixtures/power.sh), then as after KILL
# A suite names its mode and its deployments (#2793: one table is too long for one file, so each of them runs in exactly one file of a mode):
#   DEPLOY_STOP_MODE    TERM, ill, KILL or power
#   DEPLOY_STOP_KINDS   of: ordinary listed back
WITHOUT_FAILURES=1 . "$T_ROOT/bin/tests/fixtures/deploy-fail.sh"
. "$T_ROOT/bin/tests/fixtures/power.sh"
: "${DEPLOY_CALLS:?}" "${base:?}" "${place:=$base}"
power_disk stack "$place"; power_more "$DEPLOY_CALLS.*" "$T_DIR/checked"

# A step is every call of a tool that changes something or that asks a container or the site.
steps="$T_DIR/steps"; mkdir "$steps"
for name in docker curl chmod mv ln rm mkdir sync touch; do
  sed -e "s|@@NAME@@|$name|g" -e "s|@@REAL@@|$(command -v "$name")|g" -e "s|@@T@@|$T_DIR|g" -e "s|@@ROOT@@|$T_ROOT|g" > "$steps/$name" <<'SH'
#!/bin/bash
. "@@ROOT@@/bin/tests/fixtures/process.sh"
script=$PPID # the script itself, or a subshell of it
case "$(process_command "$script")" in */bin/deploy-host.sh\ *) ;; *) exec @@REAL@@ "$@" ;; esac
read -r chosen signal < @@T@@/chosen
# The last question of the check is the one for version and commit; "checked" says that it has been answered.
work() {
  @@REAL@@ "$@"; result=$?
  case "@@NAME@@ $*" in
    curl*'--write-out '*) ;; # an outside 503 alone says nothing about the release
    'docker run '*'--entrypoint curl '*/api/health|curl*/api/health) [ "$result" != 0 ] || : > @@T@@/checked ;;
  esac
}
if [ -e "@@T@@/power/looks" ]; then work "$@"; . "@@T@@/power/lib"; power_moment "@@NAME@@ $*"; exit "$result"; fi
# Keep the loopback probe as a kill point while the page still stands. Other reads leave the previous state.
[ "$signal" != KILL ] || case "@@NAME@@ $* " in
  curl*|'docker inspect '*|'docker ps '*|'docker image inspect '*|'docker image ls '*|docker*' config '*|docker*' ps '*|docker*' logs '*|docker*' cp caddy:'*|docker*'grep -qF'*|docker*'[ '*) work "$@"; exit "$result" ;;
esac
number=$(($(cat @@T@@/number) + 1)); echo "$number" > @@T@@/number
[ "$number" = "$chosen" ] || { work "$@"; exit "$result"; }
echo "@@NAME@@ $*" > @@T@@/reached
work "$@"
if [ "$signal" = KILL ]; then kill_callers "$script" 'bin/deploy-host'
else # to the script and all its subshells, as pkill -f does
  while [ "$script" -gt 1 ]; do
    parent=$(process_parent "$script")
    case "$(process_command "$script")" in */bin/deploy-host.sh\ *) kill "-$signal" "$script" ;; *) break ;; esac
    script=${parent:-1}
  done
fi
exit "$result"
SH
  chmod +x "$steps/$name"
done
PATH="$steps:$PATH"
# What a killed script leaves behind ends by itself: the copier of the log and the watcher that starts the workers again. The next case waits for them.
printf '%s\n' "$T_DIR/basic-dev/releases/" > "$T_DIR/pattern" # in a file, or grep would find itself
left_behind() { if [ -r /proc/self/cmdline ]; then grep -lsaF -f "$T_DIR/pattern" /proc/[0-9]*/cmdline; else pgrep -f "$T_DIR/basic-dev/releases/"; fi; }
all_ended() { local tries=100; while [ "$tries" -gt 0 ] && [ -n "$(left_behind)" ]; do tries=$((tries - 1)); command -p sleep 0.05; done; }

run_deployment() { deploy "$target" "$word"; all_ended; }
at_step() { rm -f "$T_DIR/reached" "$T_DIR/checked"; echo 0 > "$T_DIR/number"; echo "$1 $2" > "$T_DIR/chosen"; run_deployment; }
undisturbed_again() { rm -f "$T_DIR/checked"; echo 0 > "$T_DIR/number"; echo '0 none' > "$T_DIR/chosen"; run_deployment; }

# states: prints what is wrong with the site after a stop or a kill. $1: stopped or killed
state_is_right() {
  local now current page note runs
  [ ! -s "$DEPLOY_CALLS.exposed" ] || echo 'a visitor reached an unchecked release'
  current=$(basename "$(readlink "$place/current" 2>/dev/null)"); page=$([ -e "$DEPLOY_CALLS.mark" ] && echo on || echo off)
  note=$([ -s "$place/.deploy-maintenance" ] && echo stands || echo none); runs=$(cat "$DEPLOY_CALLS.live" 2>/dev/null)
  now="current ${current:0:7}, runs ${runs:0:11}, page $page, note $note, workers $(sort "$DEPLOY_CALLS.workers" | paste -sd, -)"
  [ ! -e "$place/.deploy-maintenance" ] || [ "$note" = stands ] || echo "the note is empty: $now"
  # "current" names a release that was well: the former one, the new one after its check, or the one a person has chosen.
  [ "$current" = "$former" ] || { [ "$current" = "$target" ] && { [ "$word" = back ] || [ -e "$T_DIR/checked" ]; }; } || echo "current names a release that has not passed its check: $now"
  if [ "$1" = stopped ]; then
    case "$note:$page" in
      none:off) [ "$runs" = "sha-${current:0:12}" ] && grep -q worker "$DEPLOY_CALLS.workers" || echo "the site does not run as current says: $now" ;;
      stands:on) [ "$current" = "$former" ] && [ ! -s "$DEPLOY_CALLS.workers" ] && [ -n "$closes" ] || echo "the site is not closed as it should be: $now" ;;
      *) echo "the note and the page do not fit: $now" ;;
    esac
    [ "$T_RC" = 0 ] || [ "$current" = "$former" ] || grep -q 'is live; only a step after' "$place"/logs/*.log || echo "an error, and the log does not say that the new release is live: $now"
  fi
}
again_works() { # after a kill: once the release is ill, once it is well
  local current; current=$(basename "$(readlink "$place/current")"); rm -rf "$T_DIR/after-kill"; mkdir "$T_DIR/after-kill"
  if [ "$word" = back ] && [ "$current" = "$target" ]; then word=verified; undisturbed_again; word=back
    [ ! -s "$DEPLOY_CALLS.exposed" ] || echo 'the repeat exposed an unchecked release'
    [ "$T_RC" = 0 ] || echo "deploy-admin.sh again fails: $(tail -n 1 "$T_ERR" "$T_OUT" | tr '\n' ' ' | cut -c1-200)"; return
  fi
  if [ "$mode" != power ]; then # there state_is_right has looked at the release that a failure would go back to
    cp -Rp "$place" "$T_DIR/after-kill/base"; cp -p "$DEPLOY_CALLS".* "$T_DIR/after-kill/"
    STUB_HEALTH_FAIL=1 undisturbed_again
    if [ "$current" != "$target" ]; then ill=1; state_is_right stopped; ill=0; fi
    rm -rf "$place" "$DEPLOY_CALLS".*; cp -Rp "$T_DIR/after-kill/base" "$place"; cp -p "$T_DIR/after-kill/calls".* "$T_DIR/"
  fi
  undisturbed_again
  [ ! -s "$DEPLOY_CALLS.exposed" ] || echo 'the repeat exposed an unchecked release'
  [ "$T_RC" = 0 ] || { echo "the same deployment fails: $(grep -v '^$' "$T_OUT" | tail -n 1 | cut -c1-200)"; return; }
  [ "$(basename "$(readlink "$place/current")")" = "$target" ] && [ ! -e "$place/.deploy-maintenance" ] && [ ! -e "$DEPLOY_CALLS.mark" ] || echo 'the same deployment says success and is not complete'
}

after_power() { state_is_right killed; again_works; }

steps_of() { # $1 name, $2 commit, $3 verified or back, $4 "closes" if a listed migration may close the site, $5 mode
  local number=1 wrong='' gaps='' count=0 signal=TERM step
  target=$2 word=$3 closes=$4 ill=0; [ "$5" != ill ] || ill=1; [ "$5" != KILL ] || signal=KILL
  if [ "$5" = power ]; then power_story "$1" back undisturbed_again after_power; return; fi
  while :; do
    back
    STUB_HEALTH_FAIL=$ill at_step "$number" "$signal"
    [ -e "$T_DIR/reached" ] || break
    step=$(sed "s|$T_DIR|…|g; s/compose .*docker-compose[^ ]* /compose … /" "$T_DIR/reached" | cut -c1-90)
    if [ "$signal" = KILL ]; then wrong=$(state_is_right killed; again_works); else wrong=$(state_is_right stopped); fi
    [ -z "$wrong" ] || gaps="$gaps"$'\n'"       [step $number, after $step: $(printf '%s' "$wrong" | tr '\n' ';')]"
    count=$((count + 1)); number=$((number + 1))
    [ "$number" -lt 150 ] || { gaps="$gaps"$'\n'"       [the steps never end]"; break; }
  done
  [ -z "$gaps" ] && [ "$count" -gt 15 ] && pass "$1, $5: $count steps" || fail "$1, $5: $count steps" "$gaps"
}

place=$base; mkdir -p "$place/releases"
former=$(release ''); target=$former word=verified; undisturbed_again; assert_rc 0 'control: the first release runs'
older=$former; former=$(release ''); target=$former; undisturbed_again; assert_rc 0 'control: the next one as well'
plain_release=$(release ''); listed=$(release Version20270115120000)
keep
export STUB_BREAKING=0
mode=${DEPLOY_STOP_MODE:?}
for kind in ${DEPLOY_STOP_KINDS:?}; do
  case "$kind" in
    ordinary) steps_of 'an ordinary deployment' "$plain_release" verified '' "$mode" ;;
    listed) steps_of 'a deployment with a listed migration' "$listed" verified closes "$mode" ;;
    back) steps_of 'the way back' "$older" back '' "$mode" ;;
    *) fail "no such kind of deployment: $kind" ;;
  esac
done
# A disk that does not take what was written: nothing starts that rests on it, and the former release serves on.
refused() { # $1 the path that fails, $2 commit, $3 verified or back, $4 what must not have happened, $5 description
  back; power_start; printf '%s\n' "$1" > "$power/refuses"; target=$2 word=$3
  undisturbed_again
  [ "$T_RC" != 0 ] && ! grep -qE "$4" "$DEPLOY_CALLS" && [ "$(cat "$DEPLOY_CALLS.live")" = "sha-${former:0:12}" ] && [ "$(basename "$(readlink "$place/current")")" = "$former" ] && [ ! -e "$DEPLOY_CALLS.mark" ] &&
    pass "$5" || fail "$5" "exit code $T_RC: $(tail -n 3 "$T_ERR")"
}
written_down() { (cd "$1" && for name in .deploy-*; do printf '%s: ' "$name"; cat "$name"; done; readlink current; ls releases); }
stays() { # $1 commit, $2 verified or back, $3 description: what a success has written down is on the disk, and what it has removed does not come back
  back; power_start; : > "$power/copies"; target=$1 word=$2; undisturbed_again; rm -f "$power/copies"
  assert_rc 0 "$3: it works"
  assert_eq "$(written_down "$place")" "$(written_down "$power/disk-stack/1")" "$3: a power failure after its end takes nothing back"
}
if [ "$mode" = power ]; then
  for kind in $DEPLOY_STOP_KINDS; do
    case "$kind" in
      ordinary)
        stays "$plain_release" verified 'an ordinary deployment'
        refused "$place" "$plain_release" verified 'bin/backup.sh|migrations:migrate| up -d' 'and no deployment' ;;
      listed)
        stays "$listed" verified 'a deployment with a listed migration'
        refused "$place/.deploy-maintenance.next" "$listed" verified 'migrations:migrate' 'the note of a closed site does not reach the disk: no migration starts' ;;
      back)
        stays "$older" back 'the way back'
        refused "$place" "$older" back 'bin/backup.sh|--force-recreate| up -d' 'a disk that takes nothing: no way back starts' ;;
    esac
  done
fi
finish
