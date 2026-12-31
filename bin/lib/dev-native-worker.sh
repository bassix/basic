#!/bin/bash
# Recycle Messenger inside the existing native service group; its supervisor owns shutdown.
set -u
if [ "$#" -eq 0 ]; then
  echo 'Usage: dev-native-worker.sh <worker command> [arguments...]' >&2
  exit 2
fi
trap 'exit 0' INT TERM
while :; do
  status=0
  "$@" || status=$?
  printf 'Messenger worker exited (%s); restarting in 5 seconds.\n' "$status"
  sleep 5
done
