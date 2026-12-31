#!/usr/bin/env bash
# Deploy a committed release to a host (dev, stage for a version tag, prod for a project tag); never upload working-copy files or
# runtime secrets. Usage: bin/deploy.sh dev|stage|prod <sha> [--dry-run]; DEPLOY_SSH_USE_AGENT=1 uses the local SSH agent.
# Dev passes the version develop to deploy-host.sh. stage is gated (R-14-11): it must run in release.yml (GITHUB_ACTIONS=true,
# GITHUB_WORKFLOW=Release, GITHUB_REF=refs/tags/vX.Y.Z), and that local tag must resolve to exactly <sha>. The tag name
# without its leading v is the version shown by /api/health. Fail closed (#1033): DEPLOY_ENABLED_<ENV>=true plus
# DEPLOY_STACK_<ENV>, DEPLOY_NGINX_PORT_<ENV> and DEPLOY_CADDY_PORT_<ENV> are required; the starter's basic-dev/basic-stage
# are refused outside bassix/basic (bin/lib/deploy-target.sh).
# prod (#2142) is production.yml only: a run started by hand (workflow_dispatch) on a project tag site-vX.Y.Z whose commit is on
# main, by a person of DEPLOY_APPROVERS_PROD who typed the tag (DEPLOY_CONFIRM_TAG), and only its first attempt: a repeated run
# keeps the name of the approver, whoever repeats it. It has its own host, port, account, path,
# address and retention (DEPLOY_*_PROD), never those that dev and stage share, and never uses the general-shell path. The
# version is the whole tag. A dry run checks all of this before a secret exists in the job.
set +x
set -eu -o pipefail
export LC_ALL=C
die() { echo "deploy: $1" >&2; exit 2; }
env=${1:-}; release_tag=''
case "$env" in
  dev) suffix=DEV; version=develop ;;
  stage)
    suffix=STAGE
    tag_ref_re='^refs/tags/v[0-9]+\.[0-9]+\.[0-9]+$'
    [ "${GITHUB_ACTIONS:-}" = true ] && [ "${GITHUB_WORKFLOW:-}" = Release ] && [[ ${GITHUB_REF:-} =~ $tag_ref_re ]] ||
      die 'stage is release.yml only (run it from the Release workflow on a vX.Y.Z tag)'
    release_tag=${GITHUB_REF#refs/tags/}
    version=${release_tag#v}
    ;;
  prod)
    suffix=PROD
    . "$(dirname "$0")/lib/deploy-alphabets.sh"
    release_tag=${GITHUB_REF:-}; release_tag=${release_tag#refs/tags/}
    [ "${GITHUB_ACTIONS:-}" = true ] && [ "${GITHUB_WORKFLOW:-}" = Production ] && [ "${GITHUB_EVENT_NAME:-}" = workflow_dispatch ] &&
      [ "${GITHUB_REF:-}" = "refs/tags/$release_tag" ] && deploy_project_tag_ok "$release_tag" ||
      die 'prod is production.yml only (start the Production workflow by hand on a site-vX.Y.Z tag)'
    version=$release_tag
    # Who may approve is a setting of the repository; an empty list approves nobody.
    approvers=${DEPLOY_APPROVERS_PROD:-}; actor=${GITHUB_ACTOR:-}
    case "$approvers" in ''|*[!a-zA-Z0-9._,-]*) die 'DEPLOY_APPROVERS_PROD must list the logins that may approve, separated by commas without spaces' ;; esac
    case "$actor" in ''|*[!a-zA-Z0-9._-]*) die 'the person who started the run is unknown' ;; esac
    case ",$approvers," in *",$actor,"*) ;; *) die "$actor may not approve a production deployment (DEPLOY_APPROVERS_PROD)" ;; esac
    [ "${DEPLOY_RUN_ATTEMPT:-}" = 1 ] || die 'an approval counts for one run only and a repeated run is not approved; start a new run of the Production workflow'
    [ "${DEPLOY_CONFIRM_TAG:-}" = "$release_tag" ] || die "the typed tag does not equal the tag of this run, $release_tag; nothing was contacted"
    ;;
  *) die 'target must be dev, stage (release.yml only) or prod (production.yml only)' ;;
esac
[ $# -ge 2 ] && [ $# -le 3 ] || die 'usage: bin/deploy.sh dev|stage|prod <sha> [--dry-run]'
case "$2" in ''|*[!0-9a-f]*) die 'SHA must be hexadecimal' ;; esac
[ ${#2} -ge 7 ] && [ ${#2} -le 40 ] || die 'SHA must contain 7 to 40 characters'
dry=0
if [ $# -eq 3 ]; then [ "$3" = --dry-run ] || die 'unknown option'; dry=1; fi
if [ "$env" = prod ]; then
  host_var=DEPLOY_HOST_PROD; port_var=DEPLOY_PORT_PROD; user_var=DEPLOY_USER_PROD; keep_var=DEPLOY_KEEP_PROD
  path_var=DEPLOY_PATH_PROD; url_var=DEPLOY_URL_PROD
else
  host_var=DEPLOY_BASSLAB_HOST; port_var=DEPLOY_BASSLAB_PORT; user_var=DEPLOY_BASSLAB_USER; keep_var=DEPLOY_BASSLAB_KEEP
  path_var=DEPLOY_BASSLAB_PATH_$suffix; url_var=DEPLOY_BASSLAB_URL_$suffix
fi
# Fail closed (#1033): the repository enables a target explicitly and names its own stack and ports; nothing defaults.
enabled_var=DEPLOY_ENABLED_$suffix; stack_var=DEPLOY_STACK_$suffix; nginx_var=DEPLOY_NGINX_PORT_$suffix; caddy_var=DEPLOY_CADDY_PORT_$suffix
[ "${!enabled_var:-}" = true ] || die "$env deploy is not enabled for this repository (set the variable $enabled_var=true together with $stack_var, $nginx_var and $caddy_var); nothing was contacted"
for name in "$host_var" "$port_var" "$user_var" "$path_var" "$url_var" "$keep_var"; do
  [ -n "${!name:-}" ] || die "Missing key $name"
done
host=${!host_var}; port=${!port_var}; user=${!user_var}
base=${!path_var}; url=${!url_var%/}; keep=${!keep_var}
case "$host:$user" in *[!a-zA-Z0-9._:-]*|[-:]*|*:-*) die 'invalid SSH host or user' ;; esac
case "$port:$keep" in *[!0-9:]*|:*) die 'port and retention must be numeric' ;; esac
[ ${#port} -le 5 ] && [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || die 'invalid SSH port'
[ ${#keep} -le 3 ] && [ "$keep" -ge 2 ] || die 'retention must be between 2 and 999'
keep=$((10#$keep))
stack=${!stack_var:-}; nginx_port=${!nginx_var:-}; caddy_port=${!caddy_var:-}
. "$(dirname "$0")/lib/deploy-target.sh"
. "$(dirname "$0")/lib/deploy-alphabets.sh"
. "$(dirname "$0")/lib/deploy-remote.sh"
repository=$(deploy_repository "${DEPLOY_REPOSITORY_URL:-}")
deploy_target_check "$env" "$repository" "$stack" "$nginx_port" "$caddy_port" || exit 2
case "$base" in /*/"$stack") ;; *) die "$env path must be absolute and end in /$stack" ;; esac
deploy_base_path_ok "$base" "$stack" || die "invalid $env path"
case "$url" in https://*) ;; *) die "$env URL must use HTTPS" ;; esac
deploy_https_origin_ok "$url" || die "$env URL must be an HTTPS origin"
root=$(cd "$(dirname "$0")/.." && pwd)
sha=$(git -C "$root" rev-parse --verify "$2^{commit}") || die 'commit not found'
if [ "$env" = stage ]; then
  tag_sha=$(git -C "$root" rev-parse --verify --quiet "refs/tags/$release_tag^{commit}") || die "stage is release.yml only (tag $release_tag not found)"
  [ "$tag_sha" = "$sha" ] || die "stage is release.yml only (tag $release_tag does not resolve to $sha)"
  # Two release tags on one commit: only the run of the newer one deploys. The host compares the tag too, an older host sees the commit only.
  newest_tag=$(git -C "$root" tag --points-at "$sha" | sed -nE 's/^v([0-9]+\.[0-9]+\.[0-9]+)$/\1/p' | sort -t . -k1,1n -k2,2n -k3,3n | tail -n 1) ||
    die 'cannot read the release tags of this commit'
  if [ "$version" != "$newest_tag" ]; then echo "skipped: newer deploy exists (v$newest_tag names the same commit)"; exit 0; fi
elif [ "$env" = prod ]; then
  tag_sha=$(git -C "$root" rev-parse --verify --quiet "refs/tags/$release_tag^{commit}") || die "tag $release_tag not found"
  [ "$tag_sha" = "$sha" ] || die "tag $release_tag does not resolve to $sha"
  # An annotated tag says who made the release and when (R-41-40). The host asks the Git server for the same.
  tag_kind=$(git -C "$root" cat-file -t "refs/tags/$release_tag") || die "cannot read the kind of tag $release_tag"
  [ "$tag_kind" = tag ] || die "tag $release_tag is not annotated; set a release with git tag -a (docs/build-out-guide.md, Release of a project)"
  # Provenance: branch protection put the commit on main after a green pull request. A tag on anything else is not a release.
  on_main=0; git -C "$root" merge-base --is-ancestor "$sha" refs/remotes/origin/main 2>/dev/null || on_main=$?
  case "$on_main" in 0) ;; 1) die "the commit of $release_tag is not on main" ;; *) die "cannot check whether the commit of $release_tag is on main" ;; esac
fi
if [ "$dry" -eq 1 ]; then
  echo "DRY RUN: $env -> $user@$host:$port $base"
  echo "The host fetches $sha itself, checks its origin and unpacks it to releases/$sha; keep host .env"
  echo "Version $version; build php nginx node on host as sha-${sha:0:12}; log image IDs; no registry"
  if [ "$env" = prod ]; then
    echo "Approved by $actor. Before activation: $release_tag must be the newest project tag and name this commit, otherwise the deployment is refused"
    page=/
  else
    echo 'Before activation: verify remote develop head (dev) or latest stable tag (stage); skip obsolete deploys'
    page=/en
  fi
  echo 'docker-list.sh --env-file <host .env> --compose-args; backup, migrate, app:seed while the previous release serves; up -d --no-build --wait'
  echo "current -> releases/$sha; curl --cacert <Caddy CA> $url$page and $url/api/health (must report version $version and commit ${sha:0:12})"
  echo "On failure: restore previous release/images, exit non-zero; retain $keep releases and their images"
  exit 0
fi
# An archived host script from before the guard would ignore the repository argument.
host_script=$(git -C "$root" show "$sha:bin/deploy-host.sh") || die 'cannot read bin/deploy-host.sh of this commit'
case $'\n'$host_script$'\n' in *$'\n# Deployment freshness guard v1.\n'*) ;; *) die 'release has no deployment freshness guard; use a guarded revision' ;; esac
remote_url=${DEPLOY_REPOSITORY_URL:-$(git -C "$root" config --get remote.origin.url 2>/dev/null)} ||
  die 'cannot read the repository origin. Set DEPLOY_REPOSITORY_URL'
# No embedded credentials or shell metacharacters cross the SSH command boundary.
deploy_repository_url_ok "$remote_url" || die 'DEPLOY_REPOSITORY_URL must be a credential-free HTTPS repository URL'
known=${DEPLOY_SSH_KNOWN_HOSTS_FILE:-}
[ -n "$known" ] && [ -f "$known" ] || die 'Missing DEPLOY_SSH_KNOWN_HOSTS_FILE'
ssh_args=(-o BatchMode=yes -o ForwardAgent=no -o ServerAliveInterval=30 -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$known" -p "$port")
if [ "${DEPLOY_SSH_USE_AGENT:-0}" != 1 ]; then
  [ -f "${DEPLOY_SSH_KEY_FILE:-}" ] || die 'Missing DEPLOY_SSH_KEY_FILE (or set DEPLOY_SSH_USE_AGENT=1)'
  ssh_args+=(-o IdentitiesOnly=yes -i "$DEPLOY_SSH_KEY_FILE")
fi
# The host fetches and verifies the commit itself (#2095). Older hosts are served until v4.0.0, dev and stage only.
deploy_remote_select "$user@$host" "$env"
case "$DEPLOY_REMOTE_MODE" in
  verified) deploy_remote_verified "$user@$host" "$env" "$sha" "$release_tag"; exit $? ;;
  archive) deploy_remote_archive "$user@$host" "$env" "$sha" "$root"; exit $? ;;
esac
# All interpolated remote arguments have restricted alphabets above; no eval or sourced .env.
# Only release extraction uses a readable source-file mask; the host environment and deploy retain their private mask.
# flock covers extraction, build, activation, rollback and cleanup, including manual deploys.
remote="set -eu; (umask 022; mkdir -p '$base/tmp' '$base/releases');
flock -n '$base/tmp/deploy.lock' bash -c '
set -eu
export DEPLOY_NEW_RELEASE=0
if [ ! -d $base/releases/$sha ]; then
  export DEPLOY_NEW_RELEASE=1
  (
    umask 022
    rm -rf $base/tmp/$sha.unpack
    mkdir $base/tmp/$sha.unpack
    tar --no-same-permissions -xf - -C $base/tmp/$sha.unpack
    mv $base/tmp/$sha.unpack $base/releases/$sha
  )
else cat >/dev/null; fi
exec bash $base/releases/$sha/bin/deploy-host.sh $base $sha $url $keep $version $env $remote_url $stack $nginx_port $caddy_port $repository
'"
git -C "$root" archive --format=tar "$sha" | ssh "${ssh_args[@]}" "$user@$host" "$remote"
