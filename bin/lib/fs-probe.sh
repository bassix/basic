# Shared by the backup, the restore and the deployment, also installed on a host: the one filesystem lookup (R-23-25). Sourced; run with `sh -c "$fs_probe" sh <-d|-f|-e> <path>`.
# The only place that looks up a filesystem entry (R-23-25): prints present, absent or error. "absent" needs a successful lookup
# of the parent (a directory that is readable, searchable and listable) that shows no such entry, or a parent that is itself
# confirmed absent; a permission or I/O failure, an unreadable parent or an entry of the wrong type is "error".
fs_probe='probe() { k=$1; p=$2
  if test "$k" "$p"; then echo present; return; fi
  if test -e "$p" || test -L "$p"; then echo error; return; fi
  while test "$p" != / && test "${p%/}" != "$p"; do p=${p%/}; done
  base=${p##*/}
  case "$p" in /*) par=${p%/*}; par=${par:-/} ;; */*) par=${p%/*} ;; *) par=. ;; esac
  [ "$par" != "$p" ] || { echo error; return; }
  if test -d "$par"; then
    if test -r "$par" && test -x "$par" && l=$(ls -A "$par" 2>/dev/null); then
      printf "%s\n" "$l" | grep -qxF -- "$base"
      if test $? -eq 1; then echo absent; else echo error; fi
    else echo error; fi
  else
    [ "$(probe -e "$par")" = absent ] && echo absent || echo error
  fi
}
probe "$1" "$2"'
host_state() { sh -c "$fs_probe" sh "$1" "$2" 2>/dev/null || echo error; }   # $1: -d, -f or -e; a path on this host

# there <path>: something lies there, whatever it is. Fails only when it certainly does not; a look-up that fails ends the script.
there() {
  case "$(host_state -e "$1")" in present) return 0 ;; absent) return 1 ;; *) echo "cannot look up $1" >&2; exit 1 ;; esac
}

# --- the directory of a deployed stack: root writes there, so nothing in it is taken for granted (#2095, R-95-92) -----------------
# own_place <directory of the stack> <name in it> <d|f> [private]: nothing lies there yet, or what a deployment has made there: a real directory, or a
# file with one name only, that belongs to root or to the owner of the stack, that nobody else can write to and, with "private", nobody else can
# read. Otherwise it says what is wrong and fails. Every place in which a deployment writes goes through here before it is opened: a former owner of the
# directory could have left a link there, and root would write through it.
own_place() {
  local path=$1/$2 facts mode names owner top wrong=''
  if [ ! -L "$path" ]; then
    case "$(host_state -e "$path")" in absent) return 0 ;; present) ;; *) echo "cannot look up $path; nothing was changed" >&2; return 1 ;; esac
  fi
  facts=$(ls -ldn "$path") && top=$(ls -ldn "$1/.") || { echo "cannot look up $path; nothing was changed" >&2; return 1; }
  read -r mode names owner _ <<< "$facts"; read -r _ _ top _ <<< "$top"
  case "$3:${mode:0:1}" in d:d|f:-) ;; *) wrong='it is a link or of another kind' ;; esac
  [ "$3" = d ] || [ "$names" = 1 ] || wrong=${wrong:-'the file has a second name somewhere else'}
  [ "$owner" = 0 ] || [ "$owner" = "$top" ] || wrong=${wrong:-"it belongs to the user $owner"}
  [ "${mode:5:1}${mode:8:1}" = -- ] && [ "${mode:10:1}" != + ] || wrong=${wrong:-'others can write to it'}
  [ "${4:-}" != private ] || [ "${mode:4:6}" = ------ ] || wrong=${wrong:-'others can read it'}
  [ -z "$wrong" ] || { echo "$path is not what a deployment makes there: $wrong; nothing was changed. Look at it, move it away and start again" >&2; return 1; }
}
# Everything a deployment opens in the directory of a stack beside releases, tmp, the .env and "current", which have checks of their own.
stack_places_ok() { # $1 directory of the stack
  local name
  own_place "$1" logs d private && own_place "$1" caddy d && own_place "$1" .work-lock f || return 1
  for name in .deploy-maintenance .deploy-environment .deploy-first .deploy-installing .deploy-networks .deploy-confirmations; do
    own_place "$1" "$name" f && own_place "$1" "$name.next" f || return 1 # write_note
  done
}
note_help() { # $1 the note of a closed site, $2 the directory of the logs: it cannot be read, or a power failure has emptied it
  echo "cannot read in $1 which migration has started; nothing was changed. It is a text file with one line \"release <commit>\", one line \"backup <path>\", one line \"migration <name>\" for each migration and the last line \"end\", in this order. The log of the deployment that closed the site has all of them: look in $2 for the file with the line \"Migrations that the previous release cannot serve on\". The commit is in its name, the path stands behind \"backup: wrote\" of the first such log. Write the lines and start again"
}
# awake <Compose project>: the names of its containers that work or can at any moment; fails when nobody knows. Only created, exited and dead stand still
# for good. Every other state counts, also one that a later Docker brings: running, paused, removing, and above all restarting, because both workers end
# every hour and Docker starts them again.
awake() {
  local all name state
  all=$(docker ps -a --filter "label=com.docker.compose.project=$1" --format '{{.Names}} {{.State}}') || { echo "cannot list the containers of $1" >&2; return 1; }
  while read -r name state; do
    [ -n "$name" ] || continue
    case "$state" in created|exited|dead) ;; *) printf '%s\n' "$name" ;; esac
  done <<< "$all"
}
on_a_mac() { [ "$(uname -s 2>/dev/null)" = Darwin ]; } # its stat and mv have other options; every host of a deployment has the ones of Linux
# stack_foreign <directory>: what must not lie in a stack before root changes it, one per line, or nothing: a link, a device, a pipe, a name with control
# characters, and a file that has a second name outside this directory. Whoever owned the directory before could have put them there, and root would
# change what they lead to. One look at the whole tree that follows nothing; only "current" is a link. Fails when it cannot see everything.
stack_foreign() (
  set -o pipefail
  cd -P -- "$1" 2>/dev/null || exit 1
  names=(stat -c '%d:%i|%h|%n'); ! on_a_mac || names=(stat -f '%d:%i|%l|%N')
  LC_ALL=C find . ! \( \( -path ./current -o -path ./current.next \) -type l \) \( ! -type f ! -type d -o -name '*[[:cntrl:]]*' \) -print | LC_ALL=C tr -c '\n -~' '?' || exit 1
  LC_ALL=C find . -type f -links +1 ! -name '*[[:cntrl:]]*' -exec "${names[@]}" {} + |
    LC_ALL=C awk -F '|' '{ seen[$1]++; wanted[$1] = $2; line = $0; sub(/^[^|]*\|[^|]*\|/, "", line); name[$1] = line } END { for (i in seen) if (seen[i] < wanted[i]) print name[i] " (has a second name elsewhere)" }'
)
# move_to <what> <name>: gives it exactly this name. What lies there is replaced, and a link there, also one to a directory, is not followed.
move_to() { if on_a_mac; then { [ -L "$2" ] || [ ! -d "$2" ]; } && mv -fh "$1" "$2"; else mv -fT "$1" "$2"; fi; }

# --- what has to be true after a power failure (#2095) ---------------------------------------------------------------------------
# A server that loses its power forgets what it has not written to the disk yet: the text of a file, and also that something got a name or lost it. Two
# file systems forget independently. So whatever a later decision rests on, and whatever takes the place of something that is then removed, goes through
# these functions, in this order: first the note that forbids, then the change, then the removal. Each fails when the disk does not take it, and the
# caller stops before the next step. The list of all places and why the others need nothing is in the pull request of #2095.
on_disk() { # $1 a file or directory: its whole file system, with all names. Not a plain sync: that also waits for a network share that does not answer
  sync -f "$1" || { echo "the file system of $1 does not take what was written" >&2; return 1; }
}
give_name() { on_disk "$1" && move_to "$1" "$2" && on_disk "${2%/*}"; } # $1 what, $2 its name: never a name without its content, and the name stays
write_note() { printf '%s' "${2:+$2$'\n'}" > "$1.next" && give_name "$1.next" "$1"; } # $1 file, $2 its text or nothing
drop_note() { rm -f "${1:?}" && on_disk "${1%/*}"; } # $1 file
# A note can also be damaged: by hand, by a full disk, in a copy that was put back. So it only counts whole. A single line ends with a line break and has no
# second one beside it; several lines end with the line "end", which shows a cut between two of them as well. Whoever reads a note refuses when these
# functions fail, or removes nothing and starts nothing for it (bin/tests/fixtures/damage.sh runs every note through every damage).
note_line() { # $1 file: its only line
  local text
  text=$(cat "$1" 2>/dev/null && echo .) || return 1
  case "$text" in $'\n'*|*$'\n'*$'\n'.) return 1 ;; *$'\n'.) printf '%s\n' "${text%??}" ;; *) return 1 ;; esac
}
note_lines() { # $1 file: its lines without the last one
  local text
  text=$(cat "$1" 2>/dev/null && echo .) || return 1
  case "$text" in ?*$'\n'end$'\n'.) printf '%s' "${text%end??}" ;; *) return 1 ;; esac
}
closed_note() { # $1 the note of a closed site, $2 release, backup or migration: what stands behind this word
  local lines form=$'^release [0-9a-f]{40}\nbackup [^[:space:]]*-backup-[0-9]{8}T[0-9]{6}Z-(mariadb|postgres|sqlite)[.]tar[.]gz(\nmigration [A-Za-z0-9_]+)+$'
  lines=$(note_lines "$1") && [[ "$lines" =~ $form ]] && printf '%s\n' "$lines" | sed -n "s/^$2 //p"
}

# --- the media and the mail storage: nothing in them is ever followed (#2284) ----------------------------------------------------
# Its root may lie behind a link, the layout of a release. It is resolved once (storage_root); every later look enters it, proves that it is still
# that folder and works from "." in the same process, so an exchange of the path afterwards changes nothing. Below the root only find and tar
# look, and neither follows a link. So it does not matter when a link appears: it is seen as one, never as what it points to.
storage_root() { (cd -P -- "$1" 2>/dev/null && pwd -P); }
storage_enter() { cd -P -- "$1" 2>/dev/null && [ "$(pwd -P)" = "$1" ]; }
# Prints which of the names lie in the root, whatever they are. A name is missing only when the folder was listed without it: a failure is never
# "nothing there". Only direct children of the root can be judged here, so a name with a slash is a mistake of the caller and fails as well.
storage_present() ( # $1: resolved root, $2...: names
  for name in "${@:2}"; do case "$name" in ''|.|..|*/*) echo "storage_present: '$name' is no entry of the root" >&2; exit 1 ;; esac; done
  storage_enter "$1" && all=$(LC_ALL=C find . ! -name . -prune -print) || exit 1
  shift
  for name in "$@"; do case $'\n'$all$'\n' in *$'\n'"./$name"$'\n'*) printf '%s\n' "$name" ;; esac; done
)
# Prints the first entry that does not belong into a storage: neither a regular file nor a folder, or a name with control characters, which no
# manifest line can hold. Fails when something cannot be read. The names come separated by null bytes, the one byte that none can contain,
# and an entry is found before its name is made printable: nothing about a name can hide the entry or the one after it.
storage_foreign() ( # $1: resolved root, $2: a folder in it to leave out, $3...: the only entries of the root to look at, each has to be a folder
  set -o pipefail
  root=$1 skip=$2; shift 2
  present=$(storage_present "$root" "$@") && storage_enter "$root" || exit 1
  names=(); folders=(-path '')
  for name in "$@"; do folders+=(-o -path "$name"); done
  for name in $present; do names+=("$name"); done
  [ $# -gt 0 ] || { names=(.); skip=${skip:+./$skip}; }
  [ "${#names[@]}" -gt 0 ] || exit 0
  folders+=(-o -path "$skip")
  LC_ALL=C find "${names[@]}" -path "$skip" -type d -prune -o \( ! -type f ! -type d -o -name '*[[:cntrl:]]*' -o \( "${folders[@]}" \) ! -type d \) -print0 | {
    first=''
    while IFS= read -r -d '' entry; do [ -n "$first" ] || first=$entry; done
    printf '%s' "${first#./}" | LC_ALL=C tr '[:cntrl:]' '?'
  }
)
