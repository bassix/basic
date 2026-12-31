# shellcheck shell=bash
# A lost listener never decides about the site (#2095). The output of a deployment goes straight into a file on the host, and a second process copies the
# file to the connection. The connection can end, or stop reading, at any moment: no command of the deployment fails or waits because of it.
# Sourced by bin/deploy-host.sh after bin/lib/fs-probe.sh. The caller calls deploy_log_end before it exits.

deploy_log=''; deploy_log_copier=''

# An echo that cannot write, here because the disk is full, is no reason to stop between two steps either.
echo() { builtin echo "$@" 2>/dev/null || return 0; }

# deploy_log_start <directory of the logs> <what is deployed> <how many logs stay>. The directory is a real one, private to the owner of the stack; the
# new log is created and never written through a name that exists.
deploy_log_start() {
  local wake old name number
  wake=$1/.wake.$$
  own_place "${1%/*}" "${1##*/}" d private || return 1
  name=$1/$(date -u +%Y%m%dT%H%M%SZ)-$2
  (umask 077; mkdir -p "$1") 2>/dev/null || return 1
  for number in '' -2 -3 -4 -5 -6 -7 -8 -9; do # a second attempt in the same second
    deploy_log=$name$number.log
    ! (umask 077; set -C; : > "$deploy_log") 2>/dev/null || break
    deploy_log=''
  done
  [ -n "$deploy_log" ] || return 1
  { (umask 077; rm -f "$wake" && mkfifo "$wake") && exec 8<> "$wake"; } 2>/dev/null || return 1
  rm -f "$wake"
  # The new log is among them, so grep finds something.
  old=$(ls -t "$1" | grep -E '^[0-9]{8}T[0-9]{6}Z-[0-9a-z-]+\.log$' | tail -n "+$(($3 + 1))") || { old=''; echo "Notice: the logs in $1 cannot be listed, so older ones stay" >&2; }
  for old in $old; do rm -f "${1:?}/${old:?}"; done
  exec 7>&1
  deploy_log_copy "$deploy_log" "$$" &
  deploy_log_copier=$!
  exec >> "$deploy_log" 2>&1 7>&-
  trap '' HUP PIPE
  trap 'deploy_log_end' EXIT
}

# Runs beside the deployment until that says "end" or is gone. A stopped connection can hold it for long, so it keeps none of the locks (5 and 9).
deploy_log_copy() { # $1 file, $2 process of the deployment
  local word=''
  trap '' HUP INT TERM
  trap - PIPE EXIT
  exec < "$1" >&7 2>/dev/null 5>&- 7>&- 9>&-
  while cat; do
    [ "$word" != end ] || return 0
    word=''
    read -r -t 1 -u 8 word || kill -0 "$2" || word=end
  done
}

deploy_log_end() { # the listener gets the last lines, but at most ten seconds for them
  local tries=100
  [ -n "$deploy_log_copier" ] || return 0
  printf 'end\n' >&8
  while [ "$tries" -gt 0 ] && kill -0 "$deploy_log_copier" 2>/dev/null; do tries=$((tries - 1)); command -p sleep 0.1; done
  kill -9 "$deploy_log_copier" 2>/dev/null || true
  deploy_log_copier=''
}
