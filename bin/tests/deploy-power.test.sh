#!/bin/bash
# The server loses its power after any step of deploy-admin.sh again and back, and of a request of the key (#2095). The state of root and the stack may lie
# on two file systems, and each forgets on its own what has not been written to the disk (fixtures/power.sh). Afterwards the release that a person left
# must not come back, a half written release must not count as one that was made here, and the same request has to work.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
. "$T_ROOT/bin/tests/fixtures/power.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-steps.sh"
: "${T_DIR:?}" "${stubstate:?}" "${third:?}" "${expected:?}" "${base:?}" "${state:?}"
power_disk state "$state"; power_disk stack "$T_DIR/services"
# The third story: the next release, asked for by the key. The older one runs, and nobody has left anything.
running_older() {
  fresh; ln -sfn "$base/releases/$sha" "$base/current"; rm -rf "${base:?}/releases/$third" "${state:?}/acme-dev/releases/$third"; echo "$sha develop" > "$state/acme-dev/deployed"
}
key_repeats() { # the same request, twice if the first one has found a damaged mirror
  echo '0 never' > "$stubstate/kill_at"
  call "deploy dev $third"; ! grep -q 'is damaged' "$T_ERR" || call "deploy dev $third"
  [ "$T_RC" = 0 ] && [ "$(runs)" = "$third" ] || echo "the same request does not deploy: $(tail -n 1 "$T_ERR")"
  [ "$(tree_of "$base/releases/$third")" = "$expected" ] || echo 'THE RELEASE IS NOT COMPLETE'
}
again() { admin 'develop\n' dev acme-dev again; }
back() { admin '1\ndevelop\n' dev acme-dev back; }
request() { call "deploy dev $third"; }
power_story 'back' fresh back key_is_right
power_story 'again' fresh again key_is_right
power_story 'the next release' running_older request key_repeats

# ---- a disk that does not take what was written: nothing starts ----
fresh; power_start; printf '%s\n' "$state/*left*" > "$power/refuses"
back
assert_rc 1 'back stops when the note about the left release cannot be written to the disk'
assert_contains "$T_ERR" 'cannot write down which release is left; nothing was started' 'with the reason'
assert_eq "|$third" "$(cat "$calls")|$(runs)" 'no deployment has started, and the release still runs'
for place in "$state/*deployed*" "$T_DIR/services/*.new" "$T_DIR/services/*/releases"; do
  running_older; power_start; printf '%s\n' "$place" > "$power/refuses"
  request
  assert_rc 1 "a request stops when the disk does not take ${place##*/}"
  assert_eq "|$sha" "$(cat "$calls")|$(runs)" "${place##*/}: no deployment has started, and the release still runs"
done
rm -f "$power/refuses"
finish
