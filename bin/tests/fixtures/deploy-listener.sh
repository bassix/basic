# shellcheck shell=bash
# The stand of the suites in which the connection to the listener ends while bin/deploy-host.sh works (#2095): deploy-listener for deployments that
# succeed, deploy-listener-fail for those that fail (#2793). Stubs only (fixtures/deploy-stack.sh). Sourced after lib.sh.
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
: "${DEPLOY_CALLS:?}" "${base:?}"
export LOST="$T_DIR/lost"
mkdir -p "$LOST" "$base/tmp" "$repo/backend/migrations/mariadb/core"

# docker and curl are the steps. Before the chosen one the listener dies, and the script gets the signal that follows a closed connection.
for name in docker curl; do
  mv "$T_DIR/stubs/$name" "$T_DIR/stubs/$name-as-before"
  cat > "$T_DIR/stubs/$name" <<SH
#!/bin/bash
number=\$((\$(cat "$LOST/calls") + 1)); echo "\$number" > "$LOST/calls"
if [ "\$number" = "\$(cat "$LOST/at")" ]; then
  until [ -s "$LOST/reader" ] && [ -s "$LOST/script" ]; do command -p sleep 0.1; done
  kill -9 "\$(cat "$LOST/reader")"; kill -HUP "\$(cat "$LOST/script")"
  echo "$name \$(printf '%s' "\$*" | sed -E 's/(-p|--env-file|-f) [^ ]+ ?//g' | cut -c1-50)" > "$LOST/step"
fi
case "\$*" in *' build php nginx node') [ ! -e "$LOST/noise" ] || awk 'BEGIN { for (i = 0; i < 6000; i++) print "a line of the build output that fills the pipe " i }' ;; esac
exec "$T_DIR/stubs/$name-as-before" "\$@"
SH
  chmod +x "$T_DIR/stubs/$name"
done

release() { # $1 listed migrations; commits, unpacks on the host and prints the commit
  local id name
  printf '%s\n' "$1" > "$repo/backend/migrations/needs-maintenance.txt"
  rm -f "$repo"/backend/migrations/mariadb/core/*.php
  for name in $1; do echo '<?php' > "$repo/backend/migrations/mariadb/core/$name.php"; done
  git -C "$repo" add -A bin docker backend
  git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -q --allow-empty -m "release $1"
  id=$(git -C "$repo" rev-parse HEAD)
  mkdir -p "$base/releases/$id"
  git -C "$repo" archive "$id" | tar -xf - -C "$base/releases/$id"
  printf '%s\n' "$id"
}
# deploy <commit> <step at which the connection ends, 0 for never>: the host script as its callers start it, with a real pipe to a listener.
deploy() {
  export STUB_NEW_TAG="sha-${1:0:12}"
  : > "$DEPLOY_CALLS"; : > "$DEPLOY_CALLS.visitors"
  rm -f "$LOST"/{reader,script,step,connection}; echo 0 > "$LOST/calls"; echo "$2" > "$LOST/at"
  mkfifo "$LOST/connection"
  cat "$LOST/connection" > "$T_OUT" 9>&- & local reader=$!; disown "$reader"
  exec 4> "$LOST/connection"   # returns when the listener has opened the other end
  [ ! -e "$LOST/stalled" ] || kill -STOP "$reader"
  bash "$base/releases/$1/bin/deploy-host.sh" "$base" "$1" https://deploy.invalid:10210 5 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic verified \
    > "$LOST/connection" 2>&1 4>&- & local script=$!
  exec 4>&-
  echo "$reader" > "$LOST/reader"; echo "$script" > "$LOST/script"
  T_RC=0; wait "$script" || T_RC=$?
  [ -e "$LOST/stalled" ] || until ! kill -0 "$reader" 2>/dev/null; do command -p sleep 0.1; done
}
# What counts at the end: the result, the release, the page, the workers, what a visitor gets, and the whole log.
site() {
  printf 'result %s, current %s, page %s, note %s, workers %s, runs %s, last visitor %s\n' "$T_RC" "$(basename "$(readlink "$base/current")")" \
    "$([ -e "$DEPLOY_CALLS.mark" ] && echo on || echo off)" "$([ -e "$base/.deploy-maintenance" ] && echo stands || echo none)" \
    "$(sort "$DEPLOY_CALLS.workers" | paste -sd, -)" "$(cat "$DEPLOY_CALLS.live")" "$(tail -n 1 "$DEPLOY_CALLS.visitors")"
  sed -e 's/^Log on this host: .*/Log/' "$(ls -t "$base"/logs/*.log | head -n 1)"
}
keep() { rm -rf "$T_DIR/kept"; mkdir "$T_DIR/kept"; cp -Rp "$base" "$T_DIR/kept/base"; cp -p "$DEPLOY_CALLS".* "$T_DIR/kept/"; }
back() { rm -rf "$base" "$DEPLOY_CALLS".*; cp -Rp "$T_DIR/kept/base" "$base"; cp -p "$T_DIR/kept/calls".* "$T_DIR/"; }

export STUB_BREAKING=1
one=$(release '')
deploy "$one" 0
assert_rc 0 'the first deployment succeeds'
assert_contains "$T_OUT" "Deployed $one" 'the listener gets the output to its last line'
log=$(ls "$base"/logs/*.log)
assert_eq 1 "$(printf '%s\n' "$log" | wc -l | tr -d ' ')" 'there is one log on the host'
case "$(ls -l "$log")" in -rw-------*) pass 'and only its owner reads it' ;; *) fail 'the mode of the log' "$(ls -l "$log")" ;; esac
case "$(ls -ld "$base/logs")" in drwx------*) pass 'nor does anybody else see the folder' ;; *) fail 'the mode of the folder' "$(ls -ld "$base/logs")" ;; esac
ordinary=$(release '')
listed=$(release Version20270115120000)
keep

every_step() { # $1 kind of deployment, $2 commit, $3 expected result; the settings of the stubs are exported by the caller
  local step=1 expected got
  back; deploy "$2" 0
  expected=$(site)
  assert_rc "$3" "$1: with a listener the result is $3"
  if [ "$(sed -e 's/^Log on this host: .*/Log/' "$T_OUT")" = "$(printf '%s\n' "$expected" | tail -n +2)" ]; then pass "$1: the listener gets exactly the log"; else fail "$1: the listener gets another text than the log"; fi
  while :; do
    back; deploy "$2" "$step"
    [ -e "$LOST/step" ] || break
    got=$(site)
    if [ "$got" = "$expected" ]; then pass "$1, connection lost at step $step: $(cat "$LOST/step")"
    else fail "$1, connection lost at step $step: $(cat "$LOST/step")" "$(diff <(printf '%s\n' "$expected") <(printf '%s\n' "$got") | head -n 6)"; fi
    step=$((step + 1))
    [ "$step" -lt 80 ] || { fail "$1: the steps never end"; break; }
  done
  [ "$step" -gt 12 ] || fail "$1: only $step steps were found"
}
