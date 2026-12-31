# shellcheck shell=bash
# "Nothing in a storage is ever followed" (#2284), observed: at every step of a backup or a restore an entry of the storage is exchanged for a link
# to a copy outside, with the same names and regular files in it. A script that follows the link finds everything it looks for, so only the
# access time gives it away. A step is a call of a tool, here and in the container. Sourced after lib.sh by storage-swap-backup and -restore.
accessed() { perl -MFile::Find -e 'find({no_chdir => 1, wanted => sub { my @s = lstat; print "$_\n" if $s[8] != 1577836800 }}, @ARGV)' "$1"; } # entries read since quiet()
quiet() { perl -MFile::Find -e 'my @all; find({no_chdir => 1, wanted => sub { push @all, $_ }}, @ARGV); utime 1577836800, 1609459200, $_ for reverse @all' "$1"; }
records_access() { # $1 folder: does this file system note that a file was read and a folder was listed?
  mkdir -p "$1/probe/folder" && echo x > "$1/probe/file" && : > "$1/probe/folder/entry"; quiet "$1/probe"
  [ -z "$(accessed "$1/probe")" ] || return 1
  quiet "$1/probe" # looking is an access as well
  cat "$1/probe/file" > /dev/null && ls "$1/probe/folder" > /dev/null && [ "$(accessed "$1/probe" | wc -l | tr -d ' ')" = 2 ]
}
# What lies outside is in the memory, if there is such a folder: an overlay, the root of a container, sometimes notes the access of the test
# itself later.
OBJ_OUT=$T_DIR/outside
if [ -d /dev/shm ] && [ -w /dev/shm ]; then
  OBJ_OUT=$(mktemp -d /dev/shm/basic-test.XXXXXX)/outside; trap 'rm -rf "$T_DIR" "${OBJ_OUT%/outside}"' EXIT
fi
records_access "${OBJ_OUT%/outside}" || { fail 'no file system here records an access'; finish; }
pass 'control: the file system records that a file was read and a folder was listed'
. "$T_ROOT/bin/tests/fixtures/storage-objects.sh"

# Every tool that touches the storage counts, or lets time pass, and at the wanted step the exchange happens before it starts. What works on the
# files of the run itself (checksums, list, manifest) is no step: an exchange there is the same as one before the next step.
cat > "$OBJ/step" <<'SH'
#!/bin/bash
case "$*" in
  *media-lock.php*) echo 'media lock' ;;
  *mail-lock.php*) echo 'mail lock' ;;
  'docker '*'cd -P '*|'docker '*' bin/console '*) echo 'command in the container' ;;
  'docker '*) echo wait ;; # the database, the settings, the state of a container: it only takes time
  *) echo "$1" ;;
esac >> "$OBJ/steps"
[ "${SWAP_AT:-0}" != 0 ] && [ "$(wc -l < "$OBJ/steps" | tr -d ' ')" -ge "$SWAP_AT" ] && mkdir "$OBJ/swapped" 2>/dev/null || exit 0
mkdir -p "$(dirname "$SWAP_PATH")"; "$OBJ_RM" -rf "$SWAP_PATH"; ln -s "$SWAP_TO" "$SWAP_PATH"
SH
OBJ_RM=$(command -v rm); export OBJ_RM
chmod +x "$OBJ/step"
for tool in tar find ln php docker; do
  if [ -f "$OBJ/stubs/$tool" ]; then mv "$OBJ/stubs/$tool" "$OBJ/stubs/$tool.real"; real="$OBJ/stubs/$tool.real"; else real=$(command -v "$tool") || continue; fi
  printf '#!/bin/bash\nPATH=/usr/bin:/bin "$OBJ/step" %s "$@"\nexec %q "$@"\n' "$tool" "$real" > "$OBJ/stubs/$tool"
  chmod +x "$OBJ/stubs/$tool"
done
unset -f sha 2>/dev/null || true
swap_reset() { # $1: live or target
  PATH=$plain reset "$1"
  mkdir -p "$OBJ_OUT/mirror"; PATH=$plain cp -Rp "$OBJ/template/." "$OBJ_OUT/mirror/"
  (cd -P "$OBJ_OUT/mirror" && PATH=$plain find . -type f) | while IFS= read -r file; do echo "outside $file" > "$OBJ_OUT/mirror/$file"; done
  before=$(PATH=$plain outside; cd -P "$OBJ_OUT/mirror" && PATH=$plain find . -exec ls -ld {} + | awk '{print $1, $5, $NF}')
  : > "$OBJ/steps"; PATH=$plain rm -rf "$OBJ/swapped"
  quiet "$OBJ_OUT"
}
unchanged() { [ "$(PATH=$plain outside; cd -P "$OBJ_OUT/mirror" && PATH=$plain find . -exec ls -ld {} + | awk '{print $1, $5, $NF}')" = "$before" ]; }
# An exchange while the script waits is the same as one before the next step that touches the storage. The last step stands for the end.
chosen_steps() { awk '$0 != "wait" { print NR } END { print NR }' "$OBJ/steps" | sort -nu; }

# swap_table <backup|restore> <place…>: every place at every chosen step. <place>@<step>: only from that step on, because a backup takes the root of
# a storage behind a link, the layout of a release, and resolves it right before it asks for the lock of this storage.
swap_table() {
  local what=$1 base steps step place gaps cases read_outside kind first; shift
  [ "$what" = backup ] && { base=$OBJ/live kind=live; } || { base=$OBJ/target/var kind=target; }
  swap_reset "$kind"; "$what"
  steps=$(chosen_steps) read_outside=$(accessed "$OBJ_OUT"); cp "$OBJ/steps" "$OBJ/all-steps"
  assert_rc 0 "control: the $what succeeds when nothing is exchanged"
  assert_eq '' "$read_outside" 'control: it reads nothing outside'
  [ "$(printf '%s\n' "$steps" | wc -l)" -ge 10 ] && pass "$(printf '%s\n' "$steps" | wc -l | tr -d ' ') of $(wc -l < "$OBJ/all-steps" | tr -d ' ') steps count" || fail 'too few steps' "$steps"
  for place in "$@"; do
    gaps='' cases=0 first=0
    case "$place" in *@*) first=$(grep -nFx "${place#*@}" "$OBJ/all-steps" | command head -n 1 | cut -d: -f1); place=${place%@*} ;; esac
    for step in $steps; do
      [ "$step" -ge "${first:-999}" ] || continue
      swap_reset "$kind"; cases=$((cases + 1))
      export SWAP_AT=$step SWAP_PATH="$base/$place" SWAP_TO="$OBJ_OUT/mirror/$place"
      "$what"
      unset SWAP_AT SWAP_PATH SWAP_TO
      read_outside=$(accessed "$OBJ_OUT")
      step="$step ($(sed -n "${step}p" "$OBJ/all-steps"))"
      [ -z "$read_outside" ] || gaps="$gaps [step $step: read $(printf '%s\n' "$read_outside" | sed "s|$OBJ_OUT/||" | tr '\n' ' ')]"
      unchanged || gaps="$gaps [step $step: the outside changed]"
      [ "$T_RC" != 142 ] || gaps="$gaps [step $step: it hangs]"
      if [ "$what" = backup ] && [ -n "$(PATH=$plain published)" ]; then
        ! (PATH=$plain; tar -xzOf "$(published)" | LC_ALL=C grep -a '^outside ' > /dev/null) || gaps="$gaps [step $step: the archive holds something from outside]"
        [ "$(PATH=$plain; tar -tvzf "$(published)" | cut -c1 | sort -u | tr -d '\n')" = '-d' ] || gaps="$gaps [step $step: a restore would refuse the archive]"
      fi
    done
    [ "$cases" -ge 8 ] || gaps="$gaps [only $cases cases]"
    [ -z "$gaps" ] && pass "$what: $place is exchanged at $cases steps, and nothing outside is read or changed" || fail "$what: $place" "$gaps"
  done
}
