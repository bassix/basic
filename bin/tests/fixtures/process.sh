# shellcheck shell=bash
# The parent and the command line of a process, also in the pipeline image, which has no ps. Sourced by stand-ins that kill the script that called them.
process_command() { if [ -r "/proc/$1/cmdline" ]; then tr '\0' ' ' < "/proc/$1/cmdline" | sed 's/ $//'; else ps -o command= -p "$1"; fi; }
process_parent() { if [ -r "/proc/$1/status" ]; then awk '/^PPid:/ { print $2 }' "/proc/$1/status"; else ps -o ppid= -p "$1" | tr -d ' '; fi; }
# kill_callers <process> <name>: SIGKILL for this process and its callers as long as they run bin/<name>.sh, never for what stands above them.
kill_callers() {
  local pid=$1 parent
  while [ "$pid" -gt 1 ]; do
    parent=$(process_parent "$pid")
    [[ "$(process_command "$pid")" =~ /($2)\.sh ]] || return 0
    kill -9 "$pid"; pid=${parent:-1}
  done
}
