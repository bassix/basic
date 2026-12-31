# shellcheck shell=bash
# shellcheck disable=SC2086
# The queue workers of a stack stand still while a backup copies media and mail (#2095): their work waits in the queue. Without the pause a
# mail that needs the locked files waits as well, but every try costs the worker half a minute. Used by bin/deploy-host.sh and bin/backup.sh.
# Sourced after "set -e" and fs-probe.sh; the caller calls workers_resume from its EXIT trap.

paused_workers=''; worker_guard=''; workers_run_on=0 # 1: they could not be stopped

workers_awake() { # $1 Compose project: its workers that take messages, or will in a moment; fails when nobody knows
  local names name
  names=$(awake "$1") || return 1
  for name in $names; do case "$name" in *_worker|*_media-worker) printf '%s\n' "$name" ;; esac; done
}
# A daemon restart must undo a backup stop even when the watcher lost power too.
# Restore the Compose policy after starting, so a cut between the two calls is safe.
workers_start() {
  docker start $paused_workers >/dev/null || {
    # A partial start still needs reboot recovery for the workers that stayed down.
    echo "Warning: the workers did not start again; mails and pictures wait. Start them with: docker start $paused_workers" >&2
    return 1
  }
  docker update --restart=unless-stopped $paused_workers >/dev/null || {
    echo "backup: cannot remove the temporary restart policy. Run: docker update --restart=unless-stopped $paused_workers" >&2
    return 1
  }
}

# Docker can keep its container metadata on a different disk from the maintenance note.
workers_flush_policy() {
  local root
  root=$(docker info --format '{{.DockerRootDir}}') && [[ "$root" = /* ]] || return 1
  # Docker group membership does not grant read access to the directory that sync -f opens.
  if [ -r "$root" ]; then on_disk "$root"; else sync; fi
}

workers_pause() { # $1 Compose project, $2 maintenance note for a deployment
  [ -z "$paused_workers" ] || return 0
  paused_workers=$(workers_awake "$1") || { echo "so its workers cannot be paused" >&2; return 1; }
  paused_workers=${paused_workers//$'\n'/ }
  [ -n "$paused_workers" ] || return 0
  if [ "${workers_closed:-0}" = 1 ]; then
    # A previously closed site has no watcher and no right to resume.
    local stopped=$paused_workers failed=0
    paused_workers=''
    docker stop -t 60 $stopped >/dev/null || failed=1
    docker update --restart=unless-stopped $stopped >/dev/null || failed=1
    return "$failed"
  fi
  # If this script is killed, its EXIT trap never runs. A small watcher outlives it and starts the workers again.
  (
    trap '' HUP INT TERM
    while kill -0 "$$" 2>/dev/null; do sleep 2 5<&-; done
    # The deployment can die after publishing the note but before cancelling us.
    # We still hold the stack lock. Only a confirmed absence allows a restart.
    if [ -n "${2:-}" ]; then
      case "$(host_state -e "$2")" in
        absent) ;;
        present)
          # Finish the deployment's closure in the same order, even if it died before touching the marker.
          maintenance_page || true # A missing or unwritable page must not leave backup recovery armed.
          workers_persist_stop "$1"
          exit ;;
        *) exit 1 ;;
      esac
    fi
    workers_start
  ) </dev/null >/dev/null 2>&1 6>&- 7>&- 8>&- 9>&- & # 5 stays open, see bin/lib/stack-work.sh
  worker_guard=$!
  disown "$worker_guard" 2>/dev/null || true
  if ! docker update --restart=always $paused_workers >/dev/null || ! workers_flush_policy; then
    echo "Cannot arrange for the workers to start after a power failure" >&2
    return 1
  fi
  # A worker ends after the message it works on; a picture or a mail server can take a while.
  docker stop -t 60 $paused_workers >/dev/null || { workers_run_on=1; echo "Notice: the workers could not be paused: $paused_workers" >&2; }
}

workers_guard_ends() {
  [ -z "$worker_guard" ] || kill -9 "$worker_guard" 2>/dev/null || true
  worker_guard=''
}

workers_resume() { # fails when they did not start
  local failed=0
  workers_guard_ends
  [ -n "$paused_workers" ] || return 0
  workers_start || failed=1
  paused_workers=''
  return "$failed"
}

workers_stay_stopped() { workers_guard_ends; paused_workers=''; }

# Include exited workers too. An interrupted backup may have left one with "always".
workers_persist_stop() {
  local names name workers=''
  names=$(docker ps -a --filter "label=com.docker.compose.project=$1" --format '{{.Names}}') || return 1
  for name in $names; do case "$name" in *_worker|*_media-worker) workers="$workers $name" ;; esac; done
  [ -n "$workers" ] || return 0
  docker update --restart=unless-stopped $workers >/dev/null || return 1
  workers_flush_policy
}
