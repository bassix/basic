#!/usr/bin/env bash
# basic · (issue #25) runs a registry command (composer audit, yarn npm audit) with
# network retries: an attempt repeats only on a proven transport or resolver error
# (NET_ERROR_RE) or when the deadline of the attempt fired; a finding or any other failure is final at once with its
# exit code. Defaults: 4 attempts, 120 s
# deadline, 5 s grace, 10 s apart. Overrides: PIPELINE_NET_RETRIES, PIPELINE_NET_STEP_TIMEOUT, PIPELINE_NET_KILL_GRACE,
# PIPELINE_NET_RETRY_DELAY.
# The deadline uses a watchdog: the command runs in its own process group,
# TERM to the whole group at the deadline, KILL after the grace; a marker file tells a fired deadline apart from a
# command that exits 124/137 itself; output goes to a file (no pipe can hold the attempt open) and is printed after it.
# Usage: .gitea/scripts/net-retry.sh <command> [<arg>…]
set -u
NET_ERROR_RE='YN0001: RequestError: (getaddrinfo E[A-Z_]+|connect E[A-Z_]+|read ECONNRESET|socket hang up|Timeout awaiting .[a-z]+. for [0-9]+ms)|\[RequestError\]: (getaddrinfo|connect|read) E(AI_AGAIN|NOTFOUND|CONNRESET|CONNREFUSED|TIMEDOUT|HOSTUNREACH|NETUNREACH)\b|curl error (6|7|28|52|56) while downloading|Could not resolve host: |Failed to connect to [^ ]+ port|Connection timed out after [0-9]+ milliseconds'
attempts="${PIPELINE_NET_RETRIES:-4}"; delay="${PIPELINE_NET_RETRY_DELAY:-10}"
deadline="${PIPELINE_NET_STEP_TIMEOUT:-120}"; grace="${PIPELINE_NET_KILL_GRACE:-5}"
for v in "$attempts" "$delay" "$deadline" "$grace"; do
  case "$v" in ''|*[!0-9]*) echo "net-retry: PIPELINE_NET_* must be non-negative integers" >&2; exit 2 ;; esac
done
[ $# -gt 0 ] || { echo "usage: net-retry.sh <command> [<arg>…]" >&2; exit 2; }
log="$(mktemp)" || exit 2
marker="$log.timeout"
cur=""; watchdog=""; helper=""
trap 'rm -f "$log" "$marker"' EXIT
# on_signal <code> – TERM/INT/HUP to the wrapper (a cancelled job, also to its whole process group): the command group
# gets TERM, KILL after the grace, the watchdog and a helper (sleep, cat) end; no retry (Codex review F2 3). Further
# signals are ignored until the cleanup is done, so it always reaches the KILL (Codex review F2 4)
on_signal() {
  trap '' TERM INT HUP
  [ -z "$watchdog" ] || kill -TERM "$watchdog" 2>/dev/null
  [ -z "$helper" ] || kill -TERM "$helper" 2>/dev/null
  if [ -n "$cur" ]; then
    kill -TERM -- "-$cur" 2>/dev/null
    sleep "$grace"
    kill -KILL -- "-$cur" 2>/dev/null
  fi
  echo "net-retry: stopped by a signal - no retry" >&2
  exit "$1"
}
trap 'on_signal 143' TERM
trap 'on_signal 130' INT
trap 'on_signal 129' HUP

# attempt <command…> – one attempt under the deadline; sets rc and timed_out, output in $log
attempt() {
  local pid
  rm -f "$marker"; timed_out=0
  set -m
  ( exec "$@" < /dev/null ) > "$log" 2>&1 &
  pid=$!; cur="$pid"
  set +m
  ( trap 'kill "$s" 2>/dev/null; exit 0' TERM INT HUP
    sleep "$deadline" & s=$!; wait "$s"
    : > "$marker"; kill -TERM -- "-$pid" 2>/dev/null
    sleep "$grace" & s=$!; wait "$s"
    kill -KILL -- "-$pid" 2>/dev/null ) &
  watchdog=$!
  wait "$pid" 2>/dev/null; rc=$?
  kill -TERM "$watchdog" 2>/dev/null; wait "$watchdog" 2>/dev/null; watchdog=""
  if [ -e "$marker" ]; then
    timed_out=1
    kill -KILL -- "-$pid" 2>/dev/null   # whatever of the group is still there
    [ "$rc" -ne 0 ] || rc=124
  fi
  cur=""
  # in the background: a blocked reader of the output never delays a signal handler. A failed print never replaces
  # the exit code of a failed attempt (a finding keeps its code, also under load); only
  # a passed attempt whose output was not shown becomes a failure (1), and that is no deadline, so no retry
  cat "$log" & helper=$!
  if ! wait "$helper"; then
    echo "net-retry: output of the attempt not readable (exit code of the attempt: $rc)" >&2
    if [ "$rc" -eq 0 ]; then rc=1; timed_out=0; fi
  fi
  helper=""
}

n=1
while :; do
  attempt "$@"
  [ "$rc" -ne 0 ] || exit 0
  reason=""
  if [ "$timed_out" = 1 ]; then reason="deadline of ${deadline}s reached"
  elif grep -Eq "$NET_ERROR_RE" "$log"; then reason="transport/resolver error"; fi
  [ -n "$reason" ] || exit "$rc"
  if [ "$n" -ge "$attempts" ]; then
    echo "net-retry: $reason in all $n attempts - registry not reached from this host, not a passed check (Issue #135)" >&2
    exit "$rc"
  fi
  echo "net-retry: $reason (attempt $n/$attempts) - retry in ${delay}s" >&2
  if [ "$delay" -gt 0 ]; then sleep "$delay" & helper=$!; wait "$helper"; helper=""; fi
  n=$((n + 1))
done
