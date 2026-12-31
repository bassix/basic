#!/usr/bin/env bash
# An encrypted copy of the backup outside the host (#2626, docs/operations.md "A copy outside the host").
# On the host, with the environment file of the stack:
#   bin/backup-copy.sh [--env-file FILE] copy             copies the newest backup of the stack to BACKUP_TARGET
#   bin/backup-copy.sh [--env-file FILE] check [--erasures] [--read]   fails when the newest copy that this host has made is too old, gone or damaged; --read reads all of it
#   --erasures also sends the four verified lists. Keep the printed restore options outside the share.
# On another machine, with the private key:
#   bin/backup-copy.sh keygen KEYFILE                     makes the two keys; the private one stays in KEYFILE
#   bin/backup-copy.sh open COPY --key KEYFILE|- --sha256 SUM|unknown --output FILE
#   bin/backup-copy.sh restore COPY --key KEYFILE|- --sha256 SUM|unknown [--erasures NAME --erasures-sha256 SUM] -- <options of bin/restore.sh>
# SUM is the checksum in the line "backup-copy: wrote ..." of the log that came from the host. Another copy ends before anything is written. "unknown" is for
# whoever has no such line any more: then nothing shows whether somebody has exchanged the copy.
# keygen, open and restore need PHP 8 with sodium: the local one, or with --image NAME a container of any PHP image that has it (the official ones do). The
# container gets this checkout's script and classes read-only and no network.
# KEYFILE "-" reads the private key from standard input. It never appears in an argument, a message or the environment.
set +ax
set -eu -o pipefail
umask 077
unset key # the private key: a name that the caller has exported would stay exported, and every program below would get it
. "$(dirname "$0")/_base.sh"
. "$(dirname "$0")/_project.sh"
. "$(dirname "$0")/lib/stack-work.sh"
. "$(dirname "$0")/lib/backup-copy.sh"
die() { echo "backup-copy: $1" >&2; exit "${2:-1}"; }
usage='usage: bin/backup-copy.sh [--env-file FILE] copy | check [--erasures] [--read]
       bin/backup-copy.sh [--image NAME] keygen KEYFILE | open COPY --key KEYFILE|- --sha256 SUM|unknown --output FILE |
       restore COPY --key KEYFILE|- --sha256 SUM|unknown [--erasures NAME --erasures-sha256 SUM] -- <options of bin/restore.sh>'
image=''
while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) [ $# -ge 2 ] || die "$usage" 2; DOCKER_ENV_FILE=$2; export DOCKER_ENV_FILE; shift 2 ;;
    --image) [ $# -ge 2 ] || die "$usage" 2; image=$2; shift 2 ;;
    *) break ;;
  esac
done
command=${1:-}; [ $# -eq 0 ] || shift
leave() { # an opened archive is private data in the clear: when it cannot be removed, somebody has to know
  local rc=$?
  copy_clean
  [ -z "$work$unfinished" ] || rm -rf ${work:+"$work"} ${unfinished:+"$unfinished"} ||
    { echo "backup-copy: Warning: $work$unfinished cannot be removed. It may hold an opened backup; remove it by hand" >&2; rc=1; }
  [ -z "$work" ] || [ -n "${RESTORE_WORK_DIR:-}" ] || rmdir "$work_root" 2>/dev/null || true # as bin/restore.sh does
  exit "$rc"
}
trap leave EXIT
trap 'exit 130' INT TERM HUP
work=''; unfinished=''

tool_php() { # the encryption on a machine that is not the host of the stack
  if [ -n "$image" ]; then
    # What a container prints goes into its log, and here that is the private key or the opened archive.
    docker run --rm -i --network none --log-driver none -v "$PROJECT_DIR/backend/bin:/app/bin:ro" -v "$PROJECT_DIR/backend/src:/app/src:ro" -w /app --entrypoint php "$image" "$@"
  else php "$PROJECT_DIR/backend/$1" "${@:2}"; fi
}
tool_ready() {
  if [ -n "$image" ]; then
    case "$image" in -*|*[!A-Za-z0-9_./:@-]*) die 'the name of the image has invalid characters' 2 ;; esac
  else
    php -r 'exit(PHP_VERSION_ID >= 80000 && extension_loaded("sodium") ? 0 : 1);' >/dev/null 2>&1 ||
      die 'PHP 8 with sodium is missing here; name a PHP image with --image, for example php:8.5-fpm-alpine' 2
  fi
}

# finished <name>: what was written gets its name, and never the one of something that is there: ln fails then, also for two runs at the same time. It is on
# the disk before the script goes on: a public key whose private one is lost to a power failure would make copies that nobody can open.
finished() {
  on_disk "$unfinished" || die "$1 was not written"
  ln "$unfinished" "$1" 2>/dev/null || die "$1 was not written: meanwhile something with this name is there, or this disk knows no hard links (a USB stick with FAT; write to another place then and copy the file)"
  rm -f "$unfinished" || die "$1 is written, but its second name $unfinished cannot be removed. Remove it by hand"
  unfinished=''
  on_disk "$(dirname "$1")" || die "$1 has its name, but could be gone after a power failure. Remove it and start again in another place"
}

left_behind() { # $1 directory, $2 pattern: after a power failure or a kill nobody has removed what a former run wrote there
  local left
  left=$(find "$1" -mindepth 1 -maxdepth 1 -name "$2" -print) || die "cannot look into $1"
  [ -z "$left" ] || printf 'backup-copy: Warning: an interrupted run has left an opened backup or a private key here. Remove it if no other one is running: %s\n' "$left" >&2
}

# open_copy <copy> <key file or -> <expected checksum or unknown> <output>: the archive gets its name only after the end mark of the copy was read. The copy is read once: whoever holds
# the other machine could exchange it between a look at its checksum and the decryption, and the checksum of the good one would be printed.
open_copy() {
  local copy=$1 key_file=$2 expected=$3 output=$4 name sum noted='' code=0 folder said
  local aside='If you have no better copy, move the checksum file away and try again: the encryption shows by itself whether the copy is whole'
  # The copy can lie on a share whose machine is not trusted: only copy_open reads there.
  command -v perl > /dev/null 2>&1 || die 'perl is missing here. It reads the copy without following a link' 2
  copy_open "$copy" head 1 > /dev/null || code=$?
  case "$code" in 0) ;; 142) die 'the machine with the copy does not answer' ;; *) die "the copy $copy is a link or not a readable file; name the file itself" 2 ;; esac
  [ "${5:-}" = lists ] || [[ "$copy" =~ \.tar\.gz-[0-9a-f]{16}\.sealed$ ]] || die 'the name of a copy is <archive>.tar.gz-<16 digits>.sealed' 2
  [ ! -e "$output" ] || die "$output exists; nothing is overwritten" 2
  if [ -n "$key_file" ]; then
    key=''
    [[ $- != *a* ]] && [[ "$(declare -p key)" == 'declare -- key='* ]] || die 'other programs would get the private key in their environment, so it was not read'
    if [ "$key_file" = - ]; then
      [ ! -t 0 ] || echo 'Paste the line of the private key and press Enter. It is not shown:' >&2
      IFS= read -rs key || true
    else
      [ -f "$key_file" ] && [ -r "$key_file" ] || die 'the key file cannot be read' 2
      case "$(ls -ldL "$key_file" | cut -c5-10)" in ------) ;; *) die 'the key file is open to group or others: chmod 600' 2 ;; esac
      key=$(cat "$key_file") || die 'the key file cannot be read' 2
      key=${key%%$'\n'*}
    fi
  fi
  # The file beside the copy lies on the same share, so it only finds damage. A checksum from the log finds both and needs no other.
  if [ "$expected" = unknown ]; then
    { noted=$(copy_open "$copy.sha256" head 64); } 2>/dev/null || code=$?
    case "$code" in
      0) [[ "$noted" =~ ^[0-9a-f]{64}$ ]] || die "the checksum file of the copy holds no checksum. $aside" ;;
      4) noted=''; echo 'backup-copy: Notice: there is no checksum file beside the copy; only the encryption shows whether it is whole' >&2 ;;
      *) die "the checksum file of the copy is a link or cannot be read. $aside" ;;
    esac
  fi
  folder=$(dirname "$output") || die 'the output directory cannot be named'
  left_behind "$folder" '.unfinished-??????'
  unfinished=$(mktemp "$folder/.unfinished-XXXXXX") || die 'the output directory cannot be written'
  copy_note=$(mktemp) || die 'no temporary file can be created'
  # printf is a builtin: the key is in no argument list.
  { printf '%s\n' "$key"; copy_open "$copy" all -; } | tool_php bin/backup-seal.php open > "$unfinished" 2> "$copy_note" ||
    die "$(copy_reason)"
  said=$(cat "$copy_note") || die 'the answer of the decryption cannot be read'
  name=$(printf '%s\n' "$said" | sed -n 's/^backup-seal: name=//p') && [ -n "$name" ] || die 'the name in the copy cannot be read'
  sum=$(printf '%s\n' "$said" | sed -nE 's/^backup-seal: sha256=([0-9a-f]{64})$/\1/p') && [ -n "$sum" ] || die 'the checksum of the copy is not known'
  [ "$expected" = unknown ] || [ "$sum" = "$expected" ] ||
    die "this is not the copy that you expect: its sha256 is $sum. Nothing was written. Either the value belongs to another copy, or somebody has exchanged this one"
  [ -z "$noted" ] || [ "$sum" = "$noted" ] || die "the copy differs from its checksum file. $aside"
  [ "$name-${sum:0:16}.sealed" = "${copy##*/}" ] || die "this copy has been renamed or exchanged: with this content its name is $name-${sum:0:16}.sealed"
  finished "$output"
  if [ "$expected" != unknown ]; then echo "backup-copy: opened ${copy##*/}, sha256 $sum as expected"
  else echo "backup-copy: Warning: opened ${copy##*/}, sha256 $sum. There was no checksum from a log to compare it with, so nobody can tell whether somebody has exchanged the copy" >&2; fi
}

# Only the newest successful timer line retained outside the share identifies the expected snapshot.
restore_lists() {
  local backup=${copy##*/} stack_name stamp
  [[ "$backup" =~ ^([A-Za-z0-9_.-]+)-backup-([0-9]{8}T[0-9]{6}Z)-[a-z]+\.tar\.gz-[0-9a-f]{16}\.sealed$ ]] ||
    die 'cannot identify the stack and time of this archive'
  stack_name=${BASH_REMATCH[1]}; stamp=${BASH_REMATCH[2]}
  [[ "$erasures" =~ ^([A-Za-z0-9_.-]+)-erasures-([0-9]{8}T[0-9]{6}Z)\.lists-[0-9a-f]{16}\.sealed$ ]] &&
    [ "${BASH_REMATCH[1]}" = "$stack_name" ] || die 'the erasure lists must belong to this stack'
  [[ "${BASH_REMATCH[2]}" < "$stamp" ]] && die "the erasure lists $erasures are older than the archive"
  echo "backup-copy: opening erasure lists $erasures" >&2
  copy_clean
  # The same unexported key opens both streams, including when it was pasted only once.
  open_copy "${copy%"$backup"}$erasures" '' "$erasures_sum" "$work/lists" lists
  extract_lists < "$work/lists" || die "cannot read erasure lists $erasures"
}

# Read three erasure lists and the withdrawal journal when present. Each header and body must succeed, and their lengths must cover the entire file.
extract_lists() {
  local list size digest actual header bytes total=0
  for list in deletions newsletter-erasures account-erasures newsletter-withdrawals; do
    # Older exports have no fourth header. Never certify withdrawals from those three lists.
    if [ "$list" = newsletter-withdrawals ]; then
      bytes=$(wc -c < "$work/lists") || die "cannot measure $erasures"
      [ "$bytes" -ne "$total" ] || return 0
    fi
    IFS= read -r -n 128 header && [[ "$header" =~ ^([a-z-]+)\.jsonl\ (0|[1-9][0-9]{0,17})\ ([0-9a-f]{64})$ ]] &&
      [ "${BASH_REMATCH[1]}" = "$list" ] || die "missing or incomplete $list.jsonl in $erasures"
    size=${BASH_REMATCH[2]}; digest=${BASH_REMATCH[3]}
    total=$((total + ${#header} + 1 + size))
    [ "$list" = newsletter-withdrawals ] || [ "$size" -le 67108864 ] || die "$list.jsonl exceeds the replay limit"
    if [ "$size" = 0 ]; then : > "$work/$list.jsonl" || die "cannot create $list.jsonl"
    else head -c "$size" > "$work/$list.jsonl" || die "cannot read $list.jsonl"; fi
    actual=$(copy_sha < "$work/$list.jsonl") && [ "$actual" = "$digest" ] &&
      bytes=$(wc -c < "$work/$list.jsonl") && [ "$bytes" -eq "$size" ] || die "damaged or incomplete $list.jsonl in $erasures"
    [ "$list" != deletions ] || deletion_sum=$digest
  done
  bytes=$(wc -c < "$work/lists") && [ "$bytes" -eq "$total" ] || die "unexpected data in erasure lists $erasures"
}

case "$command" in
  copy|check)
    load_project_env
    settings() { copy_settings || die 'BACKUP_TARGET is empty in the environment file; there is no copy outside this host' 2; }
    if [ "$command" = check ]; then
      if [ "${1:-}" != --erasures ]; then
        settings
        [ $# -eq 0 ] || [ "$*" = --read ] || die "$usage" 2
        copy_check "$@"; exit
      fi
      shift
      [ $# -eq 0 ] || [ "$*" = --read ] || die "$usage" 2
    else [ $# -eq 0 ] || die "$usage" 2; fi
    stack=$(stack_directory "$ENV_FILE") || exit 1
    ready() {
      settings
      # A deployment that repairs a closed site must not wait for an upload.
      if there "$stack/.deploy-maintenance"; then
        if [ "$command" = check ]; then
          copy_says 'the site is closed after a failed migration. No lists were copied. Try again when the site is open'
          copy_check "$@"
          exit 1
        fi
        die 'the site is closed after a failed migration, and the repair must not wait for a copy. Nothing was copied; do it when the site is open again'
      fi
      copy_ready || exit 1
    }
    ready "$@" # before the wait, so that nobody waits for an hour to read about a wrong setting
    # The lock of a deployment and a backup: neither a second copy nor the retention works on the archive that is chosen now.
    stack_work_lock "$stack" 60 'The copy' || die 'a deployment, a backup or another copy of this stack is still running, or flock is missing on this host; no copy was made'
    ready "$@" # and what counts is read under the lock: meanwhile a deployment may have closed the site, or somebody has changed the .env or lost the share
    container=${copy_app}_php backups=/var/www/html/backend/var/data/backups # where bin/backup.sh --container and the deployment put the archives
    backup_php=(docker exec -i "$container" php)
    if [ "$command" = check ]; then
      result=0
      copy_erasures || result=1
      copy_check "$@" || result=1
      exit "$result"
    fi
    case "$(docker exec "$container" sh -c "$fs_probe" sh -d "$backups")" in
      present) names=$(docker exec "$container" ls -1 "$backups") || die "the container $container cannot list its backups" ;;
      absent) names='' ;;
      *) die "the container $container cannot be asked for its backups" ;;
    esac
    copy_latest "$names" || exit 1
    [ -n "$copy_name" ] || die 'the stack has no backup yet; run bin/backup.sh --container first'
    bytes=$(docker exec "$container" stat -c %s "$backups/$copy_name") || die "the container $container cannot read the size of $copy_name"
    copy_send "$backups/$copy_name" "$bytes" ;;
  keygen)
    [ $# -eq 1 ] || die "$usage" 2
    [ ! -e "$1" ] || die "$1 exists; nothing is overwritten" 2
    tool_ready
    folder=$(dirname "$1") || die 'the directory of the key cannot be named'
    left_behind "$folder" '.unfinished-??????'
    unfinished=$(mktemp "$folder/.unfinished-XXXXXX") || die 'the directory cannot be written'
    tool_php bin/backup-seal.php keygen < /dev/null > "$unfinished" || die 'the keys could not be made'
    public=$(tool_php bin/backup-seal.php public-key < "$unfinished") || die 'the keys could not be made'
    finished "$1"
    echo "The private key is in $1. Keep it in two safe places outside the host: without it no copy can be read."
    echo "Put this line into the .env of the stack:"
    echo "BACKUP_PUBLIC_KEY=$public" ;;
  open|restore)
    [ $# -ge 1 ] || die "$usage" 2
    copy=$1; shift; key_file=''; output=''; expected=''; erasures=''; erasures_sum=''
    while [ $# -gt 0 ]; do
      case "$1" in
        --key) [ $# -ge 2 ] || die "$usage" 2; key_file=$2; shift 2 ;;
        --sha256) [ $# -ge 2 ] || die "$usage" 2; expected=$2; shift 2 ;;
        --erasures) [ $# -ge 2 ] && [ "$command" = restore ] && [ -n "$2" ] || die "$usage" 2; erasures=$2; shift 2 ;;
        --erasures-sha256) [ $# -ge 2 ] && [ "$command" = restore ] && [ -n "$2" ] || die "$usage" 2; erasures_sum=$2; shift 2 ;;
        --output) [ $# -ge 2 ] && [ "$command" = open ] || die "$usage" 2; output=$2; shift 2 ;;
        --) [ "$command" = restore ] || die "$usage" 2; shift; break ;;
        *) die "$usage" 2 ;;
      esac
    done
    [ -n "$key_file" ] || die "$usage" 2
    [ -n "$expected" ] || die 'say which copy you expect. --sha256 <value>: the 64 characters after "sha256" in the line "backup-copy: wrote ..." for this copy, from the log of the deployment or the timer. --sha256 unknown: nobody has this line any more; then nothing shows whether somebody has exchanged the copy' 2
    [ "$expected" = unknown ] || [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || die '--sha256 takes the 64 characters (0-9, a-f) of a checksum, or the word unknown' 2
    tool_ready
    if [ "$command" = open ]; then
      [ -n "$output" ] || die "$usage" 2
      open_copy "$copy" "$key_file" "$expected" "$output"
      echo "backup-copy: wrote $output"
      exit
    fi
    [ $# -gt 0 ] || die 'restore needs the options of bin/restore.sh after --' 2
    # The plain archive exists only as long as the restore runs, in a directory that nobody else can read.
    work_root=${RESTORE_WORK_DIR:-$PROJECT_DIR/docker-data/restore-work}
    mkdir -p "$work_root" || die "cannot create $work_root"
    left_behind "$work_root" '.copy-??????'
    work=$(mktemp -d "$work_root/.copy-XXXXXX") || die 'cannot create a work directory'
    archive=${copy##*/}; archive=$work/${archive%-*} # without the digits and .sealed
    open_copy "$copy" "$key_file" "$expected" "$archive"
    if [ -n "$erasures$erasures_sum" ]; then
      [[ "$erasures_sum" =~ ^[0-9a-f]{64}$ ]] && [ -n "$erasures" ] && [ "$expected" != unknown ] ||
        die 'restore with erasures requires both names and both trusted checksums' 2
      for option in "$@"; do
        case "$option" in --deletion-log|--deletion-sha256|--newsletter-ledger|--newsletter-sha256|--account-ledger) die 'do not mix --erasures with separate ledgers' 2 ;; esac
      done
      restore_lists
      set -- "$@" --deletion-log "$work/deletions.jsonl" --deletion-sha256 "$deletion_sum" \
        --newsletter-ledger "$work/newsletter-erasures.jsonl" --account-ledger "$work/account-erasures.jsonl"
      if [ -f "$work/newsletter-withdrawals.jsonl" ]; then
        newsletter_sum=$(cat "$work/newsletter-erasures.jsonl" "$work/newsletter-withdrawals.jsonl" | copy_sha) || die 'cannot checksum newsletter journals'
        set -- "$@" --newsletter-sha256 "$newsletter_sum"
      fi
    fi
    unset key
    "$(dirname "$0")/restore.sh" "$archive" "$@" ;;
  *) die "$usage" 2 ;;
esac
