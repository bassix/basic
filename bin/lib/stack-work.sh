# shellcheck shell=bash
# What everything shares that works on a deployed stack (#2095): one lock for a deployment and a backup by hand or by a timer, and the settings that
# reach bin/backup.sh in a container. The directory of a stack is the one of its .env. Sourced by bin/deploy-host.sh, bin/db-migrate.sh, bin/backup.sh and
# bin/demo-fresh.sh after bin/_project.sh.
. "$(dirname "${BASH_SOURCE[0]}")/fs-probe.sh"

stack_directory() { # $1 .env file: its real directory, also behind a link
  local file=$1 target
  case "$file" in */*) ;; *) file=./$file ;; esac
  while [ -L "$file" ]; do
    target=$(readlink "$file") && [ -n "$target" ] || { echo "cannot read the link $file" >&2; return 1; }
    case "$target" in /*) file=$target ;; *) file=${file%/*}/$target ;; esac
  done
  (cd -P "${file%/*}/" && pwd) || { echo "cannot find the directory of $1" >&2; return 1; }
}

# A deployment and a backup both stop the workers and start them again. Side by side, the end of the backup would start the workers of the former
# release while the new schema is already there. So one waits for the other. Descriptor 5 holds the lock until the script has ended (6 to 9 belong
# to the locks of media, mail and deployment). The watcher in
# worker-pause.sh keeps it too: nobody gets it before the workers of a killed script run again.
stack_work_lock() { # $1 directory of the stack, $2 minutes to wait, $3 who waits
  # $4 names the lending stack. $5 selects directory locking in a checkout.
  local file=$1/.work-lock mode=exclusive
  if [ -n "${5:-}" ]; then
    case "$(host_state -e "$1/releases")" in
      present) ;;
      absent) file=$1; mode=$5 ;;
      *) echo "cannot look up $1/releases" >&2; return 1 ;;
    esac
  fi
  if [ "$file" != "$1" ]; then
    own_place "$1" .work-lock f || return 1
    # Readable for all: with a set-up of the older kind root and the deployment account both take it. The directory above decides who gets here.
    [ -e "$file" ] || (umask 022; set -C; : > "$file") 2>/dev/null || [ -f "$file" ] || return 1
  fi
  if [ -n "${4:-}" ]; then
    # A migration or reset lends its open file description to the backup. Verify the
    # file and take flock even then. An environment value alone grants nothing.
    [ "$4" = "$1" ] || return 1
    if on_a_mac; then
      # Darwin reports a different device for /dev/fd. Compare fstat instead.
      python3 -c 'import os, sys; sys.exit(not os.path.samefile(5, sys.argv[1]))' "$file" || return 1
    else
      [ /dev/fd/5 -ef "$file" ] || return 1
    fi
  else
    exec 5< "$file" || return 1
  fi
  if [ "$file" = "$1" ]; then
    # A read-only checkout needs no lock file. Never downgrade a lent lock.
    if on_a_mac || ! command -v flock >/dev/null; then
      python3 -c 'import fcntl, sys
mode = fcntl.LOCK_SH if sys.argv[1] == "shared" else fcntl.LOCK_EX
fcntl.flock(5, mode | fcntl.LOCK_NB)' "$mode" 2>/dev/null
    elif [ "$mode" = shared ]; then flock -s -n 5
    else flock -n 5; fi
    return
  fi
  if ! flock -n 5; then
    echo "$3 waits up to $2 minutes: a deployment or a backup of this stack is running"
    flock -w $(($2 * 60)) 5 || return 1
  fi
  # A Docker client can disappear while its container is still writing.
  # Check under the lock, including after a wait that started before dispatch.
  case "$(host_state -e "$1/.fixture-running")" in
    absent) return 0 ;;
    present) stack_recovery "$1" "$3" ;;
    *) echo "cannot look up $1/.fixture-running" >&2 ;;
  esac
  return 1
}

stack_recovery() { # $1 stack directory, $2 caller
  echo "$2 stopped. Only after verifying that all Docker and database work has ended and checking the data, run this from $1: flock -n .work-lock rmdir .fixture-running (docs/operations.md)." >&2
}

fixture_backup_lock() { # $1 stack directory
  fixture_stack=''
  # A backup can outlive its caller. A maintenance note takes priority.
  : "${BACKUP_PROTECT=fixture-import}"
  export BACKUP_PROTECT
  if there "$1/releases"; then
    stack_work_lock "$1" 60 'The fixture import' || {
      echo 'Cannot lock the stack for the fixture import. Check flock and retry after the deployment or backup ends.' >&2
      exit 1
    }
    fixture_stack=$1
  fi
}

# Dispatch only under the stack lock. An empty argument means a local checkout.
stack_docker_guard() {
  [ -z "$1" ] || mkdir -m 700 "$1/.fixture-running" || exit 1
}

# Only a successful return confirms completion. Never clear this in an EXIT trap.
stack_docker_finished() {
  [ -z "$1" ] || rmdir "$1/.fixture-running" || exit 1
}

# A migration has closed the site, and only the backup from before it leads back. Then a backup removes nothing (bin/backup.sh). Sets
# BACKUP_PROTECT to the name of that backup, or to "unknown" when the note does not say it or cannot be read. Without a note the word of the caller stays.
closed_site() { # $1 directory of the stack
  local value note=$1/.deploy-maintenance
  workers_closed=0
  [ "$(host_state -e "$note")" != absent ] || return 0
  # The worker pause also honours a note that cannot be read.
  # shellcheck disable=SC2034
  workers_closed=1
  value=$(closed_note "$note" backup) || { value=unknown; echo "Notice: $note does not say which backup is from before the migration, so this backup removes no older one" >&2; }
  BACKUP_PROTECT=${value##*/}
}
backup_settings() { # $1 directory of the stack: fills backup_options for docker run and docker exec
  local key value
  backup_options=()
  for key in BACKUP_KEEP BACKUP_KEEP_DAYS; do value=${!key:-$(env_get "$key")} || return 1; [ -z "$value" ] || backup_options+=(-e "$key=$value"); done
  closed_site "$1"
  [ -z "${BACKUP_PROTECT+set}" ] || backup_options+=(-e "BACKUP_PROTECT=$BACKUP_PROTECT")
}

# Both migration paths report the lists from the backup, which can differ from the live files by now.
migration_repair_message() { # $1 space separated list of damaged paths, starting with mail/
  local first=${1%% *}
  echo "The migration did not start: a list of erasures is damaged ($1), so this backup could not be put back after a failed migration. Repair each damaged list before retrying (php bin/mail-lock.php var/mail --repair-list ${first#mail/} var/data/${first#mail/}.damaged, see docs/operations.md, \"A damaged list of erasures\")." >&2
}

# The named PHP container sees the same data volume as a fixture import, even
# from another checkout. Hold its directory open until the caller closes fd 3.
# Only the migration receives a proof for its prerequisite backup.
volume_lock() { # $1 app, $2 migration or backup
  local tmp ready='' attempts=0
  tmp=$(mktemp -d) || return 1
  mkfifo "$tmp/in" "$tmp/out" || { rm -rf "$tmp"; return 1; }
  exec 3<>"$tmp/in" 4<>"$tmp/out"
  docker exec -i "${1}_php" php -r '
    $dir=$argv[1];
    $lock=fopen($dir,"r");
    if (!$lock || !flock($lock,LOCK_EX|LOCK_NB)) exit(1);
    $proof="";
    if ($argv[2]==="migration") {
        $path=$dir."/.migration-owner";
        $proof=bin2hex(random_bytes(32));
        // A killed holder can leave a partial digest. Only replace that format.
        if (is_link($path) || (file_exists($path) && (!is_file($path) || filesize($path)>64
            || !preg_match("/^[a-f0-9]{0,64}$/D",file_get_contents($path)) || !unlink($path)))) exit(1);
        $file=fopen($path,"x");
        if (!$file) exit(1);
        register_shutdown_function(static fn()=>unlink($path));
        if (!flock($file,LOCK_EX|LOCK_NB) || fwrite($file,hash("sha256",$proof))!==64 || !fflush($file)) exit(1);
    }
    echo "locked",$proof,"\n";
    if (fgets(STDIN)!=="release\n") exit(1);
  ' /var/www/html/backend/var/data "$2" < "$tmp/in" > "$tmp/out" 3>&- 4>&- & volume_pid=$!
  until read -r -t 1 -u 4 ready; do
    attempts=$((attempts+1))
    [ "$attempts" -lt 30 ] && kill -0 "$volume_pid" 2>/dev/null || break
  done
  if ! rm -rf "$tmp"; then
    # The caller installs its exit trap only after this function succeeds.
    exec 4>&- 3>&-
    echo "Cannot remove the stack lock pipes in $tmp. Check the directory before retrying." >&2
    return 1
  fi
  exec 4>&-
  volume_proof=${ready#locked}
  case "$2:$ready" in
    backup:locked) return 0 ;;
    migration:locked*) [ "${#volume_proof}" = 64 ] && return 0 ;;
  esac
  exec 3>&-
  return 1
}

volume_unlock() {
  [ -n "${volume_pid:-}" ] || return 0
  printf 'release\n' >&3
  exec 3>&-
  wait "$volume_pid"
}
