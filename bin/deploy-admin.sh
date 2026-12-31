#!/bin/bash -p
# What an administrator does with a stack by hand (#2095): run as root in a terminal on the host. Installed next to deploy-root.sh, never named in a
# sudo rule of a deployment account. The stack comes from /etc/<installation>/<account>/<environment>.conf.
#   deploy-admin.sh <stack> restore <backup>                         returns to a verified deployment backup
#   deploy-admin.sh <dev|stage|prod> <stack> status
#   deploy-admin.sh <dev|stage|prod> <stack> again                    repeats the deployment of the running release: after a change of the .env, after the
#                                                                     backup of a failed migration was put back, or as a repair: its files come anew
#                                                                     from the mirror before anything of them runs
#   deploy-admin.sh <dev|stage|prod> <stack> back [--without-backup]  returns to a release that is still here (docs/cd.md)
#   deploy-admin.sh <dev|stage|prod> <stack> adopt <directory>        moves a stack of an older set-up to its place (docs/deploy-host-setup.md), or gives
#                                                                     it to root where it lies when it is there already
# Every change is explained and asks for one word first. Exit 2: refused, nothing was changed; else the result of the deployment.
# shellcheck disable=SC1091,SC2154
set +x
set -eu -o pipefail
set -f
umask 077
export LC_ALL=C
self_dir=$(cd "${0%/*}" && pwd -P)
CONFIG_ROOT=/etc/${self_dir##*/}
STATE_ROOT=/var/lib/${self_dir##*/}
REQUIRED_UID=0
STACK_OWNER=root:root
SAFE_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
refuse() { echo "deploy-admin: refused: $1" >&2; exit 2; }
fail() { echo "deploy-admin: $1" >&2; exit 1; }
if [ "${1-}" != --restarted ]; then
  cd /
  exec /usr/bin/env -i PATH="$SAFE_PATH" HOME="$self_dir/home" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 \
    DOCKER_CONFIG="$STATE_ROOT/docker" "$BASH" -p "$self_dir/${0##*/}" --restarted "$@"
fi
shift
. "$self_dir/lib/deploy-alphabets.sh"
. "$self_dir/lib/deploy-target.sh"
. "$self_dir/lib/env-value.sh"
. "$self_dir/lib/fs-probe.sh"
. "$self_dir/lib/deploy-root-config.sh"
clean_start 1 || refuse 'call it without --restarted'
usage='usage: deploy-admin.sh <stack> restore <backup> or deploy-admin.sh <dev|stage|prod> <stack> status | again | back [--without-backup] | adopt <former directory>'
[ "$(id -u)" -eq "$REQUIRED_UID" ] || refuse 'this command runs as root'
[ $# -ge 3 ] || refuse "$usage"
if [ "$2" = restore ] && [ "$#" = 3 ]; then
  stack=$1
  [[ "$stack" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ ]] || refuse "$usage"
  configs=$(find "$CONFIG_ROOT" -mindepth 2 -maxdepth 2 -name '*.conf') || fail 'cannot list configurations'
  environment=''
  for file in $configs; do
    has -Fx "STACK=$stack" "$file" || continue
    [ -z "$environment" ] || refuse 'multiple configurations name this stack'
    environment=${file##*/}; environment=${environment%.conf}
  done
  set -- "$environment" "$stack" restore "$3"
fi
environment=$1; stack=$2; action=$3; shift 3
case "$environment" in dev|stage|prod) ;; *) refuse "$usage" ;; esac
case "$action:$#" in status:0|again:0|back:0|adopt:1|restore:1) ;; back:1) [ "$1" = --without-backup ] || refuse "$usage" ;; *) refuse "$usage" ;; esac
chain_trusted "$self_dir" && chain_trusted "$self_dir/home" || refuse 'the installation is not owned by root or can be written by others'
config_of_stack "$environment" "$stack"
state=$STATE_ROOT/$cfg_stack
note=$cfg_base/.deploy-maintenance

confirm() { # $1 the word to type
  local answer=''
  [ -n "$1" ] || fail 'the word to type is unknown, so nobody can agree; nothing was changed'
  printf 'Type %s to go on, anything else stops: ' "$1"
  IFS= read -r answer || true
  [ "$answer" = "$1" ] || { echo; echo 'Stopped, nothing was changed.'; exit 2; }
}
version_of() { # $1 commit: the version it ran with here
  local version
  version=$(note_line "$(release_files "$1")/.deploy-version") && deploy_version_ok "$version" && printf '%s\n' "$version"
}
describe() { # $1 commit
  printf '%-16s made %s  %s\n' "$(version_of "$1" || echo '(never ran here)')" \
    "$(git -C "$state/mirror.git" show -s --format=%cd --date=format:'%Y-%m-%d %H:%M' "$1" 2>/dev/null || echo '(unknown)       ')" "$1"
}
ways_back() { # the commits an administrator can return to, newest first: created by deploy-root.sh, have run here, do not run now
  local name names
  names=$(ls -tA "$cfg_base/releases") || fail "cannot list $cfg_base/releases"
  for name in $names; do
    # An interrupted exchange has left the release beside its place.
    case "$name" in .*.old) name=${name#.}; name=${name%.old}; ! there "$cfg_base/releases/$name" || continue ;; esac
    deploy_commit_ok "$name" && [ "$name" != "$running" ] && release_recorded "$name" "$(release_files "$name")" && version_of "$name" >/dev/null && printf '%s\n' "$name"
  done || true
}
whole() { local value; for value in "$@"; do case "$value" in ''|*[!0-9]*) return 1 ;; esac; done; } # bash runs a command that stands in a "number"
record() { printf '%s\n' "$1 $2" > "$state/deployed"; } # $1 commit, $2 version
ended() { # $1 commit, $2 result of the deployment: goes on only when the release runs
  [ "$2" -eq 0 ] || exit "$2"
  [ "$(readlink "$cfg_base/current")" = "$cfg_base/releases/$1" ] || fail "the deployment ended without an error, but $cfg_base/current does not name $1; look at its log"
}
closed_since() { closed_note "$note" "$1"; } # $1 release, backup or migration
note_is_over() { # $1 the migrations of the note: the running release knows all of them, so it was killed in its last lines; the next command removes the note
  local name files database
  [ -n "$1" ] && files=$(release_files "$running") && database=$(stack_env DB) || return 1
  for name in $1; do migration_known "$files" "${database:-mariadb}" "$name" || return 1; done
}
# The archives lie in the data volume, so the php container is asked. Prints number, size and free space in KiB, and "gone" when the archive $1 is
# missing; fails when the container does not answer, because that proves nothing.
backups_here() {
  docker exec "${cfg_stack}_php" sh -c '
    count=0; size=0
    cd /var/www/html/backend/var/data || exit 1
    if [ -d backups ]; then
      cd backups || exit 1; [ -r . ] || exit 1
      for file in "$1"-backup-*.tar.gz; do
        [ -f "$file" ] || continue
        kib=$(du -k "$file") || exit 1
        count=$((count + 1)); size=$((size + ${kib%%[!0-9]*}))
      done
    fi
    free=$(df -Pk . | awk "NR == 2 { print \$4 }"); echo "$count $size $free"
    [ -z "$2" ] || [ -f "$2" ] || echo gone' sh "$cfg_stack" "${1-}" 2>/dev/null
}

if [ "$action" = adopt ]; then
  former=${1%/}
  case "$former" in /*) ;; *) refuse 'the former directory must be absolute' ;; esac
  case "$former" in *[!a-zA-Z0-9/_.-]*|*/../*|*/..|*//*) refuse 'the former directory has characters that this script does not take' ;; esac
  # A tool that is missing must not show only when the site is down (PATH of the configuration).
  empty() { # $1 directory: listed, and nothing lies in it
    local all
    all=$(ls -A "$1") || fail "cannot list $1"
    [ -z "$all" ]
  }
  # Everything in the directory came from somebody else, and root is about to change it. So the whole tree is looked at before the first change, and
  # once more when only root can get in. What this script writes there gets a new name; an existing one is never written through.
  only_the_stack() { # $1 directory, $2 what is true when it stops here, $3 exit code
    local found marker=''
    found=$(stack_foreign "$1") || fail "cannot look at everything in $1; $2"
    # The marker of a finished copy is made in the copy. In the former directory somebody else has put it there.
    if [ "$1" = "$former" ] && { [ -L "$1/.adopted-from" ] || there "$1/.adopted-from"; }; then marker='./.adopted-from (not made by this script)'; fi
    found=$found${found:+${marker:+$'\n'}}$marker
    [ -n "$found" ] || return 0
    echo "deploy-admin: in $1 lies what root must not change, because it can lead to files outside of it:" >&2
    printf '%s\n' "$found" | sed -n -e '1,20s/^/  /p' -e '21s/.*/  .../p' >&2
    echo "deploy-admin: $2. Move it out of the directory and type the same command again" >&2
    exit "$3"
  }
  # The stack may have been here before. What was written down then says nothing about files that have been in other hands since: every release is made anew
  # from the repository, and the next job deploys.
  forget_releases() {
    find "$state/releases" -mindepth 1 -maxdepth 1 -type f -exec rm -f {} + && write_note "$state/deployed" '' || fail "cannot write to the disk below $state; nothing was changed"
  }
  # The door first: after that nobody but root reaches a name in the directory, and the second look is still true when the changes come.
  give_to_root() { # $1 what is true when it stops here
    [ -d "$cfg_base" ] && [ ! -L "$cfg_base" ] || fail "$cfg_base is not a directory any more; $1"
    chown -h "$STACK_OWNER" "$cfg_base"; chmod 750 "$cfg_base"
    only_the_stack "$cfg_base" "$1" 1
    find "$cfg_base" -mindepth 1 -maxdepth 1 ! -name docker-data -exec chown -Rh "$STACK_OWNER" {} +
    # An account whose group may write has left files that others can write to.
    find "$cfg_base" -mindepth 1 -maxdepth 1 ! -name docker-data ! -type l -exec chmod go-w {} +
    if [ -d "$cfg_base/docker-data" ]; then chown -h "$STACK_OWNER" "$cfg_base/docker-data"; chmod 755 "$cfg_base/docker-data"; fi
    chmod 600 "$cfg_base/.env"; chmod 755 "$cfg_base/releases"
    ! there "$cfg_base/logs" || chmod 700 "$cfg_base/logs"
  }
  # The copy lies beside its place, where something of somebody else can have this name. .part-of names the former directory that it is made for: it comes
  # first and goes last. Without it only an empty directory counts as left by this script.
  part_is_ours() {
    local rest
    own_place "${copy%/*}" "${copy##*/}" d private 2>/dev/null && own_place "$copy" .part-of f 2>/dev/null || return 1
    [ "$(note_line "$copy/.part-of")" != "$former" ] || return 0
    [ ! -s "$copy/.part-of" ] && rest=$(find "$copy" -mindepth 1 -maxdepth 1 ! -name .part-of) && [ -z "$rest" ]
  }
  write_new() { (set -C; printf '%s\n' "$2" > "$1"); } # $1 file that must not exist yet, $2 its text
  remove_marked() { # $1 directory, $2 its mark: the mark goes last, so that what a kill or a power failure leaves is still known
    find "${1:?}" -mindepth 1 -maxdepth 1 ! -name "$2" -exec rm -rf {} + && on_disk "$1" && rm -rf "${1:?}"
  }
  for name in chmod chown cp df docker du find flock ln ls mktemp mv readlink rm rmdir sed stat sync; do command -v "$name" >/dev/null || refuse "$name is not in the PATH of the configuration"; done
  chain_trusted "${cfg_base%/*}" || refuse "${cfg_base%/*} is not owned by root or can be written by others"
  # No request of the key works on the stack while it moves, and everything below is read when the last one has ended.
  stack_lock
  # Interrupted: go on from there. The new place is complete as soon as it has its name, because a copy gets it only at its end; "current" names the
  # former place until everything is done. What can still be left of the former directory then is its own removal.
  # .adopted-from in the copy says that it is complete and on the disk; .moved-to in the former directory says that its removal has begun. From then on
  # it is not complete any more: nothing is ever copied from it, and no copy is removed for it.
  place=$former; copy=$cfg_base.part; copied=$cfg_base/.adopted-from; leaves=$former/.moved-to
  if [ "$former" != "$cfg_base" ] && [ -d "$cfg_base" ] && [ ! -L "$cfg_base" ]; then
    case "$(readlink "$cfg_base/current" 2>/dev/null)" in
      "$former/releases/"*) if [ ! -L "$former" ] && ! there "$former"; then place=$cfg_base
        elif own_place "$cfg_base" .adopted-from f && [ "$(note_line "$copied")" = "$former" ]; then place=$cfg_base; fi ;;
      "$cfg_base/releases/"*)
        if ! there "$former" || empty "$former"; then
          rm -f "$copied"
          echo "The stack is complete in $cfg_base and $former is gone: nothing is left to do. Start the deployment job."; exit 0
        fi ;;
    esac
  fi
  if [ "$place" = "$former" ] && [ "$former" != "$cfg_base" ] && { [ -L "$leaves" ] || there "$leaves"; }; then
    # The new name of the copy got lost. It lies where it was made, and it is the only complete one.
    [ ! -L "$copy/stack" ] && own_place "$copy/stack" .adopted-from f && [ "$(note_line "$copy/stack/.adopted-from")" = "$former" ] ||
      fail "the removal of $former has begun ($leaves), so it is not complete any more, and neither $cfg_base nor $copy holds a complete copy. Nothing was changed. Do not remove any of them; look where media and mail are"
    place=$copy/stack
  fi
  [ -d "$place" ] && [ ! -L "$place" ] || refuse "$former is not a directory"
  # A deployment of the older set-up holds a lock of its own, and it can end in this moment: what the stack is counts from here on. Opened only to be
  # read: it is a file of the former owner.
  if there "$place/tmp/deploy.lock" && [ -f "$place/tmp/deploy.lock" ] && [ ! -L "$place/tmp/deploy.lock" ]; then
    exec 6< "$place/tmp/deploy.lock"
    flock -w 60 6 || fail 'a deployment of the older set-up is still running; nothing was changed'
  fi
  [ "$place" = "$cfg_base" ] || ! there "$cfg_base" || empty "$cfg_base" || refuse "$cfg_base exists and is not empty"
  [ -f "$place/.env" ] && [ ! -L "$place/.env" ] && [ "$(stack_env APP_NAME "$place/.env")" = "$cfg_stack" ] || refuse "$place/.env is missing or belongs to another stack"
  commit=$(readlink "$place/current" 2>/dev/null) || refuse "$place/current is not a link to a release"
  [ "$commit" = "$former/releases/${commit##*/}" ] && commit=${commit##*/} && deploy_commit_ok "$commit" && [ -d "$place/releases/$commit" ] || refuse "$place/current is not a link to a release"
  # The probe below has two names for a moment. One of a run that was killed then is no foreign file.
  if [ -L "$cfg_base.probe" ] || there "$cfg_base.probe"; then
    [ ! -L "$cfg_base.probe" ] && [ -f "$cfg_base.probe" ] && [ ! -s "$cfg_base.probe" ] || refuse "$cfg_base.probe is in the way, and it is not from this script, whose own is an empty file. Move it away"
    rm -f "${cfg_base:?}.probe"
  fi
  if [ "$place" = "$former" ]; then only_the_stack "$place" 'nothing was changed' 2
  else only_the_stack "$place" 'the move is not finished and the site is stopped; nothing is lost' 1; fi
  if [ "$former" = "$cfg_base" ]; then
    echo "Stack $cfg_stack already lies in its place, $cfg_base. The directory and everything in it but docker-data gets the owner $STACK_OWNER. The site keeps running."
    confirm "$cfg_stack"
    outlive_caller
    forget_releases
    give_to_root 'only the directory itself has changed its owner'
    stack_check
    echo "Done. Start the deployment job for $commit (the last commit of this environment) now."
    exit 0
  fi
  if [ "$place" = "$former" ] && { [ -L "$copy" ] || there "$copy"; }; then
    part_is_ours || refuse "$copy is in the way, and it is not the copy of a move from $former: it has no file .part-of that names this directory. Look what it is and move it away"
  fi
  # The two data volumes hold the former place as an absolute path. They are only names for a folder: the files move with the directory, and the
  # next deployment creates the names again. That is true only if the volume really is such a name and the files are really there.
  volumes=''
  existing=$(docker volume ls --format '{{.Name}}') || fail 'cannot list the volumes; nothing was changed'
  for name in media:MEDIA_VOLUME_PATH mail:MAIL_VOLUME_PATH; do
    volume=${cfg_stack}_${name%%:*}
    named=$(stack_env "${name#*:}" "$place/.env") || exit 1
    case "$named" in "$former"/*) refuse "${name#*:} in the .env names the former directory; write it relative, for example ./docker-data/${name%%:*}, and start again" ;; esac
    # Not with a pipe into grep -q: that ends at the first hit, printf then fails, and with pipefail the volume would count as missing.
    case $'\n'"$existing"$'\n' in *$'\n'"$volume"$'\n'*) ;; *) echo "The stack has no volume $volume here."; continue ;; esac
    device=$(docker volume inspect --format '{{with .Options}}{{.device}}{{end}}' "$volume") || fail "cannot read the volume $volume; nothing was changed"
    case "$device" in "$former"/*) ;; *) echo "The volume $volume does not point into $former; it stays as it is."; continue ;; esac
    folder=$place${device#"$former"}
    [ -d "$folder" ] && ! empty "$folder" || refuse "the volume $volume names $device, and that folder is missing or empty. Find out where the files are first"
    volumes="$volumes $volume"
  done
  # A mount point in it moves along, but only until the next start of this host. Then its files are at the former path again, and the new place is empty.
  if [ "$place" = "$former" ] && there /proc/self/mountinfo; then
    mounts=$(awk -v former="$former/" 'index($5, former) == 1 { print $5 }' /proc/self/mountinfo) || fail 'cannot read what is mounted; nothing was changed'
    [ -z "$mounts" ] || refuse "${mounts%%$'\n'*} is a disk or folder of its own that is mounted there. Mount it outside the stack directory first, name that place in the .env (MEDIA_VOLUME_PATH, MAIL_VOLUME_PATH), deploy once, and start again"
  fi
  # A directory can only get another name inside one file system. Otherwise it is copied, and the copy needs room before the site goes down.
  other_file_system=0
  if [ "$place" = "$former" ]; then
    probe=$(mktemp "$former/.adopt.XXXXXX") || fail "cannot write in $former; nothing was changed"
    ln "$probe" "$cfg_base.probe" 2>/dev/null || other_file_system=1
    rm -f "$probe" "$cfg_base.probe"
  fi
  if [ "$other_file_system" = 1 ]; then
    needed=$(du -sk "$former" | cut -f1) && free=$(df -Pk "${cfg_base%/*}" | awk 'NR == 2 { print $4 }') && whole "$needed" "$free" ||
      fail 'cannot read how much space the copy needs; nothing was changed'
    # What an interrupted copy left there goes away first.
    if there "$copy"; then left=$(du -sk "$copy" | cut -f1) && whole "$left" || fail "cannot read the size of $copy; nothing was changed"; free=$((free + left)); fi
    [ "$free" -ge $((needed + needed / 20 + 102400)) ] ||
      refuse "$cfg_base is on another file system, and that has $((free / 1024)) MiB free for a copy of $((needed / 1024)) MiB"
    echo "$cfg_base is on another file system: the stack is copied and the former directory is removed after that."
  fi
  echo "Stack $cfg_stack moves from $former to $cfg_base."
  echo "The site is down from now until the next deployment has finished. The files under docker-data move along ($(du -sh "$place" 2>/dev/null | cut -f1)), the database volume is not touched."
  echo "Have a copy of the last backup outside this host before you go on."
  # "down" ends without an error when it finds nothing to stop. A site under another project name or in another Docker would go on writing.
  runs=$(awake "$cfg_stack") || fail 'nothing was changed'
  [ -n "$runs" ] || echo "NOTHING OF $cfg_stack RUNS in the Docker of root. That is right if an earlier call has stopped the site. If the site still answers, it runs elsewhere and what it writes during the move is lost: stop it first. You are asked for the word \"stopped\" as well."
  confirm "$cfg_stack"
  [ -n "$runs" ] || confirm stopped
  outlive_caller
  forget_releases
  # From here on a tool that fails ends the script with its own words. The person at the terminal has to know what that means for the site.
  trap 'rc=$?; [ "$rc" = 0 ] || echo "deploy-admin: the move is not finished and the site is stopped; nothing is lost. Start the same command again when the cause is gone: it goes on from there" >&2; exit "$rc"' EXIT
  docker compose -p "$cfg_stack" down
  # A volume that is still mounted would lose its files when its name is removed.
  for volume in $volumes; do
    mount=$(docker volume inspect --format '{{.Mountpoint}}' "$volume")
    [ ! -r /proc/self/mountinfo ] || ! has -F " $mount " /proc/self/mountinfo || fail "the volume $volume is still mounted at $mount. The site is stopped, nothing was moved. Restart Docker and start again"
  done
  if [ "$place" = "$former" ]; then
    ! there "$cfg_base" || rmdir "$cfg_base"
    if [ "$other_file_system" = 1 ]; then
      # The copy grows in a directory that only root can enter, also while its files still have their former owner.
      if there "$copy"; then part_is_ours && remove_marked "$copy" .part-of || fail "cannot remove $copy; the site is stopped, $former is complete"; fi
      mkdir -m 700 "$copy"
      write_new "$copy/.part-of" "$former" && on_disk "$copy" || fail "cannot write in $copy; the site is stopped, $former is complete"
      cp -a "$former" "$copy/stack" || fail "the copy to $copy failed; the site is stopped, $former is complete. Start again when the cause is gone"
      [ -d "$copy/stack" ] && [ ! -L "$copy/stack" ] || fail "$former is not a directory any more; the site is stopped, nothing else was changed"
      only_the_stack "$copy/stack" "the site is stopped, $former is complete" 1
      chown -h "$STACK_OWNER" "$copy/stack"; chmod 750 "$copy/stack"
      on_disk "$copy" && write_new "$copy/stack/.adopted-from" "$former" || fail "the copy cannot be written to the disk; the site is stopped, $former is complete"
      place=$copy/stack
    else give_name "$former" "$cfg_base" || fail "the new name cannot be written to the disk; the site is stopped, every file is there"; fi
  fi
  if [ "$place" = "$copy/stack" ]; then
    # The former directory holds the only other copy of media and mail: it goes after the new one is on the disk under its name.
    give_name "$copy/stack" "$cfg_base" || fail "the new name of the copy cannot be written to the disk; the site is stopped, nothing was removed"
    place=$cfg_base
  fi
  # Also for a repeated call, which finds the name and does not know whether it is on the disk.
  on_disk "${cfg_base%/*}" || fail "$cfg_base cannot be written to the disk; the site is stopped, nothing was removed"
  if [ -L "$copy" ] || there "$copy"; then
    if part_is_ours; then remove_marked "$copy" .part-of || fail "the stack is complete in $cfg_base, but $copy cannot be removed. Start again when the cause is gone"
    else echo "Notice: $copy stays, because nothing there says that it is the copy of this move. The stack is complete without it; look what it is" >&2; fi
  fi
  # Emptied if it cannot be removed, for example because it is a mount point.
  if there "$copied" && there "$former"; then
    there "$leaves" || write_new "$leaves" "$cfg_base"
    own_place "$former" .moved-to f && on_disk "$former" || fail "cannot write $leaves to the disk; the site is stopped, nothing was removed"
    remove_marked "$former" .moved-to || empty "$former" || fail "the stack is complete in $cfg_base, but $former cannot be removed. Start again when the cause is gone"
  fi
  # That it is gone as well, before "current" says that everything is done: nobody would clear away what comes back.
  if there "$copied" && [ -d "${former%/*}" ]; then on_disk "${former%/*}" || fail "the stack is complete in $cfg_base, but the disk does not take that $former is gone. Start again when the cause is gone"; fi
  give_to_root 'the site is stopped; nothing is lost'
  # shellcheck disable=SC2086
  [ -z "$volumes" ] || docker volume rm $volumes
  # Last: as long as the link names the former place, a repeated call goes on from here. A new link takes the place of the old one in one step, after the
  # new owner of everything is on the disk.
  [ "$(readlink "$cfg_base/current")" = "$former/releases/$commit" ] || fail "$cfg_base/current has changed meanwhile; the site is stopped, nothing is lost"
  rm -f "$cfg_base/current.next"
  ln -s "$cfg_base/releases/$commit" "$cfg_base/current.next"
  give_name "$cfg_base/current.next" "$cfg_base/current" || fail "the link $cfg_base/current cannot be written to the disk; the site is stopped, nothing is lost"
  rm -f "$copied"
  stack_check
  echo "Moved. The site is still down: start the deployment job for $commit (the last commit of this environment) now."
  exit 0
fi

# The status looks and takes no lock. Everything else reads what runs when the deployment that it has waited for is over.
[ "$action" = status ] || stack_lock
stack_check "$action"
stack_running
[ -n "$running" ] || refuse 'this stack has no running release'
if [ "$action" = status ]; then
  if there "$state/restoring"; then
    restore_dir=$(note_line "$state/restoring") || fail "cannot read $state/restoring"
    echo "Notice   unfinished recovery. Repeat deploy-admin.sh $cfg_stack restore ${restore_dir%.*}"
  fi
  printf 'Stack    %s (%s) in %s\nRuns     ' "$cfg_stack" "$environment" "$cfg_base"
  describe "$running"
  [ "$(note_line "$state/deployed")" = "$running $(version_of "$running")" ] || echo 'Notice   the last deployment did not reach its end; its log says why'
  left=$(left_releases "$running") || left='a release that cannot be read'
  [ -z "$left" ] || echo "Notice   an administrator went back from ${left//$'\n'/, }; the pipeline cannot bring it back"
  there "$cfg_base/releases/$running" || echo "Notice   a command was interrupted while it made the files of this release anew; again finishes it"
  closed=0; lost=''; started=''; ! there "$note" || closed=1
  [ "$closed" = 0 ] || { lost=$(closed_since backup) && started=$(closed_since migration); } || { lost=''; started=''; }
  if [ -n "$started" ] && note_is_over "$started"; then closed=0; lost=''; echo "Notice   $note is out of date, because the running release knows its migrations; the next deployment removes it"; fi
  if facts=$(backups_here "$lost") && read -r count size free <<< "$facts" && whole "$count" "$size" "${free:-}"; then
    printf 'Backups  %s, %s MiB together; %s MiB free\n' "$count" "$((size / 1024))" "$((free / 1024))"
  else
    facts=''; echo "Backups  unknown: the container ${cfg_stack}_php does not answer"
  fi
  if [ "$closed" = 1 ] && [ -z "$started" ]; then
    echo "CLOSED   visitors see the maintenance page, and nobody knows since which migration:"; note_help "$note" "$cfg_base/logs"
  elif [ "$closed" = 1 ]; then
    echo "CLOSED   visitors see the maintenance page: ${started//$'\n'/ } has started, and no release that knows it has passed its check"
    echo "         backup from before it: $lost"
    case "$facts" in *gone) echo '         THIS FILE IS GONE: look for a copy of it on another machine; without one only the first way out is left' ;; esac
    echo '         two ways out: docs/cd.md, "After a failed breaking migration"'
  fi
  workers=''
  if containers=$(docker ps -a --filter "label=com.docker.compose.project=$cfg_stack" --format '{{.Names}} {{.State}}'); then
    while IFS= read -r line; do case "$line" in *_worker\ *|*_media-worker\ *) workers="$workers${workers:+$'\n'}$line" ;; esac; done <<< "$containers"
    printf 'Workers  %s\n' "${workers//$'\n'/, }"
  else echo 'Workers  unknown: Docker does not answer'; fi
  case "$workers" in *' exited'*|*' created'*) [ "$closed" = 1 ] || echo "Notice   a stopped worker lets mails and pictures wait: docker start $(printf '%s\n' "$workers" | cut -d' ' -f1 | tr '\n' ' ')" ;; esac
  echo 'Ways back:'
  ways_back | while IFS= read -r commit; do printf '         '; describe "$commit"; done
  exit 0
fi

if [ "$action" = restore ]; then
  archive=${1#/var/www/html/backend/var/data/backups/}
  [[ "$archive" =~ ^${cfg_stack}-backup-[0-9]{8}T[0-9]{6}Z-(mariadb|postgres|sqlite)[.]tar[.]gz$ ]] || refuse 'use the backup name from this stack'
  receipt=.restore-$archive
  own_place "$cfg_base" "$receipt" f && proof=$(note_line "$cfg_base/$receipt") &&
    read -r target script digest cutoff <<< "$proof" && deploy_commit_ok "$target" && deploy_commit_ok "$script" &&
    release_recorded "$target" && release_recorded "$script" && version=$(version_of "$target") &&
    [ -f "$cfg_base/releases/$script/bin/lib/deploy-restore.sh" ] ||
    refuse 'no trusted record or retained release for this backup. See docs/operations.md for manual recovery'
  if there "$state/restoring"; then
    [[ "$(note_line "$state/restoring")" = "$archive".?????? ]] || refuse "finish the backup named in $state/restoring first"
  fi
  # After confirmation the host empties tmp and the importer empties both stores. Neither may erase the other or the recovery copy.
  for store in MEDIA_VOLUME_PATH:media MAIL_VOLUME_PATH:mail; do
    directory=$(stack_env "${store%%:*}")
    directory=${directory:-./docker-data/${store#*:}}
    case "$directory" in /*) ;; *) directory=$cfg_base/$directory ;; esac
    directory=$(storage_root "$directory") || refuse "check the directory for ${store%%:*}"
    for protected in "$STATE_ROOT" "$CONFIG_ROOT" "$self_dir" "$cfg_base/tmp" "$cfg_base/releases" "$cfg_base/logs" "$cfg_base/caddy"; do
      case "$directory/" in "$protected"/*) refuse "${store%%:*} lies inside $protected" ;; esac
      case "$protected/" in "$directory"/*) refuse "${store%%:*} contains $protected" ;; esac
    done
    [ "$directory" != / ] || refuse "unsafe ${store%%:*}"
  done
  left=$(left_releases "$running")
  if ! contains "$running" "$target"; then left="$left${left:+$'\n'}$running"; fi
  outlive_caller
  trap : INT TERM
  RESTORE_PREFLIGHT=$(mktemp "$state/archive.XXXXXX")
  export RESTORE_PREFLIGHT
  export RESTORE_STATE="$state" RESTORE_NAME="$archive" RESTORE_DIGEST="$digest" RESTORE_CUTOFF="$cutoff" RESTORE_LEFT="$left"
  restore_stopped() {
    local rc=$?
    rm -f "$RESTORE_PREFLIGHT"
    if [ "$rc" = 2 ] && ! there "$state/restoring"; then
      echo 'Stopped, nothing was changed.' >&2
    else
      echo "Restore stopped. Correct the reported problem and repeat deploy-admin.sh $cfg_stack restore $archive. Keep any saved copy under $state." >&2
    fi
  }
  trap restore_stopped EXIT
  DEPLOY_ADMIN_ACTION=restore bash "$cfg_base/releases/$script/bin/deploy-host.sh" "$cfg_base" "$target" "$cfg_url" "$cfg_keep" "$version" "$cfg_env" \
    "$cfg_repository_url" "$cfg_stack" "$cfg_nginx" "$cfg_caddy" "$cfg_repository" verified
  ended "$target" 0
  record "$target" "$version"
  left_settle
  rm -f "$RESTORE_PREFLIGHT"
  newsletter_held=0
  recovery=$(note_line "$state/restoring")
  [[ "$recovery" = "$archive".?????? && "$recovery" != */* ]] || fail 'check the recovery directory'
  if there "$state/$recovery/work/newsletter-held"; then newsletter_held=1; fi
  if there "$state/$recovery/work/newsletter-off"; then newsletter_held=off; fi
  drop_note "$state/restoring"
  trap - EXIT
  echo "Restored $archive. $version ($target) serves again."
  if [ "$newsletter_held" = off ]; then
    echo 'Newsletter is off because this release cannot safely replay withdrawals. Reconcile later unsubscribes before switching Newsletter on in Modules.'
  elif [ "$newsletter_held" = 1 ]; then
    echo 'Only newsletter campaigns are on hold. Reconcile later unsubscribes before releasing the hold. See docs/operations.md.'
  fi
  exit 0
fi

result=0
if [ "$action" = again ]; then
  files=$(release_files "$running") && release_recorded "$running" "$files" || refuse 'the running release was not created by deploy-root.sh; deploy once with the present set-up'
  version=$(version_of "$running") || refuse 'the version of the running release is unknown; deploy it through the pipeline'
  git_mirror cat-file -e "$running^{commit}" 2>/dev/null ||
    refuse "the commit $running is not in the mirror any more, so the files of the release cannot be made anew. Deploy a release through the pipeline"
  started=''
  ! there "$note" || started=$(closed_since migration) || fail "$(note_help "$note" "$cfg_base/logs")"
  # An interrupted back can leave current pointing at an older release. Keep the page through all checks.
  script=$(script_for "$running") || script=$(script_for $(! there "$note" || closed_since release) $(ways_back)) ||
    refuse 'the running script cannot keep maintenance through public checks and no newer one is on this host. Deploy the next release through the pipeline'
  unknown=''; restored=''; database=$(stack_env DB)
  : "${database:=mariadb}"
  for name in $started; do migration_known "$files" "$database" "$name" || unknown="$unknown $name"; done
  if [ -n "$unknown" ]; then
    backup=$(closed_since backup) || fail "$(note_help "$note" "$cfg_base/logs")"
    backup=${backup##*/}
    echo "The site is closed:$unknown has started, and $version cannot work with it."
    echo "This starts $version again. It is right only if you have put back the backup from before that migration (docs/operations.md)."
    confirm "$backup"
    restored=DEPLOY_BACKUP_RESTORED=1
  else
    echo "This repeats the deployment of $version ($running) with the present .env: the files of the release from the mirror, backup, migrations, check."
    confirm "$version"
  fi
  stack_repair
  create_release "$running" "$version" anew
  # The note of the closed site stays until the deployment has succeeded: with it a failure keeps the site closed, and the backup is not pruned.
  host_script "$running" "$version" verified "$restored" "$script" || result=$?
  ended "$running" "$result"
  record "$running" "$version"
  drop_note "$note" || fail "$version runs, but the disk does not take that $note is gone. When the cause is gone, type the same command again"
  exit 0
fi

# ---- back ----
! there "$note" || { started=$(closed_since migration) && note_is_over "$started"; } || refuse 'a migration has started that no older release can work with. The two ways out: docs/cd.md, "After a failed breaking migration"'
choices=$(ways_back) || exit 1
[ -n "$choices" ] || refuse 'no other release is left on this host'
printf 'Now runs:  '; describe "$running"
echo 'You can return to:'
number=0
for commit in $choices; do number=$((number + 1)); printf '  %s)  ' "$number"; describe "$commit"; done
printf 'Number: '
IFS= read -r answer || true
case "$answer" in ''|*[!0-9]*|0*|????*) refuse 'no such number' ;; esac
target=$(printf '%s\n' $choices | sed -n "${answer}p")
[ -n "$target" ] || refuse 'no such number'
version=$(version_of "$target") || fail 'cannot read the version of that release; nothing was changed'
script=$(script_for "$running" "$target" $choices) ||
  refuse 'no retained script can keep maintenance through public checks. Deploy the next release through the pipeline'
echo
echo "$version starts again. The database and the contents stay as they are now, and no migration is taken back."
echo 'What people enter while the older release runs can be lost when you go forward again, because the newer release has already moved its data (docs/cd.md).'
[ $# -eq 0 ] || echo 'NO backup is made first, as you asked.'
confirm "$version"
for commit in "$running" "$target"; do
  if ! git_mirror cat-file -e "$commit^{commit}" 2>/dev/null; then echo "Notice: $commit is not in the mirror, so its list of breaking migrations is taken as it is here" >&2
  elif ! migrations_whole "$commit"; then
    refuse "the migrations of $commit are not the ones of the repository, so nobody knows whether this way back is possible; nothing was changed. The next deployment, or deploy-admin.sh ... again for the running release, makes the files anew"
  fi
done
stack_repair
# The key of the pipeline must not bring back what is left here, whatever happens to this script from now on. So it is written down first and settled
# afterwards. A way forward again leaves nothing: the key can only ask for what is newer.
if ! contains "$running" "$target"; then
  left=$(left_releases "$running") && left_write "$left${left:+$'\n'}$running" || fail 'cannot write down which release is left; nothing was started'
fi
host_script "$target" "$version" back "DEPLOY_BACK_WITHOUT_BACKUP=$#" "$script" || result=$?
left_settle || echo "deploy-admin: cannot settle $state/left. Until the next deployment the pipeline may refuse a release that it could bring" >&2
ended "$target" "$result"
record "$target" "$version"
