# shellcheck shell=bash
# The commands of an administrator and a request of the key, killed at every command that changes something (#2095): the steps, the stories and what has to
# be true afterwards. For deploy-admin-killed, deploy-power and deploy-power-adopt. Sourced after lib.sh, fixtures/deploy-root-host.sh and, for a power
# failure, fixtures/power.sh. The real scripts run with the real cp, mv and rm; the second file system is a stand-in for the hard link that adopt tries.
: "${T_DIR:?}" "${stubstate:?}"
: "${base:?}" "${state:?}"
third=$(commit_on develop 'third release'); work_git push -q -f "$server" "$sha:refs/heads/develop"; call "deploy dev $sha"
work_git push -q -f "$server" "$third:refs/heads/develop"; call "deploy dev $third"
assert_rc 0 'control: two releases have run'
sed 's#^PATH=.*#&:/usr/sbin:/sbin#' "$etc/$account/dev.conf" > "$T_DIR/c"; cat "$T_DIR/c" > "$etc/$account/dev.conf"

# Every command that changes something is a step; the real ones come from the path that the configuration gives the script. Only calls of the script itself count, not those of the other stand-ins.
for name in chmod chown cp docker env find ln mkdir mktemp mv rm rmdir sync tar; do
  real=$(PATH=/usr/bin:/bin:/usr/sbin:/sbin command -v "$name") || real=''
  # An own stand-in of the test stays behind the step (docker, and sync of fixtures/power.sh).
  [ ! -e "$T_DIR/stubs/$name" ] || { mv "$T_DIR/stubs/$name" "$T_DIR/stubs/$name-as-before"; real="$T_DIR/stubs/$name-as-before"; }
  [ "$name" != chown ] || real=$(PATH=/usr/bin:/bin command -v true)
  sed -e "s|@@ROOT@@|$T_ROOT|g" -e "s|@@STATE@@|$stubstate|g" -e "s|@@NAME@@|$name|g" -e "s|@@REAL@@|$real|g" -e "s|@@T@@|$T_DIR|g" > "$T_DIR/stubs/$name" <<'SH'
#!/bin/bash
. "@@ROOT@@/bin/tests/fixtures/process.sh"
case "$(process_command "$PPID")" in */deploy-admin.sh*|*/deploy-root.sh*) ;; *) exec @@REAL@@ "$@" ;; esac
[ "@@NAME@@" != ln ] || case "$*" in *.probe) [ "$(cat @@STATE@@/file_systems)" = 1 ] || { echo 'Invalid cross-device link' >&2; exit 1; } ;; esac
if [ -e "@@T@@/power/looks" ]; then @@REAL@@ "$@"; result=$?; . "@@T@@/power/lib"; power_moment "@@NAME@@ $*"; exit "$result"; fi
number=$(($(cat @@STATE@@/steps) + 1)); echo "$number" > @@STATE@@/steps
read -r chosen moment < @@STATE@@/kill_at
[ "$number" = "$chosen" ] || exec @@REAL@@ "$@"
if [ "$moment" = during ]; then
  case "@@NAME@@ $*" in
    'cp -a '*) mkdir "$3"; cp "$2/.env" "$3/"; cp -R "$2/docker-data" "$3/"; rm -r "$3/docker-data/mail" ;;
    'rm -rf '*) [ ! -d "$2/docker-data" ] || rm -r "$2/docker-data" "$2/.env" ;;
    *) echo short > @@STATE@@/killed; exec @@REAL@@ "$@" ;;   # done in one moment
  esac
fi
[ "$moment" != after ] || @@REAL@@ "$@"
echo "@@NAME@@ $*" > @@STATE@@/killed
kill_callers "$PPID" 'deploy-(admin|root)'
SH
  chmod +x "$T_DIR/stubs/$name"
done

# ---- again and back, and a request of the key ----
tree_of() { (cd "$1" && find . -type f ! -name '.deploy-*' -exec cksum {} + | LC_ALL=C sort); }
expected=$(tree_of "$base/releases/$third")
cp -Rp "$T_DIR/services" "$T_DIR/services.kept"; cp -Rp "$state" "$T_DIR/state.kept"
echo 0 > "$stubstate/steps"; echo '0 never' > "$stubstate/kill_at"
fresh() { rm -rf "$T_DIR/services" "$state" "$stubstate/killed"; cp -Rp "$T_DIR/services.kept" "$T_DIR/services"; cp -Rp "$T_DIR/state.kept" "$state"; echo 0 > "$stubstate/steps"; }
runs() { basename "$(readlink "$base/current")"; }
key_is_right() { # after the kill: prints what is wrong when the pipeline asks for the newer release
  local now; now=$(runs)
  echo '0 never' > "$stubstate/kill_at"; : > "$stubstate/host_moment"
  admin '' dev acme-dev status; [ "$T_RC" = 0 ] || echo "the status fails: $(tail -n 1 "$T_ERR")"
  call "deploy dev $third"
  if [ "$now" = "$sha" ]; then
    [ "$T_RC" = 2 ] && [ ! -s "$calls" ] && [ "$(runs)" = "$sha" ] || echo 'THE KEY BRINGS BACK the release that was left'
    return
  fi
  [ "$T_RC" = 0 ] && [ "$(runs)" = "$third" ] || echo "the key cannot deploy the release that was not left: $(tail -n 1 "$T_ERR")"
  [ "$(tree_of "$base/releases/$third")" = "$expected" ] || echo 'the release is not complete'
}
# ---- adopt ----
files() { (cd "$1" && find . -type f -exec shasum {} + | LC_ALL=C sort); }
prepare_adopt() {
  older_stack "$sha"
  sed 's#^PATH=.*#&:/usr/sbin:/sbin#' "$etc/$account/dev.conf" > "$T_DIR/c"; cat "$T_DIR/c" > "$etc/$account/dev.conf"
  work_git push -q -f "$server" "$sha:refs/heads/develop"
  layout; expected=$(files "$old/docker-data")
}
start() { layout; rm -f "$stubstate/killed"; echo 0 > "$stubstate/steps"; echo "$1 $2" > "$stubstate/kill_at"; move 'acmeshop-dev\n'; }
finished() { # prints what is wrong after the command was typed again
  [ "$T_RC" = 0 ] || { echo "exit code $T_RC: $(tail -n 1 "$T_ERR")"; return; }
  [ "$(files "$new/docker-data" 2>/dev/null)" = "$expected" ] || echo 'media or mail are not complete'
  [ ! -e "$old" ] || echo 'the former directory is still there'
  [ "$(readlink "$new/current")" = "$new/releases/$sha" ] || echo 'current does not name the new place'
  [ "$(cut -d' ' -f1 "$stubstate/volumes")" = acmeshop-dev_mariadb_data ] || echo 'the names of the volumes are not right'
  [ -z "$(find "$T_DIR/srv" -mindepth 1 -maxdepth 1 ! -name acmeshop-dev)" ] && [ ! -e "$new/.adopted-from" ] || echo 'something of the move is left'
  [ "$(ls -l "$new/.env" 2>/dev/null | cut -c1-10)" = -rw------- ] || echo 'the .env is open'
}
