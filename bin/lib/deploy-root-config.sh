# shellcheck shell=bash
# shellcheck disable=SC2086
# The target of a deployment account (#2069, #2095): the configuration files of bin/deploy-root.sh, read as data (KEY=value lines, never
# sourced), accepted only from root. Sourced by the wrapper, which defines refuse and fail and has sourced fs-probe.sh; nothing here runs a value.

# The owners a configuration file and the directories above it may have (user ids, space separated). The tests add their own user.
TRUSTED_OWNER_UIDS='0'

# has <arguments of grep…> <file>: something in the file fits. A file that cannot be read is no file without it: that ends the script.
has() {
  local found=0
  grep -q "$@" || found=$?
  [ "$found" -le 1 ] || fail "cannot read ${!#}; nothing was changed"
  return "$found"
}

config_reset() {
  cfg_env=''; cfg_stack=''; cfg_base=''; cfg_url=''; cfg_repository_url=''; cfg_nginx=''; cfg_caddy=''; cfg_keep=''
  cfg_repository=''; cfg_credentials=''; cfg_path=''; cfg_shares_host=''
  cfg_seen=' '
}

# path_trusted <path> <type d|f>: owned by a trusted user, no write for group or others (a sticky directory of a trusted owner is
# the exception: nobody can replace what it holds), no ACL, not a link.
path_trusted() {
  local path=$1 listing owner
  local group_write other_write sticky
  [ ! -L "$path" ] || return 1
  case "$2" in d) [ -d "$path" ] || return 1 ;; f) [ -f "$path" ] || return 1 ;; esac
  listing=$(ls -ldn "$path")
  group_write=${listing:5:1}
  other_write=${listing:8:1}
  sticky=${listing:9:1}
  if [ "$group_write" != - ] || [ "$other_write" != - ]; then [ "$sticky" = t ] || return 1; fi
  [ "${listing:10:1}" != + ] || return 1
  set -- $listing
  owner=$3
  case " $TRUSTED_OWNER_UIDS " in *" $owner "*) return 0 ;; esac
  return 1
}

# path_exclusive <path> <type d|f>: path_trusted without the exception for a sticky directory: nobody but its owner can even add to it.
path_exclusive() {
  local listing
  path_trusted "$1" "$2" || return 1
  listing=$(ls -ldn "$1")
  [ "${listing:5:1}${listing:8:1}" = -- ]
}

# chain_trusted <directory>: the directory is its own real path (no link in it) and it and every directory above it up to / pass
# path_trusted, so nothing the account can write sits anywhere on the way.
chain_trusted() {
  local directory=$1 parent
  case "$directory" in /*) ;; *) return 1 ;; esac
  [ "$(cd "$directory" 2>/dev/null && pwd -P)" = "$directory" ] || return 1
  while :; do
    path_trusted "$directory" d || return 1
    [ "$directory" != / ] || return 0
    parent=${directory%/*}
    directory=${parent:-/}
  done
}

config_file_ok() {
  local file=$1
  case "$file" in /*) ;; *) return 1 ;; esac
  case "$file" in *[!a-zA-Z0-9/_.-]*|*/../*|*/..|*//*) return 1 ;; esac
  chain_trusted "${file%/*}" && path_trusted "$file" f
}

# path_list_ok <list>: a PATH value of absolute, non-empty directories without . or .. components, each one trusted as it really is.
path_list_ok() {
  local list=$1 element real
  [ -n "$list" ] || return 0
  case "$list" in :*|*:|*::*) return 1 ;; esac
  while [ -n "$list" ]; do
    element=${list%%:*}
    case "$list" in *:*) list=${list#*:} ;; *) list='' ;; esac
    case "$element" in /*) ;; *) return 1 ;; esac
    case "$element" in */./*|*/.|*/../*|*/..) return 1 ;; esac
    real=$(cd "$element" 2>/dev/null && pwd -P) || return 1
    chain_trusted "$real" || return 1
  done
}

config_assign() { # $1 key, $2 value
  case "$cfg_seen" in *" $1 "*) fail "configuration: $1 appears twice" ;; esac
  cfg_seen="$cfg_seen$1 "
  case "$1" in
    ENV) cfg_env=$2 ;;
    STACK) cfg_stack=$2 ;;
    BASE) cfg_base=$2 ;;
    URL) cfg_url=$2 ;;
    REPOSITORY_URL) cfg_repository_url=$2 ;;
    NGINX_PORT) cfg_nginx=$2 ;;
    CADDY_PORT) cfg_caddy=$2 ;;
    KEEP) cfg_keep=$2 ;;
    REPOSITORY) cfg_repository=$2 ;;
    CREDENTIALS) cfg_credentials=$2 ;;
    PATH) cfg_path=$2 ;;
    PRODUCTION_SHARES_HOST) cfg_shares_host=$2 ;;
    *) fail "configuration: unknown key $1" ;;
  esac
}

config_read() {
  local text line key value
  text=$(cat "$1") || fail "configuration: cannot read $1"
  while IFS= read -r line; do
    case "$line" in ''|'#'*) continue ;; esac
    key=${line%%=*}
    value=${line#*=}
    [ "$key" != "$line" ] || fail 'configuration: a line is not KEY=value'
    case "$value" in *[!a-zA-Z0-9./:_@+-]*) fail "configuration: $key holds a character outside the allowed alphabet" ;; esac
    config_assign "$key" "$value"
  done <<< "$text"
}

number_in_range() { # $1 value, $2 minimum, $3 maximum; no leading zero (it would be read as octal)
  case "$1" in ''|0*|*[!0-9]*) return 1 ;; esac
  [ ${#1} -le 4 ] && [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]
}

# credentials_ok <file>: a root-only file with exactly the two lines "username=..." and "password=...", the form git's credential
# protocol reads. Nothing of it is printed.
credentials_ok() {
  local file=$1 listing text form=$'^(username=[^[:cntrl:]]+\npassword=|password=[^[:cntrl:]]+\nusername=)[^[:cntrl:]]+\n?[.]$'
  config_file_ok "$file" || return 1
  listing=$(ls -ldn "$file")
  [ "${listing:4:6}" = ------ ] || return 1
  text=$(cat "$file" && echo .) && [[ "$text" =~ $form ]]
}

config_check() { # $1 the environment the file stands for
  local name
  for name in cfg_env cfg_stack cfg_base cfg_url cfg_repository_url cfg_nginx cfg_caddy cfg_keep cfg_repository; do
    [ -n "${!name}" ] || fail "configuration: ${name#cfg_} is missing"
  done
  [ "$cfg_env" = "$1" ] || fail "configuration: ENV must be $1, the name of the file"
  deploy_target_check "$cfg_env" "$cfg_repository" "$cfg_stack" "$cfg_nginx" "$cfg_caddy" || fail 'configuration: target refused'
  deploy_base_path_ok "$cfg_base" "$cfg_stack" || fail 'configuration: BASE must be absolute and end in the stack name'
  deploy_https_origin_ok "$cfg_url" || fail 'configuration: URL must be an HTTPS origin'
  deploy_repository_url_ok "$cfg_repository_url" || fail 'configuration: REPOSITORY_URL must be a credential-free HTTPS URL'
  number_in_range "$cfg_keep" 2 999 || fail 'configuration: KEEP must be between 2 and 999'
  [ -z "$cfg_credentials" ] || credentials_ok "$cfg_credentials" ||
    fail 'configuration: CREDENTIALS must name a file that only root can read, with the lines username= and password='
  case "$cfg_env:$cfg_shares_host" in *:|prod:yes) ;; *) fail 'configuration: PRODUCTION_SHARES_HOST=yes belongs into prod.conf only' ;; esac
  path_list_ok "$cfg_path" || fail 'configuration: PATH must list absolute directories that are owned by root and not writable by others'
}

# config_load <file> <environment>: reads and checks one target; the variables cfg_* then describe it.
config_load() {
  config_reset
  config_file_ok "$1" || refuse "the configuration of $2 or its directory is missing, a link, not owned by root, or can be written by others"
  config_read "$1"
  config_check "$2"
  [ -z "$cfg_path" ] || export PATH=$cfg_path
}

# ---- the stack behind the configuration: used by deploy-root.sh (the account) and deploy-admin.sh (the administrator) ----

# clean_start <restarted argument count>: the script runs with exactly the variables it started itself with. An administrator who
# forgets the empty string in the sudo rule lets the caller pass any argument, so the argument alone proves nothing.
clean_start() {
  local name names
  [ "$1" -eq 1 ] && [ "$PATH" = "$SAFE_PATH" ] || return 1
  names=$(compgen -e) && [ -n "$names" ] || return 1
  for name in $names; do
    case "$name" in PATH|HOME|LC_ALL|SUDO_USER|DOCKER_CONFIG|GIT_CONFIG_NOSYSTEM|GIT_CONFIG_GLOBAL|GIT_TERMINAL_PROMPT|PWD|OLDPWD|SHLVL|_) ;; *) return 1 ;; esac
  done
}

# config_of_stack <environment> <stack>: loads the one configuration of the host that names this stack.
config_of_stack() {
  local file files config=''
  files=$(find "$CONFIG_ROOT" -mindepth 2 -maxdepth 2 -name "$1.conf") || fail "cannot look for the configurations in $CONFIG_ROOT"
  for file in $files; do
    has -Fx "STACK=$2" "$file" || continue
    [ -z "$config" ] || fail "two configurations name the stack $2"
    config=$file
  done
  [ -n "$config" ] || refuse "no configuration names the stack $2 for $1"
  config_load "$config" "$1"
}

stack_env() { # $1 key, $2 file (default: the .env of the stack): the value as the deployment reads it, empty without the key
  local file=${2:-$cfg_base/.env}
  [ -f "$file" ] && [ -r "$file" ] || fail "cannot read $file"
  env_value "$file" "$1" || [ "$?" = 1 ] || fail "cannot read $file"
}

# data_path_ok <path>: root creates this folder and mounts it into containers, so nobody else may exchange it or a directory above it. The
# folder itself belongs to the user of the containers.
data_path_ok() {
  local path=${1%/}
  case "$path" in /*) ;; *) path=$cfg_base/${path#./} ;; esac
  case "$path" in *[!a-zA-Z0-9/_.-]*|*/../*|*/..|*/./*|*//*) return 1 ;; esac
  [ ! -L "$path" ] || return 1
  path=${path%/*}
  while [ -n "$path" ] && [ ! -e "$path" ] && [ ! -L "$path" ]; do path=${path%/*}; done
  chain_trusted "${path:-/}"
}

# Every command that changes a stack keeps one order: stack_lock, then read what is there, then check, then write down what is meant to happen, then
# change, then settle that note against what runs now. So nothing is decided on a state that another command has changed meanwhile, a refused
# command has changed nothing in the stack, and what a killed command leaves behind can be understood by the next one.

# stack_lock: one command at a time. The descriptor stays open in the host script, so the lock lasts as long as the deployment and not only as long
# as the script that started it. Only the configuration is read before it, because that names the stack. Sets state.
stack_lock() {
  state=$STATE_ROOT/$cfg_stack
  mkdir -p "$state/releases" "$STATE_ROOT/docker"
  chain_trusted "$state" || refuse 'the state directory is not owned by root or can be written by others'
  exec 9> "$state/lock"
  wait_for_deployment
  [ "${action:-}" = restore ] || ! there "$state/restoring" || refuse 'a restore is unfinished. Repeat deploy-admin.sh <stack> restore <backup> before any deployment'
  rm -f "$state/progress"
}

deployment_step() {
  local step
  step=$(tail -n 1 "$state/progress" 2>/dev/null) || {
    [ "$(host_state -e "$state/progress")" = absent ] || echo 'Cannot read deployment progress' >&2
    return 1
  }
  printf '%s\n' "$step"
}

wait_for_deployment() {
  # A refused request holds it as well, for the moments of its fetch. So a deployment waits a minute before it gives up.
  if ! flock -n 9; then
    local work='another deployment'
    case "$(deployment_step)" in
      migration) work='the migration of the previous deployment' ;;
      backup) work='a backup' ;;
    esac
    echo "Waiting up to 60 seconds for $work" >&2
    flock -w 60 9 || fail 'another deployment holds the lock'
  fi
}

# stack_check: the directories and the .env of the stack belong to root alone. It looks and changes nothing.
stack_check() {
  local name listing
  ! there "$state" || chain_trusted "$state" || refuse 'the state directory is not owned by root or can be written by others'
  path_exclusive "$cfg_base" d && chain_trusted "$cfg_base" || refuse 'the stack directory is not owned by root or can be written by others'
  there "$cfg_base/.env" && own_place "$cfg_base" .env f || refuse 'the .env of the stack is missing, a link, not owned by root or can be written by others'
  listing=$(ls -ldn "$cfg_base/.env")
  [ "${listing:4:6}" = ------ ] || refuse 'the .env of the stack holds secrets and can be read by others: chmod 600'
  for name in MEDIA_VOLUME_PATH:media MAIL_VOLUME_PATH:mail; do
    listing=$(stack_env "${name%%:*}")
    data_path_ok "${listing:-./docker-data/${name#*:}}" || refuse "${name%%:*} of the stack is a link, or a directory above it is not owned by root or can be written by others"
  done
  for name in releases tmp; do
    own_place "$cfg_base" "$name" d || refuse "the directory $name of the stack is a link, not owned by root or can be written by others"
  done
  stack_places_ok "$cfg_base" || refuse 'something in the stack directory was not made by a deployment (see above)'
  # Archived host scripts can understand back and again but predate confirmation recovery.
  if [ "${1:-}" != status ] && [ "${1:-}" != restore ] && there "$cfg_base/.deploy-confirmations"; then
    refuse "Unfinished module confirmation cleanup in $cfg_base/.deploy-confirmations. Follow docs/cd.md before deploying again."
  fi
}

# stack_repair: the folders that a deployment needs, and what an interrupted command has left behind. It changes the stack, so it comes when nothing can
# refuse the command any more.
stack_repair() {
  local aside name
  there "$cfg_base/releases" || (umask 022; mkdir "$cfg_base/releases")
  # Nothing in tmp outlives a deployment. What a former set-up left there could be a link that a later write of root would follow.
  rm -rf "${cfg_base:?}/tmp"
  (umask 022; mkdir "$cfg_base/tmp")
  # The exchange of a release was interrupted: the former directory comes back, unless the new one is already in its place.
  find "$cfg_base/releases" -mindepth 1 -maxdepth 1 -name '.*.old' | while IFS= read -r aside; do
    name=${aside##*/.}; name=${name%.old}
    deploy_commit_ok "$name" || continue
    if there "$cfg_base/releases/$name"; then on_disk "$cfg_base/releases" && rm -rf "$aside"; else mv "$aside" "$cfg_base/releases/$name"; fi
  done
  left_settle || fail 'cannot read or write which release an administrator went back from; nothing was started'
}
release_files() { # $1 commit: where its files lie: in their place, or beside it since an interrupted exchange that stack_repair will finish
  local place=$cfg_base/releases/$1 aside=$cfg_base/releases/.$1.old
  if ! there "$place" && there "$aside"; then place=$aside; fi
  printf '%s\n' "$place"
}

stack_running() { # sets running: the commit that current names, or empty when the stack never ran. An error is not that: every check of what runs would be left out.
  running=''
  case "$(host_state -L "$cfg_base/current")" in absent) return 0 ;; present) ;; *) refuse 'current is not a link to a release, or it cannot be looked up' ;; esac
  running=$(readlink "$cfg_base/current") || refuse 'current is not a link to a release'
  [ "$running" = "$cfg_base/releases/${running##*/}" ] && running=${running##*/} && deploy_commit_ok "$running" || refuse 'current is not a link to a release'
}

git_mirror() { git -C "$state/mirror.git" "$@"; }
contains() { git_mirror merge-base --is-ancestor "$1" "$2" 2>/dev/null; } # $2 contains $1; an unknown commit is not contained

# The releases that an administrator went back from, one commit per line in $state/left: the key must not bring them back. A line is written before the
# containers change, and it counts only while the current release does not contain that commit. So it is right after a way back that failed or was
# killed at any step, and it ends with every way forward.
left_releases() { # $1 the commit that is current
  local all commit
  there "$state/left" || return 0
  all=$(note_lines "$state/left") || { left_help; return 1; }
  for commit in $all; do deploy_commit_ok "$commit" || { left_help; return 1; }; done
  for commit in $all; do [ "$commit" = "$1" ] || contains "$commit" "$1" || printf '%s\n' "$commit"; done
}
left_help() { echo "$state/left cannot be read. It names the releases that an administrator went back from: one full commit id on each line, and the last line \"end\". Write it again, or remove it if nobody went back" >&2; }
left_write() { if [ -n "$1" ]; then write_note "$state/left" "$1"$'\nend'; else rm -f "${state:?}/left"; fi; } # $1 the lines
left_settle() { # against what is current now
  local now='' left
  there "$state/left" || return 0
  [ "$(host_state -L "$cfg_base/current")" != absent ] || return 0 # nothing runs, so nothing is settled
  now=$(readlink "$cfg_base/current") && left=$(left_releases "${now##*/}") && left_write "$left"
}
# Only confirmed absence permits cleanup after a failed build.
mark_new_release() { # $1 requested commit, $2 running commit
  export DEPLOY_NEW_RELEASE=0
  [ "$1" != "$2" ] || return 0
  case "$(host_state -e "$cfg_base/releases/$1")" in
    absent) export DEPLOY_NEW_RELEASE=1 ;;
    present) ;;
    *) echo 'Cannot tell whether the release is new. A failed build will keep the release and its images' >&2 ;;
  esac
}

# create_release: the only way in which a release gets here, from the mirror that only root can write.
create_release() { # $1 commit, $2 version to record for a rollback, empty for a release that does not run yet, $3 "anew": also when it is there already
  local release=${cfg_base:?}/releases/${1:?} new=${cfg_base:?}/tmp/${1:?}.new aside=${cfg_base:?}/releases/.${1:?}.old
  if [ "${3:-}" != anew ] && there "$state/releases/$1" && [ -d "$release" ] && [ ! -L "$release" ]; then
    ! migrations_whole "$1" || return 0
    echo "The migrations of $1 are not the ones of the repository any more, so the files of this release are made anew"
  fi
  rm -rf "$new"
  # Containers read files of the release, so it is readable; the private mask of this script stays for everything else.
  (umask 022; mkdir "$new"; git_mirror archive --format=tar "$1" | tar --no-same-permissions -xf - -C "$new") || {
    # A fetch does not look at objects that are there already, so a damaged one would stop this commit for ever.
    git_mirror archive --format=tar "$1" >/dev/null 2>&1 || {
      rm -rf "${state:?}/mirror.git"
      fail 'the copy of the repository on this host is damaged, so the release cannot be unpacked. The copy is removed; the next deployment job fetches it anew. Start the job, then repeat this'
    }
    fail 'cannot unpack the release'
  }
  [ -z "$2" ] || printf '%s\n' "$2" > "$new/.deploy-version"
  # The images of this commit are there and stay right.
  [ "${3:-}" != anew ] || [ ! -f "$release/.deploy-built" ] || : > "$new/.deploy-built"
  # The mark below says that this release was made here. It must never stand for files that a power failure has emptied.
  on_disk "$new" || fail 'cannot write the release to the disk; nothing was changed'
  # Only now: until here a failure leaves the running release in place, and what a container of a project may have mounted from it.
  # The former directory steps aside first; after a power failure between the two steps stack_repair puts it back.
  rm -rf "$aside"
  if [ -L "$release" ] || there "$release"; then mv "$release" "$aside"; fi
  mv "$new" "$release"
  on_disk "${release%/*}" || fail 'cannot write the release to the disk; nothing was started'
  rm -rf "$aside"
  : > "$state/releases/$1"
}

release_recorded() { # $1 commit [$2 where its files lie]: deploy-root.sh created this release from its mirror, and nobody else could change it since
  [ -e "$state/releases/$1" ] && path_exclusive "${2:-$cfg_base/releases/$1}" d
}

# The files that decide whether an older release can serve on the present schema: the migrations and the lists in needs-maintenance.txt. A list that was
# cut looks like a short one, so all of them are compared with the repository, none more and none fewer.
migrations_whole() { # $1 commit
  local wanted names has both path=$cfg_base/releases/$1
  wanted=$(git_mirror ls-tree -r "$1" -- backend/migrations | sed -E 's/^[0-9]+ blob ([0-9a-f]+).(.*)$/\2 \1/' | LC_ALL=C sort) || return 1
  there "$path/backend/migrations" || { [ -z "$wanted" ]; return; }
  names=$(cd "$path" && find backend/migrations ! -type d -print | LC_ALL=C sort) || return 1
  [ -n "$names" ] || { [ -z "$wanted" ]; return; }
  has=$(printf '%s\n' "$names" | sed "s#^#$path/#" | git_mirror hash-object --no-filters --stdin-paths 2>/dev/null) || return 1
  both=$(paste -d ' ' <(printf '%s\n' "$names") <(printf '%s\n' "$has")) && [ "$both" = "$wanted" ]
}

# The end of a connection or of a terminal reaches a script as a signal or as an echo that fails. What has begun goes to its end all the same, and what is
# written down after it stays right. bin/lib/deploy-log.sh does this for the deployment itself.
outlive_caller() { trap '' HUP PIPE; }
echo() { builtin echo "$@" 2>/dev/null || return 0; }

# takes_words <commit>: its host script knows the words "verified" and "back". Up to v3.8 it ignores them and does something else.
takes_words() {
  local files
  files=$(release_files "$1") && release_recorded "$1" "$files" && [ -f "$files/bin/deploy-host.sh" ] && [ ! -L "$files/bin/deploy-host.sh" ] &&
    grep -qF 'origin_check=${12:-remote}' "$files/bin/deploy-host.sh"
}
# Scripts from v3.9 and v3.10 understand the words but open before the public checks.
holds_maintenance() {
  local files
  files=$(release_files "$1") && takes_words "$1" &&
    grep -Fxq '# Maintenance through public checks v1.' "$files/bin/deploy-host.sh"
}
script_for() {
  local commit
  for commit in "$@"; do holds_maintenance "$commit" && { printf '%s\n' "$commit"; return 0; }; done
  return 1
}
# After SIGKILL the copier has one last read. Let it drain before appending and speaking.
# Older scripts have no log record. Never guess a file from a previous deployment.
interrupted_log() {
  local record name copier tries=20
  record=$(sed -n '2p' "$state/progress" 2>/dev/null) || return 1
  [[ "$record" =~ ^log[[:space:]]([0-9]{8}T[0-9]{6}Z-${1:0:12}(-[2-9])?\.log)[[:space:]]([1-9][0-9]*)$ ]] || return 1
  name=${BASH_REMATCH[1]} copier=${BASH_REMATCH[3]}
  while [ "$tries" -gt 0 ] && kill -0 "$copier" 2>/dev/null; do
    tries=$((tries - 1))
    command -p sleep 0.1
  done
  own_place "$cfg_base" logs d private && own_place "$cfg_base/logs" "$name" f private &&
    [ -f "$cfg_base/logs/$name" ] && printf '%s\n' "$2" >> "$cfg_base/logs/$name"
}

# host_script <commit> <version> <verified|back> [name=value] [commit of the script]: runs the deployment of that release. The scripts here and the releases are of different age: the
# twelve arguments keep their order and meaning. A new one is added behind them, with a default in bin/deploy-host.sh.
host_script() {
  outlive_caller
  # A stop is for the host script, which has its own way to handle it. This one waits for it and writes down how it ended. Not ignored: that would be inherited.
  trap : INT TERM
  local script=$cfg_base/releases/${5:-$1}/bin/deploy-host.sh
  [ -f "$script" ] && [ ! -L "$script" ] && grep -Fxq '# Deployment freshness guard v1.' "$script" ||
    fail 'the commit is not a release of this project (bin/deploy-host.sh is missing)'
  if [ -n "${5:-}" ]; then
    # "again" has just recreated the target from the mirror. Check the actual script once more.
    holds_maintenance "$5" || fail 'the selected script cannot keep maintenance through public checks. Deploy a newer release'
  else
    takes_words "$1" || fail 'the host script of this release is older than this way of deploying (before v3.9.0). Deploy a newer release'
  fi
  # Empty until this one has reached its end. Otherwise the same request would call an interrupted deployment complete.
  write_note "$state/deployed" '' || fail "cannot write $state/deployed to the disk; nothing was started"
  # Open the progress file before hiding Bash diagnostics so a full disk gets a useful error.
  exec 4> "$state/progress" || fail 'cannot record deployment progress. Check disk space'
  # Preserve child diagnostics but suppress Bash's dump of a killed command and its arguments.
  local rc=0 admin='' step line
  if [ -n "${5:-}" ]; then admin=${action:-status}; fi
  {
    env DEPLOY_REPORT=1 DEPLOY_RECOVERY=1 DEPLOY_ADMIN_ACTION="$admin" ${4:+"$4"} bash "$script" "$cfg_base" "$1" "$cfg_url" "$cfg_keep" "$2" "$cfg_env" "$cfg_repository_url" \
      "$cfg_stack" "$cfg_nginx" "$cfg_caddy" "$cfg_repository" "$3" 2>&3 3>&- || rc=$?
  } 3>&2 2>/dev/null
  exec 4>&-
  [ "$rc" != 0 ] || return 0
  if [ "$rc" -gt 128 ] && [ "$rc" -le 192 ]; then
    step=$(deployment_step) || step=''
    if [ "$step" != reported ]; then
      line=$(deploy_interruption "$cfg_base" "$step" "$(deploy_retry "$cfg_env" "$1" "$cfg_stack" "$admin")")
      interrupted_log "$1" "$line" || true
      echo "$line" >&2
    fi
  fi
  return 1
}

# shared_host_check: whoever can deploy dev controls the whole host, because Compose files run as root. So production has a host of its own;
# PRODUCTION_SHARES_HOST=yes in prod.conf is the operator's word that this risk is accepted (docs/security.md, R-95-91).
shared_host_check() {
  local file files id ids named unread='cannot look for the configurations of this host; nothing was changed'
  if [ "$cfg_env" != prod ]; then
    files=$(find "${CONFIG_ROOT%/*}" -mindepth 3 -maxdepth 3 -name prod.conf -print) || fail "$unread"
    while IFS= read -r file; do
      [ -z "$file" ] || ! has '^STACK=' "$file" || has -Fx PRODUCTION_SHARES_HOST=yes "$file" ||
        refuse 'this host carries a production stack; dev and stage belong on another host (docs/security.md, R-95-91)'
    done <<< "$files"
    # A production that was set up by hand has no such file. Every prod.conf that names a stack accepts the risk by now.
    ids=$(stacks_in_mode prod) || exit "$?"
    for id in $ids; do
      named=0
      while IFS= read -r file; do [ -z "$file" ] || ! has -Fx "STACK=$id" "$file" || named=1; done <<< "$files"
      [ "$named" = 1 ] ||
        refuse "this host carries the production stack $id; dev and stage belong on another host. If this risk is accepted, a prod.conf names the stack with PRODUCTION_SHARES_HOST=yes (docs/security.md, R-95-91)"
    done
    return 0
  fi
  [ "$cfg_shares_host" != yes ] || { echo 'Notice: production shares this host with dev or stage (PRODUCTION_SHARES_HOST=yes)'; return 0; }
  files=$(find "${CONFIG_ROOT%/*}" -mindepth 3 -maxdepth 3 \( -name dev.conf -o -name stage.conf \) -print) || fail "$unread"
  while IFS= read -r file; do
    [ -z "$file" ] || ! has '^STACK=' "$file" || refuse "this host also has a target for dev or stage ($file); production needs a host of its own, or PRODUCTION_SHARES_HOST=yes in prod.conf (docs/security.md, R-95-91)"
  done <<< "$files"
  # Stacks of an older set-up have no file here.
  id=$(stacks_in_mode dev staging) || exit "$?"
  [ -z "$id" ] || refuse "this host also carries the stack ${id%%$'\n'*} for dev or stage; production needs a host of its own, or PRODUCTION_SHARES_HOST=yes in prod.conf (docs/security.md, R-95-91)"
}
# stacks_in_mode <mode…>: the other stacks of this host whose php container runs in one of these modes. Only the project and the mode are read.
stacks_in_mode() {
  local containers id facts
  containers=$(docker ps -aq --filter 'name=_php$') || fail 'cannot list the containers of this host; nothing was changed'
  for id in $containers; do
    facts=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}{{range .Config.Env}}{{println}}{{.}}{{end}}' "$id" | sed -n '1p; /^DOCKER_MODE=/p') ||
      fail 'cannot read the containers of this host; nothing was changed'
    [ "${facts%%$'\n'*}" != "$cfg_stack" ] || continue
    case " $* " in *" ${facts##*DOCKER_MODE=} "*) printf '%s\n' "${facts%%$'\n'*}" ;; esac
  done
}
