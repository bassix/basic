# shellcheck shell=bash
# Caller owns $work and releases the lease from its EXIT trap. No data copy precedes this handshake.
media_lock() {
  mkfifo "$work/lock-in" "$work/lock-out" || die 'cannot create media lock pipes'
  exec 8<>"$work/lock-in" 9<>"$work/lock-out"
  "$@" 8>&- 9>&- < "$work/lock-in" > "$work/lock-out" & media_lock_pid=$!
  local ready=''
  local attempts=0
  until read -r -t 1 -u 9 ready; do
    attempts=$((attempts + 1))
    [ "$attempts" -lt 30 ] && kill -0 "$media_lock_pid" 2>/dev/null || die 'media-write lock unavailable'
  done
  [ "$ready" = locked ] || die 'media-write lock unavailable'
}
media_unlock() {
  [ -z "${media_lock_pid:-}" ] || { printf 'release\n' >&8; wait "$media_lock_pid" || (die 'the lock of the media storage was not held to the end'); }
}
media_lock_check() {
  kill -0 "$media_lock_pid" 2>/dev/null || die 'media-write lock lease expired: a backup must finish within two hours'
}
