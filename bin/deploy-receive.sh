#!/bin/bash
# Forced command of a deployment key (#2069, #2095); installed by the host's administrator OUTSIDE every release directory, never by a
# deployment. authorized_keys: command="/usr/local/lib/<installation>/deploy-receive.sh",restrict,from="..."
# It runs as the deployment account, takes no argument, reads no configuration and touches no file. The request is
# SSH_ORIGINAL_COMMAND and is DATA: checked character by character, compared with a fixed list, never passed to a shell, eval,
# source or xargs. An accepted request goes as one line on standard input to the root-owned wrapper deploy-root.sh, which checks it
# again, fetches the commit itself and runs the release. Requests (one line, single spaces):
#   hello                            the protocol marker, the targets of this account and the checksum of the installed files
#   deploy dev <commit>              deploy the commit; <commit> is the full id (40 lowercase hexadecimal characters)
#   deploy stage <commit> <vX.Y.Z>, deploy prod <commit> <site-vX.Y.Z>  deploy this release; the host checks that the tag names the commit
# There is no request that sends a file: the host takes a release from its Git server only.
# Exit 0: done or nothing to do; 2: refused, nothing was changed; 1: everything else (bin/deploy-root.sh).
# shellcheck disable=SC1091
set +x
set -eu -o pipefail
set -f
export LC_ALL=C
self_dir=$(cd "${0%/*}" && pwd -P)
SAFE_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
SUDO=/usr/bin/sudo
# Nothing the account can write steers what follows: start again with a fixed, minimal environment. No variable and no HOME value
# skips this; the marker is an argument that only this line adds. Only the request is passed on.
if [ "${1-}" != --restarted ]; then
  cd /
  exec /usr/bin/env -i PATH="$SAFE_PATH" HOME=/ LC_ALL=C SSH_ORIGINAL_COMMAND="${SSH_ORIGINAL_COMMAND-}" "$BASH" "$self_dir/${0##*/}" --restarted "$@"
fi
shift
. "$self_dir/lib/deploy-alphabets.sh"
refuse() { echo "deploy-receive: refused: $1" >&2; exit 2; }
[ $# -eq 0 ] || refuse 'this entry point takes no argument; the targets are bound to the account'
request=${SSH_ORIGINAL_COMMAND-}
[ -n "$request" ] || refuse 'no request (an interactive login is not possible with this key)'
deploy_request_ok "$request" || refuse "the request is not one of: $DEPLOY_REQUEST_FORMS"
exec "$SUDO" -n -- "$self_dir/deploy-root.sh" < <(printf '%s\n' "$request")
