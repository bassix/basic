#!/bin/bash
# bin/deploy-root.sh, killed at every step (#2095): the host restarts or somebody kills the wrapper while it creates the mirror, fetches,
# reads the history, unpacks a release or runs the host script. What is left there must never block the next deployment. Then the same for
# every kind of damage in the mirror. The real script and the real git run against a bare repository; nothing is contacted.
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/fixtures/deploy-root-host.sh"

# The former stand-in stays; this one comes before it. It counts the calls and kills the wrapper before, during or after the chosen one,
# as SIGKILL does: no clean-up of the script runs, and of git only what "during" leaves behind.
mv "$T_DIR/stubs/git" "$T_DIR/stubs/git-as-before"
sed -e "s|@@ROOT@@|$T_ROOT|g" -e "s|@@STATE@@|$stubstate|g" -e "s|@@STUBS@@|$T_DIR/stubs|g" > "$T_DIR/stubs/git" <<'SH'
#!/bin/bash
. "@@ROOT@@/bin/tests/fixtures/process.sh"
number=$(($(cat @@STATE@@/git_calls) + 1)); echo "$number" > @@STATE@@/git_calls
read -r chosen moment < @@STATE@@/kill_at
kill_wrapper() {
  local pid=$PPID parent
  echo "$*" > @@STATE@@/killed
  while [ "$pid" -gt 1 ]; do
    parent=$(process_parent "$pid")
    # Only the wrapper and its subshells, never what stands above them.
    case "$(process_command "$pid")" in */deploy-root.sh|*/deploy-root.sh\ --restarted) kill -9 "$pid"; echo wrapper >> @@STATE@@/wrapper-killed ;; *) break ;; esac
    pid=${parent:-1}
  done
  kill -9 $$
}
[ "$number" = "$chosen" ] || exec @@STUBS@@/git-as-before "$@"
case "$moment" in
  after) @@STUBS@@/git-as-before "$@" ;;
  during)
    directory=''; [ "${1-}" != -C ] || directory=$2
    case " $* " in
      *' init '*) mkdir -p "${!#}/refs" ;;
      *' fetch '*) : > "$directory/refs/heads/develop.lock"; : > "$directory/packed-refs.lock"; echo part > "$directory/objects/pack/tmp_pack_1" ;;
      *' archive '*) echo part; ;;
    esac ;;
esac
kill_wrapper "$@"
SH
chmod +x "$T_DIR/stubs/git"
echo 0 > "$stubstate/git_calls"; echo '0 never' > "$stubstate/kill_at"
second=$sha

# state_of <empty|running>: the host before the deployment that is killed; "running" has a mirror and an older release.
third=$(commit_on develop 'third release')
work_git push -q -f "$server" "$second:refs/heads/develop"
cp -Rp "$T_DIR/services" "$T_DIR/services.empty"; cp -Rp "$state" "$T_DIR/state.empty"
call "deploy dev $second"
assert_rc 0 'control: the first release is deployed'
cp -Rp "$T_DIR/services" "$T_DIR/services.running"; cp -Rp "$state" "$T_DIR/state.running"
work_git push -q -f "$server" "$third:refs/heads/develop"
state_of() {
  rm -rf "$T_DIR/services" "$state" "$stubstate/killed" "$stubstate/wrapper-killed"
  cp -Rp "$T_DIR/services.$1" "$T_DIR/services"; cp -Rp "$T_DIR/state.$1" "$state"
  echo 0 > "$stubstate/git_calls"
}
mkdir "$T_DIR/expected"; "$STUB_REAL_GIT" -C "$server" archive "$third" | tar -xf - -C "$T_DIR/expected"
# next_succeeds: prints what is wrong when the same request does not deploy the whole release now.
next_succeeds() {
  echo '0 never' > "$stubstate/kill_at"
  call "deploy dev $third"
  [ "$T_RC" = 0 ] || { echo "exit code $T_RC: $(head -c 200 "$T_ERR")"; return; }
  [ "$(readlink "$base/current")" = "$base/releases/$third" ] || { echo 'current is another release'; return; }
  diff -r -x .deploy-version "$T_DIR/expected" "$base/releases/$third" > /dev/null || echo 'the release is not complete'
  [ -z "$(find "$state/acme-dev" -maxdepth 1 -name 'mirror.git.*')" ] || echo 'a second mirror is left behind'
}

for start in empty running; do
  for moment in before during after; do
    number=1
    while :; do
      state_of "$start"
      echo "$number $moment" > "$stubstate/kill_at"
      call "deploy dev $third"
      [ -e "$stubstate/killed" ] || break
      step=$(sed -E 's/^-C [^ ]+ //; s/-c [^ ]+ //g; s/credential[^;]*; f //' "$stubstate/killed" | cut -c1-40)
      [ -e "$stubstate/wrapper-killed" ] && wrong=$(next_succeeds) || wrong='the script itself was not killed'
      [ -z "$wrong" ] && pass "$start host, killed $moment git call $number ($step)" || fail "$start host, killed $moment git call $number ($step)" "$wrong"
      number=$((number + 1))
      [ "$number" -lt 30 ] || { fail 'the calls never end'; break; }
    done
    [ "$number" -gt 3 ] || fail "$start host, killed $moment: no steps were found"
    assert_rc 0 "$start host: nothing is killed any more after $((number - 1)) steps"
  done
done

# ---- damage that a killed git or a power failure leaves in the mirror ----
mirror="$state/acme-dev/mirror.git"
damage() { # $1 description, then the command
  local description=$1 wrong; shift
  state_of running
  "$@"
  wrong=$(next_succeeds)
  [ -z "$wrong" ] && pass "$description" || fail "$description" "$wrong"
}
in_mirror() { (cd "$mirror" && sh -c "$1"); }
for name in refs/heads/develop.lock packed-refs.lock HEAD.lock config.lock shallow.lock; do damage "a leftover $name" touch "$mirror/$name"; done
damage 'an empty mirror' in_mirror 'rm -rf ./*'
damage 'a mirror without HEAD' rm "$mirror/HEAD"
damage 'a file in the place of the mirror' sh -c 'rm -rf "$1"; echo x > "$1"' sh "$mirror"
damage 'a branch that names nothing' in_mirror ': > refs/heads/develop'
damage 'no objects at all' in_mirror 'rm -rf objects/*'
# A power failure can leave an object empty, and a fetch does not look at what it has already. The request that finds it removes the mirror and says so,
# and the next one works.
emptied() { # $1 what git calls the object
  local id; id=$("$STUB_REAL_GIT" -C "$server" rev-parse "$1")
  "$STUB_REAL_GIT" -C "$mirror" fetch -q "$server" "+refs/heads/develop:refs/heads/develop"
  [ -f "$mirror/objects/${id:0:2}/${id:2}" ] || "$STUB_REAL_GIT" -C "$mirror" unpack-objects -q < <(printf '%s\n' "$id" | "$STUB_REAL_GIT" -C "$server" pack-objects --stdout 2>/dev/null)
  chmod u+w "$mirror/objects/${id:0:2}/${id:2}"; : > "$mirror/objects/${id:0:2}/${id:2}"
}
for object in "$third:history.txt" "$third:bin" "$third^{tree}" "$third"; do
  state_of running; emptied "$object"; call "deploy dev $third"
  case "$T_RC" in 0) ;; 1) assert_contains "$T_ERR" 'damaged' "an empty ${object#"$third"} object: the message names it" ;; *) fail "an empty ${object#"$third"} object: exit code $T_RC" "$(cat "$T_ERR")" ;; esac
  wrong=$(next_succeeds); [ -z "$wrong" ] && pass "an empty ${object#"$third"} object: the next request deploys" || fail "an empty ${object#"$third"} object: the next request" "$wrong"
done
damage 'an interrupted exchange: the new mirror is complete and the old one stepped aside' sh -c 'cp -Rp "$1" "$1.new"; mv "$1" "$1.old"' sh "$mirror"
damage 'an interrupted fetch into the new mirror' sh -c 'mkdir "$1.new"; touch "$1/refs/heads/develop.lock"' sh "$mirror"

# ---- a server that does not answer is another matter: the good mirror stays ----
state_of running
with_stub fetch_rc 128 call "deploy dev $third"
assert_rc 1 'a server that does not answer stops the deployment'
assert_contains "$T_ERR" 'cannot fetch from the Git server' 'with the fixed message'
assert_eq "$second" "$("$STUB_REAL_GIT" -C "$mirror" rev-parse refs/heads/develop)" 'and the mirror is the former one'
assert_eq '' "$(find "$state/acme-dev" -maxdepth 1 -name 'mirror.git.*')" 'with nothing beside it'
finish
