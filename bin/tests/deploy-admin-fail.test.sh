#!/bin/bash
# bin/deploy-admin.sh and bin/deploy-persona.sh, the two programs that people start as root (#2095): every call of a tool fails once. Then either the work
# is done, or the person reads why not and in what state the site is. This suite: status, again and the persona keys. "deploy-admin.sh ... back" and what is
# refused are in deploy-admin-fail-back, "adopt" in deploy-admin-fail-adopt.
# The releases come from bin/deploy-root.sh and bin/deploy-host.sh; the stand also copies mcr/tools/ensure-role-accounts.mjs and mcr/server.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-admin-fail.sh"

# ---- status: what cannot be read is called unknown and never left out ----
kept=closed
status() { admin '' dev acme-dev status; }
told() {
  local fact
  if [ "$T_RC" != 0 ]; then [ -s "$T_ERR" ] || echo 'no message'; return; fi
  while IFS='|' read -r fact other; do
    grep -Eq -- "$fact" "$T_OUT" || cat "$T_OUT" "$T_ERR" | grep -Eq -- "$other" || echo "neither '$fact' nor '$other'"
  done <<ROWS
$third|unknown
an administrator went back from $newer|a release that cannot be read
^CLOSED .*Version20270115120000|cannot be read|cannot read in
$archive|cannot be read|cannot read in
^Backups  1, |^Backups  unknown
acme-dev_media-worker exited|^Workers  unknown
made .* $second|never ran here|cannot
ROWS
  ! grep -q "$first" "$T_OUT" || echo 'a release that deploy-root.sh did not create is offered'
}
fail_table 'status of a closed site' again status told "$ancestry|^git -C [^ ]*/mirror.git show"

# ---- again ----
kept=running wanted=$third
repeat() { admin 'develop\n' dev acme-dev again; }
fail_table 'again' again repeat finished "$ancestry"
kept=closed
restored() { admin "$archive\\n" dev acme-dev again; }
fail_table 'again after a backup was put back' again restored finished "$ancestry"

# ---- the persona keys ----
export FAIL_REFUSED=1
persona() { : > "$calls"; run env -i PATH=/usr/bin:/bin SUDO_USER="$operator" bash "$inst/deploy-persona.sh" < <(printf 'persona config dev acme-dev\n'); }
operator=bert
unread() { [ "$T_RC" != 0 ] && [ -s "$T_ERR" ] && ! grep -q '"config":' "$T_OUT" || echo 'the configuration is given out'; }
if command -v node >/dev/null 2>&1; then
  kept=running
  FAIL_LEAST=10 fail_table 'persona, an operator without a list' again persona unread
  unset FAIL_REFUSED
  operator=anna
  answered() { if [ "$T_RC" = 0 ]; then grep -q '"config":' "$T_OUT" || echo 'success without an answer'; else [ -s "$T_ERR" ] || echo 'no message'; fi; }
  fail_table 'persona config' again persona answered
fi
unset FAIL_REFUSED
finish
