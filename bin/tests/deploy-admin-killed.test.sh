#!/bin/bash
# bin/deploy-admin.sh, killed at every command that changes something (#2095). First again and back: what runs decides afterwards what the key may do. Then
# adopt, also in the middle of the long commands, on one file system and between two.
# Media and mail exist once, and the site is down: the same command, typed again, must always finish the move with every file. The real script
# runs with the real cp, mv and rm; the second file system is a stand-in for the hard link that the script tries.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-steps.sh"
: "${T_DIR:?}" "${stubstate:?}" "${old:=}" "${new:=}" "${third:?}" "${expected:?}"
for action in again back; do
  typed='develop\n'; [ "$action" = again ] || typed='1\ndevelop\n'
  for moment in before after; do
    number=1
    while :; do
      fresh; echo "$number $moment" > "$stubstate/kill_at"
      admin "$typed" dev acme-dev "$action"
      [ -e "$stubstate/killed" ] || break
      step="$(sed "s|$T_DIR|…|g" "$stubstate/killed" | cut -c1-70)"
      wrong=$(key_is_right)
      [ -z "$wrong" ] && pass "$action, killed $moment step $number: $step" || fail "$action, killed $moment step $number: $step" "$wrong"
      number=$((number + 1))
      [ "$number" -lt 40 ] || { fail 'the steps never end'; break; }
    done
    assert_rc 0 "$action: nothing is killed any more after $((number - 1)) steps"
    [ "$number" -gt 5 ] || fail "$action, $moment: only $number steps were found"
  done
  echo '0 never' > "$stubstate/kill_at"
  for moment in 'dies before' 'dies after' 'fails after'; do
    fresh; echo "$moment" > "$stubstate/host_moment"
    admin "$typed" dev acme-dev "$action"
    [ "$T_RC" != 0 ] && grep -q '^host-script' "$calls" && pass "control: $action, the deployment $moment the switch" || fail "control: $action, the deployment $moment the switch" "exit code $T_RC"
    [ "$action" = again ] || [ "$moment" = 'dies before' ] || assert_eq "$sha" "$(runs)" "control: back, the deployment $moment the switch: the older release runs"
    wrong=$(key_is_right)
    [ -z "$wrong" ] && pass "$action, the deployment $moment the switch: the key does the right thing" || fail "$action, the deployment $moment the switch" "$wrong"
  done
done
fresh

# v3.10 accepts the same arguments. After a kill it is current, but must never run its own script.
legacy="$base/releases/$sha/bin/deploy-host.sh"
sed '/^# Maintenance through public checks v1\.$/d' "$legacy" > "$T_DIR/legacy"
cat "$T_DIR/legacy" > "$legacy"
echo 'dies after' > "$stubstate/host_moment"
admin '1\ndevelop\n' dev acme-dev back
[ "$T_RC" != 0 ] && pass 'back was interrupted' || fail 'back ran to completion'
assert_eq "$sha" "$(runs)" 'killed after switching current to the older release'
: > "$stubstate/host_moment"
: > "$calls.script"
with_stub deploy_rc 1 admin 'develop\n' dev acme-dev again
assert_rc 1 'failed recovery cannot report success'
assert_eq "$base/releases/$third/bin/deploy-host.sh" "$(cat "$calls.script")" 'again uses the retained script even after recreating the target'
cat "$T_DIR/legacy" > "$legacy"
: > "$calls.script"
admin '1\ndevelop\n' dev acme-dev back
assert_rc 0 'the administrator can still return to the newer release'
assert_eq "$base/releases/$third/bin/deploy-host.sh" "$(cat "$calls.script")" 'back also skips the older script'
fresh

# ---- adopt ----
prepare_adopt
for file_systems in 1 2; do
  echo "$file_systems" > "$stubstate/file_systems"
  start 0 never
  wrong=$(finished); [ -z "$wrong" ] && pass "$file_systems file system(s): the stack moves" || fail "$file_systems file system(s): the stack moves" "$wrong"
  for moment in before during; do
    number=1
    while :; do
      start "$number" "$moment"
      [ -e "$stubstate/killed" ] || break
      if [ "$(cat "$stubstate/killed")" != short ]; then
        step="$(sed "s|$T_DIR|…|g" "$stubstate/killed" | cut -c1-70)"
        echo '0 never' > "$stubstate/kill_at"
        move 'acmeshop-dev\n'
        wrong=$(finished)
        [ -z "$wrong" ] && pass "$file_systems file system(s), killed $moment step $number: $step" || fail "$file_systems file system(s), killed $moment step $number: $step" "$wrong"
      fi
      number=$((number + 1))
      [ "$number" -lt 60 ] || { fail 'the steps never end'; break; }
    done
    [ "$number" -gt 10 ] || fail "$file_systems file system(s), $moment: only $number steps were found"
  done
done

# ---- the second file system has to hold the copy ----
echo 2 > "$stubstate/file_systems"; echo '0 never' > "$stubstate/kill_at"
printf '#!/bin/bash\nprintf "Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/x 1 1 1000 50%%%% /\\n"\n' > "$T_DIR/stubs/df"; chmod +x "$T_DIR/stubs/df"
layout; move 'acmeshop-dev\n'
assert_rc 2 'a place without room for the copy is refused'
assert_contains "$T_ERR" 'is on another file system, and that has' 'with the reason'
assert_not_contains "$stubstate/docker-calls" compose 'before the site is stopped'
assert_file "$old/docker-data/media/private/a1/original" 'and nothing was moved'
rm "$T_DIR/stubs/df"
layout; echo '0 never' > "$stubstate/kill_at"; move 'acmeshop-dev\n'; move 'acmeshop-dev\n'
assert_rc 0 'the command typed once more after the end'
assert_contains "$T_OUT" 'nothing is left to do' 'says so'
call "deploy dev $sha"
assert_rc 0 'the deployment through the wrapper succeeds at the new place'
finish
