#!/bin/bash
# The server loses its power after any step of deploy-admin.sh adopt (#2095), on one file system and between two. Media and mail exist once: the same command,
# typed again, must always finish with every file, whatever each file system has forgotten (fixtures/power.sh).
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
. "$T_ROOT/bin/tests/fixtures/power.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-steps.sh"
: "${T_DIR:?}" "${stubstate:?}" "${expected:?}"
prepare_adopt
power_more "$stubstate/volumes"
adopts() { move 'acmeshop-dev\n'; }
adopts_again() { adopts; finished; }
echo '0 never' > "$stubstate/kill_at"; echo 0 > "$stubstate/steps"
echo 1 > "$stubstate/file_systems"; power_disk both "$T_DIR/home"; power_disk both "$T_DIR/srv"
power_story 'one file system' layout adopts adopts_again
echo 2 > "$stubstate/file_systems"; : > "$power/disks"; power_disk former "$T_DIR/home"; power_disk place "$T_DIR/srv"
power_story 'two file systems' layout adopts adopts_again

# ---- the state that must never be: the removal of the former directory has begun, and the copy has lost its new name ----
half_removed() { # the copy is complete below .part, media are gone from the former directory
  layout; rm -f "$stubstate/killed"; echo '0 never' > "$stubstate/kill_at"
  mkdir -m 700 "$new.part"; cp -Rp "$old" "$new.part/stack"; (umask 077; printf '%s\n' "$old" > "$new.part/stack/.adopted-from"; printf '%s\n' "$new" > "$old/.moved-to")
  rm -r "$old/docker-data/media"
}
half_removed; move 'acmeshop-dev\n'
wrong=$(finished); [ -z "$wrong" ] && pass 'the copy without its name is the complete one: the move ends with every file' || fail 'the only complete copy is not used' "$wrong"
half_removed; rm "$new.part/stack/.adopted-from"; before=$(find "$T_DIR/home" "$T_DIR/srv" | LC_ALL=C sort)
move 'acmeshop-dev\n'
assert_rc 1 'without any copy that is known to be complete the script stops'
assert_contains "$T_ERR" 'Do not remove any of them' 'and says so'
assert_eq "$before" "$(find "$T_DIR/home" "$T_DIR/srv" | LC_ALL=C sort)" 'and has removed nothing'

# ---- a disk that does not take what was written: no file of the former directory goes ----
echo 2 > "$stubstate/file_systems"
for place in "$new.part" "$new.part/stack" "$T_DIR/srv" "$old"; do
  layout; power_start; printf '%s\n' "$place" > "$power/refuses"
  move 'acmeshop-dev\n'
  assert_rc 1 "the disk does not take ${place#"$T_DIR/"}: the move stops"
  assert_eq "$expected" "$(files "$old/docker-data")" "${place#"$T_DIR/"}: the former directory still has every file"
  rm -f "$power/refuses"; move 'acmeshop-dev\n'; wrong=$(finished)
  [ -z "$wrong" ] && pass "${place#"$T_DIR/"}: with a good disk the same command finishes" || fail "${place#"$T_DIR/"}: the same command does not finish" "$wrong"
done
# Killed right after the copy got its name: the repeated call does not know whether the name is on the disk.
layout; mkdir -m 700 "$new.part"; cp -Rp "$old" "$new"; (umask 077; printf '%s\n' "$old" > "$new/.adopted-from")
power_start; printf '%s\n' "$T_DIR/srv" > "$power/refuses"
move 'acmeshop-dev\n'
assert_rc 1 'a repeated call that cannot write the new name to the disk stops'
assert_eq "$expected" "$(files "$old/docker-data")" 'and the former directory still has every file'
rm -f "$power/refuses"
finish
