#!/bin/bash -p
# The privileged step of a deployment (#2095): runs as root through one narrow sudo rule, fetches the requested commit itself, checks
# where it comes from and only then runs the deployment from its own copy. Installed by the host's administrator next to
# deploy-receive.sh, root-owned, never by a deployment. sudoers (the empty string forbids every argument):
#   deploy-acme ALL=(root) NOPASSWD:NOSETENV: /usr/local/lib/<installation>/deploy-root.sh ""
# Input: one line on standard input, "hello", "deploy dev <commit>" or "deploy <stage|prod> <commit> <tag>". It selects nothing else. The account comes from
# sudo (SUDO_USER), the target from /etc/<installation>/<account>/<env>.conf (root-owned, read as data). Rules, all before anything
# of a release is read or run:
#   dev    the commit is the head of develop; an older commit of develop is skipped
#   stage  the requested tag is the highest vX.Y.Z and names it, it is on main and contains the running release; an older tag is skipped
#   prod   the same with the project's own tags site-vX.Y.Z; an older tag is refused, because a person approved it, and it alone
# A commit that already runs is left alone: a repeated request makes no backup and changes nothing. deploy-admin.sh repeats a deployment.
# The account owns nothing here: stack directory, .env, releases, mirror and lock belong to root, otherwise the request is refused. A
# release runs only from a directory this script created from its mirror. It does not judge what a commit contains: Compose files
# that passed the merge gates run as they are (docs/security.md, R-95-92).
# Exit 0: done or nothing to do; 2: refused, nothing was changed; 1: everything else. No other code leaves this script: a command has codes of its own,
# and ssh uses 255 for a broken connection.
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
SAFE_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
refused=0
refuse() { echo "deploy-root: refused: $1" >&2; refused=1; exit 2; }
trap 'code=$?; [ "$code" = 0 ] || [ "$refused" = 1 ] || code=1; exit "$code"' EXIT
fail() { echo "deploy-root: $1" >&2; exit 1; }
if [ "${1-}" != --restarted ]; then
  [ $# -eq 0 ] || refuse 'this command takes no argument'
  cd /
  exec /usr/bin/env -i PATH="$SAFE_PATH" HOME="$self_dir/home" LC_ALL=C SUDO_USER="${SUDO_USER-}" GIT_CONFIG_NOSYSTEM=1 \
    GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 DOCKER_CONFIG="$STATE_ROOT/docker" "$BASH" -p "$self_dir/${0##*/}" --restarted
fi
. "$self_dir/lib/deploy-alphabets.sh"
. "$self_dir/lib/deploy-target.sh"
. "$self_dir/lib/env-value.sh"
. "$self_dir/lib/fs-probe.sh"
. "$self_dir/lib/deploy-root-config.sh"
clean_start "$#" || refuse 'this command takes no argument'
export HOME="$self_dir/home" DOCKER_CONFIG="$STATE_ROOT/docker" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
PROTOCOL_MARKER='basic-deploy-receive protocol=2'
SKIPPED_OBSOLETE='skipped: newer deploy exists'
INSTALLED_FILES=("$self_dir/deploy-receive.sh" "$self_dir/deploy-root.sh" "$self_dir/lib/deploy-alphabets.sh" "$self_dir/lib/deploy-target.sh" "$self_dir/lib/env-value.sh" "$self_dir/lib/fs-probe.sh" "$self_dir/lib/deploy-root-config.sh")

# ---- who asks, and for what ----
[ "$(id -u)" -eq "$REQUIRED_UID" ] || refuse 'this command runs as root, through sudo'
account=${SUDO_USER-}
case "$account" in ''|root|[!a-z_]*|*[!a-z0-9_-]*) refuse 'no deployment account (this command is called through sudo)' ;; esac
[ ${#account} -le 32 ] || refuse 'no deployment account (this command is called through sudo)'
# One line, never more than the longest request: what follows it on standard input is not read.
request=''
IFS= read -r -n $((DEPLOY_REQUEST_MAX_LENGTH + 1)) request || true
exec </dev/null
deploy_request_ok "$request" || refuse "the request is not one of: $DEPLOY_REQUEST_FORMS"
chain_trusted "$self_dir" && chain_trusted "$self_dir/home" || refuse 'the installation is not owned by root or can be written by others'
account_config=$CONFIG_ROOT/$account
chain_trusted "$account_config" || refuse "no configuration for the account $account, or its directory is not owned by root"

files_checksum() {
  if command -v sha256sum >/dev/null 2>&1; then
    cat "${INSTALLED_FILES[@]}" | sha256sum | cut -d' ' -f1
  else
    cat "${INSTALLED_FILES[@]}" | shasum -a 256 | cut -d' ' -f1
  fi
}

if [ "$request" = hello ]; then
  sum=$(files_checksum) || fail 'cannot read the installed files'
  echo "$PROTOCOL_MARKER"
  for name in dev stage prod; do
    there "$account_config/$name.conf" || continue
    config_load "$account_config/$name.conf" "$name"
    echo "bound env=$cfg_env stack=$cfg_stack"
  done
  echo "files-sha256 $sum"
  exit 0
fi

environment=${request#deploy }; commit=${environment#* }; environment=${environment%% *}
tag=''; [ "$environment" = dev ] || { tag=${commit#* }; commit=${commit%% *}; }
there "$account_config/$environment.conf" || refuse "this account has no target $environment"
# The key of dev and stage lies in more hands than the one of production: it must never start production.
if there "$account_config/prod.conf" && { there "$account_config/dev.conf" || there "$account_config/stage.conf"; }; then
  refuse 'production needs an account and a key of its own'
fi
config_load "$account_config/$environment.conf" "$environment"

# ---- the directories: root only ----
stack_lock
shared_host_check
stack_check
mirror=$state/mirror.git

# ---- the mirror and the origin rule ----
# git_server <command…>: every contact with the Git server. HTTPS only, no redirect to another host, every received object is checked. The
# credential goes to the configured host only, is read by git from a root-only file and never appears in an argument or a message.
git_server() {
  local origin rest options
  options=(-c protocol.allow=never -c protocol.https.allow=always -c http.followRedirects=false -c http.lowSpeedLimit=1 -c http.lowSpeedTime=30
    -c fetch.fsckObjects=true -c transfer.fsckObjects=true -c core.hooksPath=/dev/null -c gc.autoDetach=false -c maintenance.autoDetach=false)
  if [ -n "$cfg_credentials" ]; then
    rest=${cfg_repository_url#https://}; origin=https://${rest%%/*}
    options+=(-c "credential.$origin.helper=!f() { [ \"\$1\" != get ] || cat '$cfg_credentials'; }; f")
  fi
  git -C "$mirror" "${options[@]}" "$@" 2>/dev/null
}
server_failed() { fail 'cannot fetch from the Git server (address, network, read credential, full disk or damaged objects); nothing was changed'; }
fetch_into_mirror() {
  [ -d "$mirror" ] || git init --quiet --bare --template= "$mirror" 2>/dev/null || return 1
  git_server fetch --quiet --prune --no-tags --no-write-fetch-head --no-recurse-submodules "$cfg_repository_url" "+refs/heads/$1:refs/heads/$1"
}
# The mirror then holds the branch as the Git server names it now. A git that was killed leaves a lock file, half a mirror or damaged
# objects, and every later fetch would fail. So a failed one is repeated once into a new mirror, which takes the place of the old one only when
# it is complete. The lock of the stack is held, also by a git that has outlived its caller: nobody else works in the mirror.
fetch_branch() {
  rm -rf "$mirror.old" "$mirror.new"
  ! fetch_into_mirror "$1" || return 0
  local kept=$mirror fetched=1
  mirror=$kept.new
  fetch_into_mirror "$1" || fetched=0
  mirror=$kept
  if [ "$fetched" = 0 ]; then rm -rf "$mirror.new"; server_failed; fi
  if [ -e "$mirror" ] || [ -L "$mirror" ]; then mv "$mirror" "$mirror.old"; fi
  mv "$mirror.new" "$mirror"
  rm -rf "$mirror.old"
}
commit_of() { git_mirror rev-parse --verify --quiet "$1^{commit}"; }

# read_versions <prefix>: one line "X.Y.Z commit kind" per tag <prefix>X.Y.Z of the Git server. Only the names are asked for: the objects of a
# tag never reach this host, because the commit must be on main anyway and comes with it. An annotated tag has a second line with its commit.
read_versions() {
  versions=$(git_server ls-remote "$cfg_repository_url" "refs/tags/$1*") || server_failed
  versions=$(printf '%s\n' "$versions" | awk -v prefix="refs/tags/$1" '
    { name = $2; peeled = sub(/\^\{\}$/, "", name) }
    index(name, prefix) != 1 { next }
    { version = substr(name, length(prefix) + 1) }
    version ~ /^[0-9]+\.[0-9]+\.[0-9]+$/ && (peeled || !(version in commit)) { commit[version] = $1; kind[version] = peeled ? "annotated" : "plain" }
    END { for (version in commit) print version, commit[version], kind[version] }')
}
newest_version() { # [commit]: the highest version, with a commit only among those that name it
  printf '%s\n' "$versions" | awk -v commit="${1-}" 'NF == 3 && (commit == "" || $2 == commit) { print $1 }' | sort -t . -k1,1n -k2,2n -k3,3n | tail -n 1
}
commit_named() { printf '%s\n' "$versions" | awk -v version="$1" '$1 == version { print $2 }'; }
kind_of() { printf '%s\n' "$versions" | awk -v version="$1" '$1 == version { print $3 }'; }

stack_running
skip() { echo "$SKIPPED_OBSOLETE"; exit 0; }
if [ "$environment" = dev ]; then
  fetch_branch develop
  head=$(commit_of refs/heads/develop) || fail 'the repository has no branch develop; nothing was changed'
  if [ "$head" != "$commit" ]; then
    ! contains "$commit" "$head" || skip
    refuse 'the commit is not the head of develop'
  fi
  version=develop; prefix=''
else
  prefix=v; [ "$environment" != prod ] || prefix=site-v
  fetch_branch main
  read_versions "$prefix"
  newest=$(newest_version)
  [ -n "$newest" ] || refuse 'the repository has no release tag for this environment'
  # The tag decides and not only the commit: two tags can name one commit, and a person approved one of them.
  [ "$(commit_named "${tag#"$prefix"}")" = "$commit" ] || refuse 'the requested tag does not name this commit'
  if [ "$environment" = prod ]; then
    kind=$(kind_of "${tag#"$prefix"}") && [ -n "$kind" ] || fail 'cannot read the kind of the approved tag; nothing was changed'
    [ "$kind" = annotated ] || refuse 'the approved tag is not annotated; set a release with git tag -a'
  fi
  if [ "$tag" != "$prefix$newest" ]; then
    [ "$environment" != stage ] || skip
    refuse 'the approved tag is not the newest project tag'
  fi
  contains "$commit" refs/heads/main || refuse 'the commit is not on main'
  [ -z "$running" ] || contains "$running" "$commit" || refuse 'the commit does not contain the running release (a step back is not a deployment)'
  version=$newest; [ "$environment" != prod ] || version=$prefix$newest
fi
# What the last complete deployment left here. A deployment that failed or was killed leaves nothing, so it can be repeated.
if [ "$running" = "$commit" ] && [ "$(note_line "$state/deployed")" = "$commit $version" ] && release_recorded "$commit"; then
  echo "already running: $commit ($version); nothing was done. An administrator can repeat the deployment with deploy-admin.sh"
  exit 0
fi
left=$(left_releases "$running") || fail 'cannot read which release an administrator went back from; nothing was changed'
case $'\n'$left$'\n' in *$'\n'"$commit"$'\n'*) refuse 'an administrator went back from this release; deploy the next one (docs/cd.md, Go back to the previous release)' ;; esac
running_version=''
if [ -n "$running" ] && [ "$running" != "$commit" ]; then
  commit_of "$running" >/dev/null || refuse 'the running release is not in the history of the repository; an administrator has to decide'
  running_version=develop
  if [ -n "$prefix" ]; then
    running_version=$(newest_version "$running")
    [ "$environment" != prod ] || [ -z "$running_version" ] || running_version=$prefix$running_version
  fi
fi

# ---- nothing refuses the request any more: from here on the stack changes. A release is only what create_release made from the mirror ----
stack_repair
# A rollback runs the scripts and Compose files of the running release as root: it must come from the mirror as well.
[ -z "$running" ] || [ "$running" = "$commit" ] || create_release "$running" "${running_version:-develop}"
recorded=''
[ "$running" != "$commit" ] || recorded=$version
mark_new_release "$commit" "$running"
create_release "$commit" "$recorded"
result=0
host_script "$commit" "$version" verified || result=$?
if [ "$result" -eq 0 ]; then
  now=$(readlink "$cfg_base/current") || now=''
  if [ "$now" = "$cfg_base/releases/$commit" ]; then
    printf '%s\n' "$commit $version" > "$state/deployed"
    rm -f "${state:?}/left"
  else
    echo "deploy-root: the deployment ended without an error, but $cfg_base/current does not name $commit; the next request repeats it" >&2
    result=1
  fi
fi
# The deployment removes old releases; their marks go with them, so a directory of the same name never counts as created here.
marks=$(ls "$state/releases") || { marks=''; echo "Warning: the marks in $state/releases cannot be listed; those of removed releases stay" >&2; }
for name in $marks; do
  [ -d "$cfg_base/releases/$name" ] || rm -f "${state:?}/releases/${name:?}"
done
exit "$result"
