# shellcheck shell=bash
# The copy of a backup outside the host (#2626): one implementation for bin/backup-copy.sh (operator) and bin/deploy-host.sh (deployment).
# Needs env_get and ENV_FILE with the environment of the stack, bin/lib/stack-work.sh, and from the caller the array backup_php, the command that runs PHP in
# the image of the stack. The archive is encrypted in the container and arrives here as a stream; this side writes the file, reads it back
# in full and checks the size and tail after the rename. Only after that it is in the record, and only the record lets it count: a migration rests on a file that was read in full
# in this run.
#
# The name of a copy is <archive>-<the first 16 digits of its own sha256>.sealed. Each copy is encrypted with a new key, so two copies never have the same
# name: a new one lies beside the others, and nothing is replaced, renamed or brought back. Nothing is deleted at the target but unfinished files and a
# new copy that cannot be read back: how long copies stay is decided there.
#
# The machine with the copies is not trusted. It can put a link, a pipe or another file in the place of any name it knows, also right after a look at it,
# and it can stop to answer. So:
#   - What a good copy is stands in a record on this host (copy_record_read), and every value in it was known before the share had it: backup-seal.php says it
#     about the bytes that it encrypts. What comes back from the share is only compared with it, so it can make a copy bad and never good. The checksum file
#     there is for the person who restores on another machine. A copy without a line in the record does not count.
#   - Only share.pl opens a file on the share, and every call that touches the share runs through it, with a time limit (copy_share).
#   - A file is written under a random name that did not exist before, and gets its name with move_to, which follows no link.
#   - The directory itself is a mount point, which the other machine cannot exchange (copy_elsewhere).

copy_marker=.backup-target
copy_clock_slack=300 # seconds: two clocks are never quite the same, so a name may lie this far in the future
copy_part=''; copy_sum=''; copy_final=''; copy_note=''; copy_docker=''; copy_until=''
unset copy_key # somebody can put the private key in the place of the public one, and a name that the caller has exported would hand it to every program
copy_says() { echo "backup-copy: $1" >&2; }
if command -v sha256sum >/dev/null 2>&1; then copy_sha() { sha256sum | cut -d' ' -f1; }; else copy_sha() { shasum -a 256 | cut -d' ' -f1; }; fi

copy_patience=60 # seconds for one answer of the other machine
copy_lib=$(cd "${BASH_SOURCE[0]%/*}" && pwd) || exit 1 # a deployment changes its directory
# Descriptor 5 is the lock of the stack, 9 the one of the deployment, and 6 to 8 belong to the log and to other locks. A program that waits for a machine that
# is gone cannot always be stopped. It must not keep them: no deployment and no backup could start before that machine is back. What it still writes later
# has a random name or no line in the record, so it never counts.
copy_share() { # <task of share.pl>...: also within the time for the whole copy, once copy_begin has set it. 142: it took too long
  local all=604800
  [ -z "$copy_until" ] || { all=$((copy_until - SECONDS)); [ "$all" -gt 0 ] || return 142; }
  LC_ALL=C perl "$copy_lib/share.pl" "$copy_patience" "$all" "$@" 5<&- 6<&- 7<&- 8<&- 9<&- # perl complains about a language that the host does not know
}
copy_begin() { copy_until=$((SECONDS + 10#$copy_minutes * 60)); } # from here on everything together has this time
copy_held() { copy_share run "$BASH" -c '. "$0" && "$@"' "$copy_lib/fs-probe.sh" "$@"; } # a function of fs-probe.sh on the share
copy_on_disk() { local copy_patience=604800; copy_held on_disk "$copy_target"; } # the other machine may have much to write
copy_open() { # <path> <head|all|tail> <bytes> [size]: the only way to read a file on the share; the exit codes are in share.pl
  local place=${1%/*}
  [ "$place" != "$1" ] || place=.
  copy_share read "${place:-/}" "${1##*/}" "${@:2}" 2>/dev/null
}
copy_hash() { # like copy_open, and prints the checksum of what was read
  local codes
  copy_open "$@" | copy_sha
  codes=("${PIPESTATUS[@]}")
  [ "${codes[0]}" = 0 ] || return "${codes[0]}"
  return "${codes[1]}"
}
copy_device() { if on_a_mac; then copy_share run stat -L -f %d "$1"; else copy_share run stat -L -c %d "$1"; fi; } # the file system on which it lies, also behind a link

# copy_settings: reads the keys; the status says whether a copy is wanted at all. Settings that nobody can read are not the ones of a stack without a copy:
# then the script ends here.
copy_settings() {
  copy_app=$(env_get APP_NAME) && copy_target=$(env_get BACKUP_TARGET) && copy_key=$(env_get BACKUP_PUBLIC_KEY) && copy_required=$(env_get BACKUP_COPY_REQUIRED) &&
    copy_max_age=$(env_get BACKUP_MAX_AGE_HOURS 26) && copy_minutes=$(env_get BACKUP_COPY_MINUTES 60) &&
    copy_media=$(env_get MEDIA_VOLUME_PATH ./docker-data/media) && copy_mail=$(env_get MAIL_VOLUME_PATH ./docker-data/mail) ||
    { copy_says "the settings in $ENV_FILE cannot be read; nothing was copied"; exit 1; }
  copy_target=${copy_target%/}
  [ -n "$copy_target" ]
}

# --- the record of this host ------------------------------------------------------------------------------------------------------
# <directory of the stack>/.backup-copies, private: one line for each copy that this host has written and read back, the newest last, then the line "end":
#   copy <name> <bytes> <sha256> <sha256 of its last MiB> <sha256 of the archive in it> <time> <public key> <whole | damaged and the lists of erasures in it
#   that a restore refuses>
# A line stays when its copy is gone: only the other machine could say that it is, and the host would forget its good copies if that machine hid them for
# a moment. It goes when a look at the copy has shown something else than what was written. A line has about 350 bytes, and ten years of daily copies are
# read in less than a second.
# Only a record that was read in full and has another form is damaged. It says nothing any more, so then no copy counts. When the reading itself fails, the
# caller stops: a good record must not be put aside for it.
copy_record_read() { # sets copy_records
  local home text lines='' answer
  copy_records=''; copy_lost=''
  home=$(stack_directory "$ENV_FILE") || return 1
  copy_record=$home/.backup-copies
  # v3.10.0 reads the register until activation and on rollback. Keep readiness separate,
  # bound to both checksums so an older writer cannot qualify another archive.
  copy_ready_file=$home/.backup-ready
  copy_proofs=''
  own_place "$home" .backup-ready f private && own_place "$home" .backup-ready.next f private || return 1
  case "$(host_state -f "$copy_ready_file")" in
    absent) ;;
    present) copy_proofs=$(cat "$copy_ready_file") || { copy_says "cannot read $copy_ready_file"; return 1; } ;;
    *) copy_says "cannot look up $copy_ready_file"; return 1 ;;
  esac
  own_place "$home" .backup-copies f private && own_place "$home" .backup-copies.next f private || return 1
  case "$(host_state -f "$copy_record")" in absent) return 0 ;; present) ;; *) copy_says "cannot look up $copy_record, the record of the copies"; return 1 ;; esac
  text=$(cat "$copy_record" && echo .) || { copy_says "$copy_record, the record of the copies, cannot be read. Nothing was changed"; return 1; }
  case "$text" in ?*$'\n'end$'\n'.) lines=${text%$'\n'end$'\n'.} ;; *) copy_lost=1 ;; esac # the form of note_lines, which does not tell the two apart
  if [ -z "$copy_lost" ]; then
    # One program reads all of it and says a word. Not every awk knows {64}.
    answer=$(printf '%s\n' "$lines" | LC_ALL=C awk '
      function sum(text) { return length(text) == 64 && text !~ /[^0-9a-f]/ }
      function time(text) { return length(text) == 16 && text ~ /^[0-9]+T[0-9]+Z$/ && index(text, "T") == 9 }
      { line = $0; $1 = $1; stamp = $2; sub(/^.*-backup-/, "", stamp)
        good = line == $0 && $1 == "copy" && $2 ~ /^[A-Za-z0-9_.-]+-backup-[0-9]+T[0-9]+Z-[a-z]+[.]tar[.]gz-[0-9a-f]+[.]sealed$/ && time(substr(stamp, 1, 16)) && !seen[$2]++ &&
          $3 ~ /^[0-9]+$/ && sum($4) && $2 ~ ("-" substr($4, 1, 16) "[.]sealed$") && sum($5) && sum($6) && time($7) && $8 ~ /^backup-public:[A-Za-z0-9+\/]+=$/ && length($8) == 58 &&
          (NF == 9 && ($9 == "whole" || $9 == "recovery") || NF > 9 && $9 == "damaged")
        for (i = 10; i <= NF; i++) if ($i !~ /^mail\/[a-z-]+[.]jsonl$/) good = 0
        if (!good) bad = 1 }
      END { print (bad ? "damaged" : "whole") }') || answer=''
    case "$answer" in whole) ;; damaged) copy_lost=1 ;; *) copy_says "$copy_record, the record of the copies, cannot be checked. Nothing was changed"; return 1 ;; esac
  fi
  if [ -n "$copy_lost" ]; then copy_says "Warning: $copy_record is cut or damaged. It says which copies this host has made, so none of them counts any more; the next copy begins a new record"
  else
    # A development build wrote migration-only receipts. Preserve those copies as unverified.
    copy_records=$(printf '%s\n' "$lines" | sed 's/ recovery$/ whole/') || return 1
  fi
}
copy_recorded() { # $1 name of a copy: prints its line without the name, or "none"; fails when nobody could look
  printf '%s\n' "$copy_records" | awk -v name="$1" '$2 == name { line = substr($0, length(name) + 7) } END { print (line == "" ? "none" : line) }'
}
copy_known() { # $1 name of an archive, $2 its sha256 or nothing: prints the newest copy of it for the present key in the record, or "none"; fails when nobody could look
  printf '%s\n' "$copy_records" | awk -v name="$1-" -v sum="${2:-}" -v key="$copy_key" 'index($2, name) == 1 && $8 == key && (sum == "" || sum "" == $6 "") { found = $2 }
    END { print (found == "" ? "none" : found) }'
}
copy_record_last() { # $1 name of a copy, $2 its line without the name: it is the newest one now
  local lines
  lines=$(printf '%s\n' "$copy_records" | awk -v name="$1" '$2 != name && NF') || return 1
  [ -z "$copy_lost" ] || move_to "$copy_record" "$copy_record.damaged" || return 1
  (umask 077; write_note "$copy_record" "$lines${lines:+$'\n'}copy $1 $2"$'\nend')
}

# copy_elsewhere: the target does not lie on a file system that holds a part of the original: the system, the stack, the volumes of Docker with database
# and backups, media and mail. A mount point without its share does, and a copy there would look good and be lost with the host. Another disk,
# partition or btrfs subvolume of this host looks like a share: no script can tell, the person who mounts it has to look (docs/operations.md).
copy_elsewhere() {
  local home own share above code=0
  command -v perl >/dev/null 2>&1 || { copy_says 'perl is missing on this host. It reads the share without following a link (perl-base on Debian and Ubuntu)'; return 1; }
  copy_share place "$copy_target" 2>/dev/null || code=$?
  case "$code" in
    0) ;;
    3) copy_says "there is no directory $copy_target, or it cannot be entered. Mount the share of the other machine first"; return 1 ;;
    7) copy_says "BACKUP_TARGET must be the directory itself, and $copy_target leads somewhere else, through a link for example. Look at it, and write the real path"; return 1 ;;
    142) copy_says "the share at $copy_target does not answer. Look at the other machine and at the network"; return 1 ;;
    *) copy_says "cannot look at $copy_target: perl does not run bin/lib/share.pl here (exit code $code)"; return 1 ;;
  esac
  # "/.": the place itself, so that a share that is mounted on demand is mounted now.
  home=$(stack_directory "$ENV_FILE") && share=$(copy_device "$copy_target/." 2>/dev/null) && [ -n "$share" ] && above=$(copy_device "$copy_target/.." 2>/dev/null) && [ -n "$above" ] ||
    { copy_says "cannot see on which file system $copy_target lies"; return 1; }
  # Asked once: it does not change while the script runs, and a finished copy must not be lost to a daemon that answers late.
  [ -n "$copy_docker" ] || copy_docker=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null) || copy_docker=''
  case "$copy_docker" in /*) ;; *) copy_docker=''; copy_says "cannot see where Docker keeps its volumes, so nobody knows whether $copy_target lies beside them. Does Docker run?"; return 1 ;; esac
  for own in / "$home" "$copy_docker" "$copy_media" "$copy_mail"; do
    case "$own" in /*) ;; *) own=$home/$own ;; esac
    # Docker on a Mac has its volumes in a machine of its own, and a stack that never ran has no folders yet.
    case "$(host_state -d "$own")" in absent) continue ;; esac
    own=$(copy_device "$own" 2>/dev/null) && [ -n "$own" ] || { copy_says "cannot see whether $copy_target lies on a file system of this host"; return 1; }
    [ "$own" != "$share" ] || {
      copy_says "no share is mounted at $copy_target: it lies on a file system of this host, beside the original, and would be lost with it. Mount the share of the other machine first"
      return 1
    }
  done
  # The mount point and nothing below it: the other machine could exchange every other directory for a link while the copy is written.
  [ "$share" != "$above" ] || {
    copy_says "BACKUP_TARGET must be the mount point itself, and $copy_target is a directory in a share that is mounted above it. Mount the directory for this stack at a place of its own"
    return 1
  }
}
# copy_target_ok: the directory is the mounted one, and its mark says that it is meant for this stack. The message does not name the line of the mark: whoever
# writes it in a hurry would make a wrong place a right one.
copy_target_ok() {
  local mark
  case "$copy_app" in ''|*[!A-Za-z0-9_.-]*) copy_says 'APP_NAME is missing or has invalid characters'; return 1 ;; esac
  case "$copy_target" in /*) ;; *) copy_says 'BACKUP_TARGET must be an absolute directory'; return 1 ;; esac
  copy_elsewhere || return 1
  { mark=$(copy_open "$copy_target/$copy_marker" head 200); } 2>/dev/null || mark=''
  [ "${mark%%$'\n'*}" = "$copy_app" ] || {
    copy_says "the share at $copy_target is not set up for $copy_app: its file $copy_marker is missing, a link or names another stack. Look at what is mounted there"
    return 1
  }
}

copy_limit_ok() {
  case "$copy_max_age" in ''|0*|*[!0-9]*|???????*) copy_says 'BACKUP_MAX_AGE_HOURS must be a positive number of at most six digits'; return 1 ;; esac
  case "$copy_minutes" in ''|0*|*[!0-9]*|??????*) copy_says 'BACKUP_COPY_MINUTES must be a positive number of at most five digits'; return 1 ;; esac
}

copy_key_ok() {
  [[ "$copy_key" =~ ^backup-public:[A-Za-z0-9+/]{43}=$ ]] || {
    copy_says 'BACKUP_PUBLIC_KEY must hold the public key that "bin/backup-copy.sh keygen" printed (it begins with backup-public:)'
    return 1
  }
}

# copy_ready: everything that can be known before the backup is made.
copy_ready() {
  copy_limit_ok && copy_target_ok && copy_record_read && copy_key_ok || return 1
  copy_share run test -w "$copy_target" || { copy_says "the target $copy_target cannot be written"; return 1; }
}

copy_reason() { # what the encryption said; without a word of its own the program did not run at all
  local reason
  reason=$(sed -n -e 's/^backup-seal: //p' -e 's/^mail-lock: //p' "$copy_note" | tail -n 1) || reason='its message cannot be read'
  echo "${reason:-the encryption did not start (is the container running, does the image have PHP with sodium?)}"
}
copy_clean() {
  local copy_until='' # also when the time for the copy is over
  [ -z "$copy_part$copy_sum$copy_final" ] || copy_share run rm -f ${copy_part:+"$copy_part"} ${copy_sum:+"$copy_sum"} ${copy_final:+"$copy_final" "$copy_final.sha256"} ||
    copy_says "Warning: ${copy_final:-$copy_part} cannot be removed. It does not count; look for it when the other machine answers again"
  [ -z "$copy_note" ] || rm -f "$copy_note" || copy_says "Warning: $copy_note cannot be removed"
  copy_part=''; copy_sum=''; copy_final=''; copy_note=''
}

# copy_look <name on the share> <checksum or nothing> <what copy_open reads>: prints yes when these bytes have this checksum, absent, "unknown" when it could
# not be looked up, or what is wrong with it. Without a checksum yes says only that there is a file.
copy_look() {
  local code=0 found
  found=$(copy_hash "$copy_target/$1" "${@:3}") || code=$?
  case "$code" in
    0) if [ -z "$2" ] || [ "$found" = "$2" ]; then echo yes; else echo 'its content is not what was written'; fi ;;
    4) echo absent ;; 5) echo 'it is no file' ;; 6) echo 'it cannot be read' ;; 10) echo 'it does not have the size that was written' ;; *) echo unknown ;;
  esac
}
# copy_state <name of a copy> [--read|--done]: compares the file on the share with the record and prints yes, or "yes <lists>" when it holds damaged lists of
# erasures, "another key", or what copy_look says. --read reads all of it. --done: this run has just read all of it, so only the record is asked. Otherwise
# only the last MiB comes over the network: a share that has lost its power leaves the right size with zeros there. Never more is read than this host has
# written.
copy_state() {
  local line look bytes sum end archive time key lists='' # archive and time are only here to be skipped
  line=$(copy_recorded "$1") || { echo unknown; return; }
  if [ "$line" = none ]; then
    look=$(copy_look "$1" '' head 1); [ "$look" != yes ] || look='this host has no record of it'
    echo "$look"; return
  fi
  read -r bytes sum end archive time key lists <<< "$line" || { echo unknown; return; }
  case "${2:-}" in
    --done) look=yes ;;
    --read) look=$(copy_look "$1" "$sum" all "$bytes") ;;
    *) look=$(copy_look "$1" "$end" tail 1048576 "$bytes") ;;
  esac
  [ "$look" = yes ] || { echo "${look:-unknown}"; return; }
  [ "$key" = "$copy_key" ] || { echo 'another key'; return; }
  case "$lists" in
    whole)
      case $'\n'"$copy_proofs"$'\n' in
        *$'\n'"schema $sum $archive"$'\n'*) echo yes ;;
        *) echo unverified ;;
      esac ;;
    'damaged '*) echo "yes ${lists#damaged }" ;;
    *) echo unknown ;;
  esac
}

copy_unfinished=.unfinished-copy-; for copy_name in 1 2 3 4; do copy_unfinished="$copy_unfinished[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]"; done
copy_random() { # a name that nobody can know before, and nobody else has; copy_send takes away what an interrupted run has left under such a name
  local random
  random=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n') && [ "${#random}" = 32 ] && printf '%s/.unfinished-copy-%s\n' "$copy_target" "$random"
}
copy_late() { copy_says "the copy took longer than the $copy_minutes minutes of BACKUP_COPY_MINUTES, or the other machine did not answer for $copy_patience seconds; it was removed"; }

copy_space() {
  local free
  # The field before the per cent: the name of a share can hold a blank.
  free=$(copy_share run df -Pk "$copy_target" 2>/dev/null | awk 'NR == 2 { for (i = 5; i <= NF; i++) if ($i ~ /^[0-9]+%$/) { print $(i - 1); exit } }') || free=''
  case "$free:$1" in :*|*:|*[!0-9:]*) copy_says 'cannot compare the free space of the target with the size of the copy'; return 1 ;; esac
  [ "$free" -gt $(($1 / 1024 + $1 / 1024 / 1024 + 1024)) ] || { copy_says "the target is full: $(($1 / 1048576 + 1)) MiB needed, $((free / 1024)) MiB free"; return 1; }
}

# copy_send <archive in the container> <its bytes>: this archive has a good copy at the target, or it fails. Everything that it says is about this one copy:
# another one beside it, also a newer one, proves nothing about it. The caller holds the lock of the stack (stack_work_lock): one copy at a time, so an
# unfinished file that is there belongs to nobody any more, and the record has one writer.
copy_send() {
  local name=${1##*/} copy said sum bytes end archive lists stamp state
  [[ "$name" == "$copy_app"-backup-* ]] && [[ "${name#"$copy_app"-backup-}" =~ ^[0-9]{8}T[0-9]{6}Z-[a-z]+\.tar\.gz$ ]] || { copy_says "$name is not an archive of this stack"; return 1; }
  copy_limit_ok || return 1
  copy_begin
  copy_target_ok && copy_record_read || return 1 # again: the backup before it can have taken hours, and without its share the copy would fill the disk of this host
  # Is there a copy of this archive already? The name of the archive is only a time, and after a corrected clock two backups can have the same one. So the
  # checksum of the archive that lies there now decides, and it is read only when the record has a copy with this name.
  copy=$(copy_known "$name") || { copy_says "nobody could look for $name in the record of the copies"; return 1; }
  if [ "$copy" != none ]; then
    archive=$("${backup_php[@]}" bin/backup-seal.php checksum "$1" < /dev/null 2>/dev/null) && [[ "$archive" =~ ^[0-9a-f]{64}$ ]] ||
      { copy_says "the checksum of $name cannot be read, so nobody knows whether $copy is a copy of it"; return 1; }
    copy=$(copy_known "$name" "$archive") || { copy_says "nobody could look for $name in the record of the copies"; return 1; }
  fi
  if [ "$copy" != none ]; then
    # The disk of the other machine is asked before all of the file is read, so that the last look is the one that sees every byte.
    copy_on_disk || { copy_says "$copy is in the record, but the other machine does not confirm it"; return 1; }
    state=$(copy_state "$copy" --read)
    case "$state" in
      yes*)
        said=$(copy_recorded "$copy") && copy_record_last "$copy" "$said" || { copy_says "$copy is at the target, but $copy_record does not take it as the newest one. Look at the disk of this host and call copy again"; return 1; }
        echo "backup-copy: $copy is already at the target, unchanged"
        copy_judge "$copy" "the copy $copy" --done; return ;;
      ''|unknown|'it cannot be read') copy_says "nobody knows whether $copy is still a good one: it cannot be read now. Look at the share and call copy again"; return 1 ;;
      unverified) copy_says "Notice: $copy has no proof of schema, migration and base data. Checking the archive and writing a new copy" ;;
      absent) copy_says "Warning: $copy is not on the share any more. A new copy is written" ;;
      *) # Its line goes when the new copy gets one. From then on every check names the file, until somebody has looked at it.
        copy_records=$(printf '%s\n' "$copy_records" | awk -v name="$copy" '$2 != name') || { copy_says "nobody could change the record of the copies"; return 1; }
        copy_says "Warning: $copy does not count any more: $state. It stays as it is, and a new copy is written beside it" ;;
    esac
  fi
  # Files of exactly the form that copy_random gives them. Whatever else lies on the share belongs to somebody.
  copy_share run find "$copy_target" -mindepth 1 -maxdepth 1 -type f -name "$copy_unfinished" -exec rm -f {} + 2>/dev/null ||
    copy_says "Warning: what an interrupted copy has left in $copy_target cannot be removed (.unfinished-copy-*)"
  copy_space "$2" || return 1
  copy_upload "$name" "${backup_php[@]}" bin/backup-seal.php seal "$copy_key" "$1" < /dev/null || return 1
  if [ "$lists" = verified ]; then
    # Keep only receipts still referenced by the previous register. An interrupted
    # publication leaves that register usable and at most one extra receipt.
    copy_proofs=$(printf '%s\n' "$copy_records" end "$copy_proofs" | LC_ALL=C awk '
      $0 == "end" { proofs = 1 }
      !proofs && $1 == "copy" { keep[$4 " " $6] = 1 }
      proofs && $1 == "schema" && NF == 3 && keep[$2 " " $3] && !seen[$0]++ { print }
    ') || return 1
    # Publish proof first. Until the matching register entry exists this cannot count.
    (umask 077; write_note "$copy_ready_file" "${copy_proofs:+$copy_proofs$'\n'}schema $sum $archive") ||
      { copy_says "cannot record readiness in $copy_ready_file. Check the disk and repeat bin/backup-copy.sh copy"; return 1; }
    lists=whole
  fi
  stamp=$(date -u +%Y%m%dT%H%M%SZ) && copy_record_last "$copy" "$bytes $sum $end $archive $stamp $copy_key $lists" ||
    { copy_says "$copy is written, but $copy_record does not take it, so it does not count. Look at the disk of this host and call copy again"; return 1; }
  echo "backup-copy: wrote $copy ($bytes bytes, sha256 $sum)"
  echo "backup-copy: a restore on another machine needs this line: bin/backup-copy.sh restore <directory of the copies>/$copy --key - --sha256 $sum -- <options of bin/restore.sh>"
  copy_judge "$copy" "the copy $copy" --done
}

# Both kinds of copy use the same guarded upload. Returns copy, bytes, sum, end, archive and lists to the caller.
copy_upload() {
  local name=$1 final said state code=0
  shift
  copy_note=$(mktemp) && copy_part=$(copy_random) && copy_sum=$(copy_random) || { copy_says 'no temporary file can be made'; copy_clean; return 1; }
  copy_share store "$copy_target" "${copy_part##*/}" "$@" 2> "$copy_note" || code=$?
  case "$code" in
    0) ;;
    11) copy_says 'the target takes no new file' ;;
    12) copy_says "the encrypted copy could not be written: $(copy_reason)" ;;
    142) copy_late ;;
    *) copy_says 'the target did not take the whole copy (is it full, or gone?); it was removed' ;;
  esac
  [ "$code" = 0 ] || { copy_clean; return 1; }
  if [[ "$name" == *.lists ]]; then
    prefixes=$(sed -n 's/^erasure-prefixes: //p' "$copy_note") && [[ "$prefixes" =~ $prefix_form ]] ||
      { copy_says 'the exporter did not confirm all four erasure prefixes'; copy_clean; return 1; }
  fi
  # Everything that goes into the record comes from here: the program has seen the archive and each byte that it wrote.
  said=$(cat "$copy_note") && said=$(printf '%s\n' "$said" | sed -nE 's/^backup-seal: sealed=([0-9]+( [0-9a-f]{64}){3} (verified|damaged( mail\/[a-z-]+[.]jsonl)+))$/\1/p') && [ -n "$said" ] && read -r bytes sum end archive lists <<< "$said" ||
    { copy_says 'the encryption did not say what it has written, or the container belongs to another release than these scripts'; copy_clean; return 1; }
  state=$(copy_look "${copy_part##*/}" "$sum" all "$bytes")
  case "$state" in
    yes) ;;
    ''|unknown|'it cannot be read') copy_says 'the unfinished copy cannot be read back. Check the share and try again'; copy_clean; return 1 ;;
    *) copy_says "the unfinished copy differs from what was sent: $state. Check the share and try again"; copy_clean; return 1 ;;
  esac
  copy=$name-${sum:0:16}.sealed; final=$copy_target/$copy
  # For the person who restores on another machine: the form of sha256sum. It comes first: a copy that has its name also has its checksum.
  said=''; [ "$lists" = verified ] || said="# $lists"$'\n'
  copy_share store "$copy_target" "${copy_sum##*/}" printf '%s  %s\n%s' "$sum" "$copy" "$said" 2>/dev/null ||
    { copy_says 'the checksum of the copy could not be written'; copy_clean; return 1; }
  copy_target_ok || { copy_says 'the target has changed while the copy was written, so it did not get its name'; copy_clean; return 1; }
  # From the first rename until the size and tail agree nothing with this name is a copy: whatever ends the script takes it away again (copy_clean).
  [ "$(copy_look "$copy" '' head 1)" = absent ] && copy_final=$final && copy_held move_to "$copy_sum" "$final.sha256" && copy_held move_to "$copy_part" "$final" ||
    { copy_says "the copy could not get its name $copy"; copy_clean; return 1; }
  # Check for truncation and a lost last write without a second full transfer.
  if copy_on_disk; then state=$(copy_look "$copy" "$end" tail 1048576 "$bytes"); else state=unconfirmed; fi
  case "$state" in
    yes) copy_final=''; copy_clean ;;
    ''|unknown|unconfirmed|'it cannot be read')
      # No sign of a change, only a slow line or a machine that is gone. It goes: files that are kept would fill the share, one with each attempt.
      if [ "$state" = unconfirmed ]; then copy_says "$copy is written, but the other machine does not confirm it. It does not count and is removed"
      else copy_says "the copy $copy cannot be read back: the other machine does not answer, or the $copy_minutes minutes of BACKUP_COPY_MINUTES are over. It does not count and is removed"; fi
      copy_clean; return 1 ;;
    absent) copy_says "the copy $copy is gone again. It does not count"; copy_clean; return 1 ;;
    *)
      copy_says "the copy $copy differs from what was sent: $state. It does not count and is removed. Check the share"
      copy_clean; return 1 ;;
  esac
}

copy_erasures() {
  local stamp copy bytes sum end archive lists previous prefixes checkpoint=$stack/.backup-erasures
  local legacy_form='^([0-9]{1,8}:[a-f0-9]{64} ){2}[0-9]{1,8}:[a-f0-9]{64}$'
  local prefix_form='^([0-9]{1,8}:[a-f0-9]{64} ){3}[0-9]{1,18}:[a-f0-9]{64}$'
  # The stack lock serializes the read, upload and replacement independently of the mail volume.
  own_place "$stack" .backup-erasures f private && own_place "$stack" .backup-erasures.next f private || return 1
  case "$(host_state -f "$checkpoint")" in
    absent) previous=first ;;
    present) previous=$(note_line "$checkpoint") && [[ "$previous" =~ $prefix_form || "$previous" =~ $legacy_form ]] ||
      { copy_says "cannot verify the erasure prefixes in $checkpoint"; return 1; } ;;
    *) copy_says "cannot look up $checkpoint"; return 1 ;;
  esac
  stamp=$(date -u +%Y%m%dT%H%M%SZ) || return 1
  copy_begin
  copy_target_ok || return 1
  # Three lists of up to 64 MiB with framing. Never race an unlocked size probe.
  copy_space $((3 * 67108864 + 1024)) || return 1
  local name=$copy_app-erasures-$stamp.lists
  copy_upload "$name" "${backup_php[@]}" bin/mail-lock.php /var/www/html/backend/var/mail --seal-erasures "$copy_key" "$name" <<< "$previous" || return 1
  write_note "$checkpoint" "$prefixes" || { copy_says "cannot save the verified erasure prefixes in $checkpoint"; return 1; }
  # Only the independently retained timer line counts. An hourly export must never refresh the age of a backup.
  echo "backup-copy: erasures for restore: --erasures $copy --erasures-sha256 $sum"
}

copy_age_of() { # $1 name of an archive or a copy, $2 the time now in seconds; the seconds since the time in the name, less than 0 for the future
  local stamp=${1#"$copy_app"-backup-} year month day seconds
  year=$((10#${stamp:0:4})); month=$((10#${stamp:4:2})); day=$((10#${stamp:6:2}))
  # Days since 1970-01-01 in the Gregorian calendar, counted from March so that the leap day is the last of the year.
  [ "$month" -gt 2 ] || { year=$((year - 1)); month=$((month + 12)); }
  seconds=$(((365 * year + year / 4 - year / 100 + year / 400 + (153 * (month - 3) + 2) / 5 + day - 1 - 719468) * 86400
    + 10#${stamp:9:2} * 3600 + 10#${stamp:11:2} * 60 + 10#${stamp:13:2}))
  echo $(($2 - seconds))
}
copy_hours() { local minutes=$(($1 % 3600 / 60)); echo "$(($1 / 3600)) hours$([ "$minutes" = 0 ] || echo " and $minutes minutes")"; } # $1 seconds
copy_now() { local now; now=$(date -u +%s) && [[ "$now" =~ ^[0-9]+$ ]] && echo "$now" || { copy_says 'cannot read the time'; return 1; }; }

# copy_latest <names, one per line>: sets copy_name to the newest archive of this stack in the container, or to nothing. The time is the one in the name. A name
# from the future says that a clock was wrong once. It would stay the newest for ever and hide every later one, so it does not count and is named.
copy_latest() {
  local now name rest
  copy_name=''
  now=$(copy_now) || return 1
  while IFS= read -r name; do
    rest=${name#"$copy_app"-backup-}
    [ "$rest" != "$name" ] && [[ "$rest" =~ ^[0-9]{8}T[0-9]{6}Z-[a-z]+\.tar\.gz$ ]] || continue
    if [ "$(copy_age_of "$name" "$now")" -lt "-$copy_clock_slack" ]; then copy_says "Warning: $name lies in the future and does not count; the clock was wrong when it was made, or is wrong now"
    elif [[ "$name" > "$copy_name" ]]; then copy_name=$name; fi
  done <<< "$1" || { copy_says 'cannot read the names of the backups'; return 1; }
}

# copy_strangers: names in one sentence what lies on the share like a copy and is not in the record. Only for a person: nothing is decided by it.
copy_strangers() {
  local names name count=0 last=''
  names=$(copy_share run find "$copy_target" -mindepth 1 -maxdepth 1 -name "$copy_app-backup-*.sealed" 2>/dev/null | sed -n -e 's|.*/||' -e 1,1000p) &&
    names=$(printf '%s\n--\n%s\n' "$copy_records" "$names" | awk 'names && !($0 in known); $0 == "--" { names = 1 } !names { known[$2] = 1 }') || { copy_says "Warning: $copy_target cannot be listed, so nobody sees whether foreign copies lie there"; return; }
  while IFS= read -r name; do
    [[ "$name" == "$copy_app"-backup-* ]] && [[ "${name#"$copy_app"-backup-}" =~ ^[0-9]{8}T[0-9]{6}Z-[a-z]+\.tar\.gz(-[0-9a-f]{16})?\.sealed$ ]] || continue
    count=$((count + 1)); [[ "$name" < "$last" ]] || last=$name
  done <<< "$names"
  [ "$count" = 0 ] || copy_says "Notice: files on the share that do not count: $count, the last one $last. They have the name of a copy and are not in the record of this host ($copy_record): another host has made them, the record was lost, a copy was interrupted or changed while it was written, or somebody else has put them there"
}

# copy_judge <name of a copy> <what a message calls it> [--read|--done]: it is what this host has written, young enough, and can be restored without this server.
copy_judge() {
  local now age state
  now=$(copy_now) && copy_record_read || return 1 # the record as it is on the disk now
  copy_strangers
  age=$(copy_age_of "$1" "$now")
  [ "$age" -ge "-$copy_clock_slack" ] || { copy_says "$2 lies in the future: the clock was wrong when it was made, or is wrong now"; return 1; }
  [ "$age" -gt 0 ] || age=0
  [ "$age" -le $((copy_max_age * 3600)) ] || { copy_says "$2 is $(copy_hours "$age") old, more than $copy_max_age hours"; return 1; }
  state=$(copy_state "$1" "${3:-}")
  case "$state" in
    yes) echo "backup-copy: $2 is good, $(copy_hours "$age") old" ;;
    # Here and not only in the log of the backup: nobody reads the log of a timer that ends well.
    yes\ *) copy_says "$2 is whole, but a list of erasures in it is damaged: ${state#yes }. If this server is lost, it cannot be restored. Repair the list, then make a new backup and a new copy (docs/operations.md, A damaged list of erasures)"; return 1 ;;
    unverified) copy_says "$2 has no proof of schema, migration and base data. Only a trial restore proves recovery for an older copy. To refresh it run bin/backup.sh --container && bin/backup-copy.sh copy"; return 1 ;;
    absent) copy_says "$2 is not on the share any more. Make a new one: bin/backup-copy.sh copy"; return 1 ;;
    'another key') copy_says "$2 was made for another BACKUP_PUBLIC_KEY, so the private key of the present one does not open it. Make a new one: bin/backup-copy.sh copy"; return 1 ;;
    unknown) copy_says "$2 cannot be looked up in time, so nobody knows whether it is good. Look at the share"; return 1 ;;
    *) copy_says "$2 is damaged: $state. Make a new one: bin/backup-copy.sh copy"; return 1 ;;
  esac
}

# copy_check [--read]: the newest copy that this host has made is a good one; --read reads all of it.
copy_check() {
  copy_limit_ok && copy_key_ok || return 1
  copy_begin
  copy_target_ok && copy_record_read || return 1
  copy_name=$(printf '%s\n' "$copy_records" | awk 'NF { name = $2 } END { print name }') || { copy_says "nobody could look for the newest copy in $copy_record"; return 1; }
  [ -n "$copy_name" ] || { copy_strangers; copy_says "this host has made no copy of $copy_app yet. Make one: bin/backup-copy.sh copy"; return 1; }
  copy_judge "$copy_name" "the newest copy $copy_name" "${1:-}"
}
