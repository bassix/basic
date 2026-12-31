# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154
# Runner side of the forced-command protocol (#2069, #2095). Sourced by bin/deploy.sh, which has already built the array ssh_args
# (pinned host key, BatchMode, no agent forwarding, key) and validated every value it sends. Requests sent to the host:
#   hello                             protocol marker and the targets of the account (no side effect)
#   deploy dev <commit>, deploy <stage|prod> <commit> <tag>  the host fetches, verifies, builds, activates and checks the commit
# The commit is always the full 40-character id. Stack, ports, paths, repository and version are bound on the host
# (bin/deploy-root.sh); no request can choose them, and no file is sent.
# Two older kinds of host are served until v4.0.0, for dev and stage only, each with a warning: protocol 1 (the job sends the
# archive with "receive" first) and a general shell without any entry point.

DEPLOY_REMOTE_MARKER='basic-deploy-receive protocol=2'
DEPLOY_REMOTE_MARKER_ARCHIVE='basic-deploy-receive protocol=1'
DEPLOY_REMOTE_NO_SHELL_COMMAND=127
DEPLOY_REMOTE_SETUP='set the host up as in docs/deploy-host-setup.md; the old way ends with v4.0.0'

deploy_remote_warn() {
  if [ "${GITHUB_ACTIONS:-}" = true ]; then echo "::warning::deploy: $1" >&2; else echo "deploy: WARNING: $1" >&2; fi
}

# deploy_remote_required: succeeds when DEPLOY_REQUIRE_FORCED_COMMAND is true (1, true, yes, on), fails when it is unset or false
# (0, false, no, off) and ends the deployment on any other value: a typo must never switch the protection off.
deploy_remote_required() {
  local required
  required=$(printf '%s' "${DEPLOY_REQUIRE_FORCED_COMMAND:-}" | tr '[:upper:]' '[:lower:]') || { echo 'deploy: cannot read DEPLOY_REQUIRE_FORCED_COMMAND; nothing was contacted or deployed' >&2; exit 2; }
  case "$required" in
    1|true|yes|on) return 0 ;;
    ''|0|false|no|off) return 1 ;;
  esac
  echo 'deploy: DEPLOY_REQUIRE_FORCED_COMMAND must be true or false; nothing was contacted or deployed' >&2
  exit 2
}

# deploy_remote_select <user@host> <environment>: sets DEPLOY_REMOTE_MODE to verified, archive or legacy, or ends the deployment.
# Only the entry point itself answers a marker. A host without it hands the word to a login shell, which reports "command not found"
# (exit 127, no output); that is the only answer that selects the legacy path. Any other answer ends the deployment, so a hardened
# host that refuses or fails can never be talked into an older way. DEPLOY_REQUIRE_FORCED_COMMAND=true removes the legacy path. For
# prod only the present protocol exists, whatever the variables say.
deploy_remote_select() {
  local target=$1 environment=$2 answer first rc=0 errors required=0
  ! deploy_remote_required || required=1
  [ "$environment" != prod ] || required=1
  errors=$(mktemp "${TMPDIR:-/tmp}/deploy-hello.XXXXXX") || { echo 'deploy: cannot create a temporary file; nothing was contacted or deployed' >&2; exit 2; }
  answer=$(ssh "${ssh_args[@]}" -T "$target" hello </dev/null 2>"$errors") || rc=$?
  first=${answer%%$'\n'*}
  if [ "$rc" -eq 0 ] && [ "$first" = "$DEPLOY_REMOTE_MARKER" ]; then
    rm -f "$errors"
    DEPLOY_REMOTE_MODE=verified
    return 0
  fi
  if [ "$rc" -eq 0 ] && [ "$first" = "$DEPLOY_REMOTE_MARKER_ARCHIVE" ]; then
    rm -f "$errors"
    if [ "$environment" = prod ]; then
      echo 'deploy: the host does not verify the commit itself (protocol 1); production needs the present set-up (docs/deploy-host-setup.md); nothing was deployed' >&2
      exit 2
    fi
    deploy_remote_warn 'the host accepts an archive from this job instead of fetching the commit itself (protocol 1)'
    deploy_remote_warn "$DEPLOY_REMOTE_SETUP"
    DEPLOY_REMOTE_MODE=archive
    return 0
  fi
  if [ "$rc" -eq "$DEPLOY_REMOTE_NO_SHELL_COMMAND" ] && [ -z "$answer" ] && [ "$required" -eq 0 ]; then
    rm -f "$errors"
    deploy_remote_warn 'the host has no forced-command entry point; the deployment key opens a general shell there'
    deploy_remote_warn "$DEPLOY_REMOTE_SETUP"
    DEPLOY_REMOTE_MODE=legacy
    return 0
  fi
  cat "$errors" >&2
  rm -f "$errors"
  echo "deploy: the host did not answer the forced-command probe as expected (exit $rc); nothing was deployed" >&2
  [ "$required" -eq 0 ] || echo 'deploy: the general-shell path is not allowed for this deployment (production, or DEPLOY_REQUIRE_FORCED_COMMAND)' >&2
  exit 2
}

# deploy_remote_verified <user@host> <environment> <commit> [tag; required for stage and prod]: one line; the host does everything else.
deploy_remote_verified() {
  ssh "${ssh_args[@]}" -T "$1" "deploy $2 $3${4:+ $4}" </dev/null
}

# deploy_remote_archive <user@host> <dev|stage> <commit> <repository-root>: protocol 1, archive transfer, then the deployment.
deploy_remote_archive() {
  local target=$1 environment=$2 commit=$3 root=$4
  git -C "$root" archive --format=tar "$commit" | ssh "${ssh_args[@]}" -T "$target" "receive $environment $commit"
  ssh "${ssh_args[@]}" -T "$target" "deploy $environment $commit" </dev/null
}
