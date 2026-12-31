#!/bin/bash -p
# The host half of the persona mailboxes (#1668) on a host where the .env of the stack belongs to root (#2095). Optional, for dev and stage;
# installed by the host's administrator next to deploy-root.sh. An operator calls it through one sudo rule without arguments:
#   anna ALL=(root) NOPASSWD:NOSETENV: /usr/local/lib/<installation>/deploy-persona.sh ""
# Input: a first line "persona <config|check|apply> <dev|stage> <stack>", then the JSON of that operation (bin/mail-accounts.sh with
# --installation). The JSON goes unread to the tool of the running release, which checks it and writes the persona keys only. Which
# stacks an operator may name: /etc/<installation>/operators/<login>, one per line, root-owned. Production is never among them.
# It runs the tool as root, so only from a release that deploy-root.sh created from its mirror.
# Exit 2: refused, nothing was executed; exit 1: accepted but failed; else the result of the tool.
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
refuse() { echo "deploy-persona: refused: $1" >&2; exit 2; }
fail() { echo "deploy-persona: $1" >&2; exit 1; }
if [ "${1-}" != --restarted ]; then
  [ $# -eq 0 ] || refuse 'this command takes no argument'
  cd /
  exec /usr/bin/env -i PATH="$SAFE_PATH" HOME="$self_dir/home" LC_ALL=C SUDO_USER="${SUDO_USER-}" "$BASH" -p "$self_dir/${0##*/}" --restarted
fi
. "$self_dir/lib/deploy-alphabets.sh"
. "$self_dir/lib/deploy-target.sh"
. "$self_dir/lib/env-value.sh"
. "$self_dir/lib/fs-probe.sh"
. "$self_dir/lib/deploy-root-config.sh"
clean_start "$#" || refuse 'this command takes no argument'

[ "$(id -u)" -eq "$REQUIRED_UID" ] || refuse 'this command runs as root, through sudo'
operator=${SUDO_USER-}
case "$operator" in ''|root|[!a-z_]*|*[!a-z0-9_-]*) refuse 'no operator (this command is called through sudo)' ;; esac
# Only the first line is read here; bash takes it byte by byte from a pipe, so the JSON behind it stays for the tool.
request=''
IFS= read -r -n 101 request || true
[[ "$request" =~ ^persona\ (config|check|apply)\ (dev|stage)\ ([a-z0-9][a-z0-9_-]{0,39})$ ]] || refuse 'the first line is not: persona <config|check|apply> <dev|stage> <stack>'
operation=${BASH_REMATCH[1]}; environment=${BASH_REMATCH[2]}; stack=${BASH_REMATCH[3]}
chain_trusted "$self_dir" && chain_trusted "$self_dir/home" || refuse 'the installation is not owned by root or can be written by others'
stacks=$CONFIG_ROOT/operators/$operator
config_file_ok "$stacks" && has -Fx -- "$stack" "$stacks" || refuse "$operator may not change the stack $stack"

# The configuration of the deployment names the stack directory; the operator does not.
config_of_stack "$environment" "$stack"
state=$STATE_ROOT/$cfg_stack
chain_trusted "$state" || refuse 'the running release was not created by deploy-root.sh; deploy once with the present set-up'
# Before anything about the stack is read: a deployment that ends now would leave this script with the tool of the former release.
if [ "$operation" = apply ]; then
  exec 9> "$state/lock"
  flock -n 9 || fail 'a deployment holds the lock'
fi
chain_trusted "$cfg_base" && path_exclusive "$cfg_base" d && there "$cfg_base/.env" && own_place "$cfg_base" .env f || refuse 'the stack directory or its .env is a link, not owned by root or can be written by others'
running=$(readlink "$cfg_base/current" 2>/dev/null) || refuse 'the stack has no running release'
[ "$running" = "$cfg_base/releases/${running##*/}" ] && running=${running##*/} && deploy_commit_ok "$running" || refuse 'current is not a link to a release'
release=$cfg_base/releases/$running
release_recorded "$running" || refuse 'the running release was not created by deploy-root.sh; deploy once with the present set-up'
tool=$release/mcr/tools/ensure-role-accounts.mjs
[ -f "$tool" ] && [ ! -L "$tool" ] || fail 'the running release has no tool for the persona mailboxes'
exec node "$tool" --host-operation "$operation" --environment "$environment" --env-file "$cfg_base/.env"
