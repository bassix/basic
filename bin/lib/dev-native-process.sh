#!/bin/bash
# The supervisor reads its private FIFO; no orphan reader can signal a reused PID.
set -u
control=$1; dir=$2; shift 2
supervisor=$$
child=''
exec 3<> "$control"
cleanup() {
  trap '' INT TERM
  kill -TERM -- "-$supervisor" 2>/dev/null || true
  # A separate process group can KILL the entire service group on macOS without
  # killing itself first. It owns FIFO removal, after the last group member exits.
  set -m
  (
    deadline=$(( $(date +%s) + 5 ))
    while kill -0 -- "-$supervisor" 2>/dev/null; do
      if [ "$(date +%s)" -ge "$deadline" ]; then
        kill -KILL -- "-$supervisor" 2>/dev/null || true
      fi
      # Keep answering ownership checks during shutdown, including if the main
      # supervisor has exited while a TERM-resistant descendant is still alive.
      if IFS= read -r -t 1 request <&3 && [ "$request" = ping ]; then
        (umask 077; printf '%s\n' "$supervisor" > "$control.alive")
      fi
    done
    rm -f "$control" "$control.alive"
  ) &
  set +m
  [ -z "$child" ] || wait "$child" 2>/dev/null || true
}
trap 'cleanup; exit 0' INT TERM
(cd "$dir" && exec "$@") 3>&- &
child=$!
while kill -0 "$child" 2>/dev/null; do
  if IFS= read -r -t 1 request <&3; then
    case "$request" in
      stop) cleanup; exit 0 ;;
      ping) (umask 077; printf '%s\n' "$supervisor" > "$control.alive") ;;
    esac
  fi
done
wait "$child"
status=$?
cleanup
exit "$status"
