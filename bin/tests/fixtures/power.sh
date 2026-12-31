# shellcheck shell=bash
# A disk that forgets (#2095). A file system is one or more directories of the test. The stand-in for "sync -f <path>" copies the file system of this path:
# that is what a power failure leaves for certain. What was done since then is gone (lost), or the names are there and the files that were written
# since are empty (emptied), as file systems do it that write names before contents. A script runs once, and after each of its steps power_moment writes
# down what every kind of power failure would leave now; the suite then goes on from each of these states. Sourced after lib.sh.
power="$T_DIR/power"; mkdir -p "$power"; : > "$power/disks"; : > "$power/more"
power_more() { printf '%s\n' "$@" > "$power/more"; } # patterns of files of one directory that belong to the state and that nobody forgets, for example what the containers do
power_disk() { printf '%s %s\n' "$1" "$2" >> "$power/disks"; } # $1 name of the file system, $2 a directory of it
# A file is the same one under a new name, so it is known by its number, time and size. The objects of the mirror have a test of their own (deploy-root-killed).
power_files() { # $1 directory: "<number> <time> <size> <name>" of each file
  (cd "$1" && if [ "$(uname -s)" = Darwin ]; then find . -name mirror.git -prune -o -type f -exec stat -f '%i %m %z %N' {} +; else find . -name mirror.git -prune -o -type f -exec stat -c '%i %Y %s %n' {} +; fi)
}
power_keep() { # $1 name: what is there now is on the disk
  local name directory number=0
  rm -rf "${power:?}/disk-${1:?}"; mkdir "$power/disk-$1"; : > "$power/files-$1"
  while read -r name directory; do
    [ "$name" = "$1" ] || continue
    number=$((number + 1)); [ ! -d "$directory" ] || { cp -Rp "$directory" "$power/disk-$1/$number"; power_files "$directory" | cut -d' ' -f1-3 >> "$power/files-$1"; }
  done < "$power/disks"
}
power_start() { # everything is on the disk, and the disk takes everything
  local name
  rm -rf "${power:?}/moments" "${power:?}/refuses"; mkdir "$power/moments"
  for name in $(cut -d' ' -f1 "$power/disks" | sort -u); do power_keep "$name"; done
}
power_moment() { # $1 what the step was. One directory for each file system and kind, but each different state only once.
  local fails kind to name directory number facts seen now step
  until mkdir "$power/busy" 2>/dev/null; do sleep 0.05; done
  step=$(($(cat "$power/steps") + 1)); echo "$step" > "$power/steps"
  for fails in $(cut -d' ' -f1 "$power/disks" | sort -u); do for kind in lost emptied; do
    to=$power/moments/$(printf '%03d' "$step").$fails.$kind; mkdir "$to"; number=0; seen=0
    while read -r name directory; do
      number=$((number + 1)); [ "$name" != "$fails" ] || seen=$((seen + 1))
      if [ "$name.$kind" = "$fails.lost" ]; then [ ! -d "$power/disk-$fails/$seen" ] || cp -Rp "$power/disk-$fails/$seen" "$to/$number"
      elif [ -d "$directory" ]; then
        cp -Rp "$directory" "$to/$number"
        [ "$name" = "$fails" ] || continue
        while IFS= read -r facts; do
          name=${facts#* * * }; grep -Fxq "${facts%" $name"}" "$power/files-$fails" || { chmod u+w "$to/$number/$name"; : > "$to/$number/$name"; }
        done < <(power_files "$directory")
      fi
    done < "$power/disks"
    mkdir "$to/more"; for name in $(cat "$power/more"); do [ ! -e "$name" ] || cp -p "$name" "$to/more/"; done
    now=$({ cd "$to" && find . -name mirror.git -prune -o -type f -exec cksum {} + | LC_ALL=C sort; find . -name mirror.git -prune -o -exec ls -ld {} + | awk '{ print $1, $9, $10, $11 }' | LC_ALL=C sort; } | cksum)
    if grep -Fxq "$now" "$power/seen"; then rm -rf "${to:?}"; else printf '%s\n' "$now" >> "$power/seen"; printf '%s\n' "$1" > "$to/step"; fi
  done; done
  rmdir "$power/busy"
}
power_goes_on() { # $1 a directory of power_moment: the server starts again in this state
  local name directory number=0
  while read -r name directory; do
    number=$((number + 1)); rm -rf "${directory:?}"; [ ! -d "$1/$number" ] || cp -Rp "$1/$number" "$directory"
  done < "$power/disks"
  for name in $(cat "$power/more"); do rm -f "$name"; done
  directory=$(head -n 1 "$power/more"); for name in "$1"/more/*; do [ ! -e "$name" ] || cp -p "$name" "${directory%/*}/"; done
}
power_story() { # $1 name, $2 what puts everything back, $3 what is started, $4 what is asked in each state: it prints what is wrong
  local moment wrong gaps='' steps states=0
  "$2"; power_start; echo 0 > "$power/steps"; : > "$power/seen"; : > "$power/looks"; "$3"; rm -f "$power/looks"
  steps=$(cat "$power/steps")
  for moment in "$power"/moments/*; do
    [ -d "$moment" ] || continue
    states=$((states + 1)); power_goes_on "$moment"
    wrong=$("$4"); [ -z "$wrong" ] || gaps="$gaps"$'\n'"       [${moment##*/}, after $(sed "s|$T_DIR|…|g" "$moment/step" | cut -c1-90): $(printf '%s' "$wrong" | tr '\n' ';')]"
  done
  [ -z "$gaps" ] && [ "$steps" -gt 8 ] && [ "$states" -gt 8 ] && pass "$1, power failure after each of $steps steps: $states different states" || fail "$1, power failure after each of $steps steps: $states different states" "$gaps"
}
# The stand-in; "$power/refuses" makes it fail for the paths that it names, one pattern in the file. It copies only while a story looks, or while there is a file "$power/copies".
mkdir -p "$T_DIR/stubs"
{ printf 'PATH=/usr/bin:/bin:/usr/sbin:/sbin\nT_DIR=%q\npower=%q\n' "$T_DIR" "$power"; declare -f power_files power_keep power_moment; } > "$power/lib"
{ printf '#!/bin/bash\n. %q\n' "$power/lib"; cat <<'STUB'; } > "$T_DIR/stubs/sync"
if [ "$#" = 0 ]; then [ ! -e "$power/looks" ] || for name in $(cut -d' ' -f1 "$power/disks" | sort -u); do power_keep "$name"; done; exit 0; fi # all file systems
[ "$1" != -f ] || shift
[ ! -s "$power/refuses" ] || case "$1" in $(cat "$power/refuses")) echo "sync: error syncing '$1': Input/output error" >&2; exit 1 ;; esac
[ -e "$1" ] || { echo "sync: error opening '$1'" >&2; exit 1; }
[ -e "$power/looks" ] || [ -e "$power/copies" ] || exit 0
found=''
while read -r name directory; do case "$1/" in "$directory"/*) found=$name ;; esac; done < "$power/disks"
[ -z "$found" ] || power_keep "$found"
STUB
chmod +x "$T_DIR/stubs/sync"
