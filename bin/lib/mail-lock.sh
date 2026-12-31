# shellcheck shell=bash
# A separate lease lets a backup hold both media and private mail storage consistently.
mail_lock() {
  mkfifo "$work/mail-lock-in" "$work/mail-lock-out" || die 'cannot create mail lock pipes'
  exec 6<>"$work/mail-lock-in" 7<>"$work/mail-lock-out"
  "$@" 6>&- 7>&- < "$work/mail-lock-in" > "$work/mail-lock-out" & mail_lock_pid=$!
  local ready='' attempts=0
  until read -r -t 1 -u 7 ready; do
    attempts=$((attempts + 1))
    [ "$attempts" -lt 30 ] && kill -0 "$mail_lock_pid" 2>/dev/null || die 'mail-write lock unavailable'
  done
  [ "$ready" = locked ] || die 'mail-write lock unavailable'
}
mail_unlock() {
  [ -z "${mail_lock_pid:-}" ] || { printf 'release\n' >&6; wait "$mail_lock_pid" || (die 'the lock of the mail storage was not held to the end'); }
}
mail_lock_check() {
  kill -0 "$mail_lock_pid" 2>/dev/null || die 'mail-write lock lease expired: a backup must finish within two hours'
}
