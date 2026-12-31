#!/usr/bin/env bash
# Deployment freshness guard v1.
# Maintenance through public checks v1.
# Host half of deploy.sh; invoked only under its SSH deployment lock, from the archived release.
# Usage: deploy-host.sh <base> <sha> <url> <keep> <version> <dev|stage|prod> <repository-url> <stack> <nginx-port> <caddy-port> <repository> [verified|back].
# "verified" is the word of bin/deploy-root.sh (#2095): it fetched this commit itself and checked its origin under its own lock, so the
# freshness check below is not repeated. prod runs in no other way. "back" is the word of an administrator on the host who returns to a release
# that is still there (docs/cd.md, Go back to the previous release): it starts the kept images and touches neither schema nor data.
# The stack, ports and repository come from the repository's own configuration (#1033); there is no default and no
# starter stack name in this script. A missing value or the starter's stack outside bassix/basic is refused.
# deploy.sh passes the tag name without its leading v as version for stage and the whole project tag (site-vX.Y.Z) for prod.
# bin/lib/deploy-root-config.sh (host_script), installed on the host, calls this script and can be older or newer than it: the twelve arguments keep
# their order and meaning, and a new one gets a default here.
# The images are built for the SHA (a completed build is reused on a rerun), the stack is started, migrated and seeded, and
# /api/health must report version and commit. Backup and migration run while the previous release still serves (#2602).
set +ax
set -eu -o pipefail
umask go-w # an account whose group may write would leave files here that the next deployment refuses (own_place)
base=$1; sha=$2; url=$3; keep=$4; env=${6:-}
. "$(dirname "$0")/lib/deploy-alphabets.sh"
export APP_VERSION="${5:-develop}"
deploy_version_ok "$APP_VERSION" || {
  echo 'Invalid version: start with a letter or digit, then only 0-9, A-Z, a-z, dot, underscore or hyphen (max 40 characters)' >&2
  exit 1
}
export APP_COMMIT="${sha:0:12}"
case "$env" in
  dev|stage) export APP_COOKIE_SUFFIX="-$env" ;;
  prod) deploy_project_tag_ok "$APP_VERSION" || { echo 'Production deploys a project release only: the version must be site-vX.Y.Z' >&2; exit 1; } ;;
  *) echo 'Environment must be dev, stage or prod' >&2; exit 1 ;;
esac
# bin/lib/deploy-root-config.sh looks for this assignment of origin_check: a script without it does not know the words.
stack=${8:-}; nginx_port=${9:-}; caddy_port=${10:-}; repository_name=${11:-}; origin_check=${12:-remote}
case "$origin_check" in
  verified|back) ;;
  remote) [ "$env" != prod ] || { echo 'Production is deployed through bin/deploy-root.sh only (docs/deploy-host-setup.md)' >&2; exit 1; } ;;
  *) echo 'The last argument must be verified, back or absent' >&2; exit 1 ;;
esac
. "$(dirname "$0")/lib/deploy-target.sh"
. "$(dirname "$0")/lib/worker-pause.sh"
. "$(dirname "$0")/lib/stack-work.sh"
. "$(dirname "$0")/lib/deploy-log.sh"
# These as well come with this script and not with the release: it can handle an older one, which has fewer functions (deploy-admin.sh again and back).
. "$(dirname "$0")/_project.sh"
. "$(dirname "$0")/lib/compose-defaults.sh"
. "$(dirname "$0")/lib/backup-copy.sh"
. "$(dirname "$0")/lib/image-permissions.sh"
deploy_target_check "$env" "$repository_name" "$stack" "$nginx_port" "$caddy_port" || exit 1
release="$base/releases/$sha"
if [ "$origin_check" = back ]; then
  [ "$(note_line "$release/.deploy-version")" = "$APP_VERSION" ] && [ -L "$base/current" ] && runs=$(readlink "$base/current") && [ "$runs" != "$release" ] || {
    echo "Cannot go back to $sha: it must be a release that has run here as $APP_VERSION and does not run now" >&2; exit 1
  }
fi
# Descriptor 4 belongs to the wrapper. A surviving Compose process holds its lock even after SIGKILL.
progress() {
  phase=$1
  # Only the initial handshake is required. Later reports must never decide a migration.
  [ "${DEPLOY_REPORT:-}" = 1 ] || return 0
  { printf '%s\n' "$phase" >&4; } 2>/dev/null && return 0
  [ "$phase" = start ] || return 0
  echo "Cannot write to the file 'progress' in the deployment state directory, so nothing was changed." >&2
  return 1
}
retry=$(deploy_retry "$env" "$sha" "$stack" "${DEPLOY_ADMIN_ACTION:-}")
progress start
stack_places_ok "$base" || exit 1
confirmation_note="$base/.deploy-confirmations"
if [ "${DEPLOY_ADMIN_ACTION:-}" != restore ] && there "$confirmation_note"; then
  echo "Unfinished module confirmation cleanup in $confirmation_note. Follow docs/cd.md before deploying again. Nothing was changed." >&2
  exit 1
fi
# From here on everything is in a file on this host, and the caller gets a copy: a cancelled job or a lost connection changes nothing.
deploy_log_start "$base/logs" "${sha:0:12}" 20 || { echo "Cannot write the log of the deployment in $base/logs (full disk or missing rights); nothing was changed" >&2; exit 1; }
if [ "${DEPLOY_RECOVERY:-}" = 1 ]; then
  { printf 'log %s %s\nstart\n' "${deploy_log##*/}" "$deploy_log_copier" >&4; } 2>/dev/null || true
fi
echo "Log on this host: $deploy_log"
script_release=$(cd "$(dirname "$0")/.." && pwd)
cd "$release"
ENV_FILE="$base/.env"
[ -f "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || { echo 'Missing host .env, or it cannot be read' >&2; exit 1; }
db=$(env_get DB mariadb)
# A successful production deployment leaves this mark: a dev or stage deployment never reaches its stack, whatever its variables say.
environment_mark="$base/.deploy-environment"
if there "$environment_mark"; then
  bound=$(note_line "$environment_mark") || { echo "Cannot read in $environment_mark to which environment this stack belongs; nothing was changed. Its only line is dev, stage or prod" >&2; exit 1; }
  [ "$bound" = "$env" ] || { echo "Refusing: the stack in $base belongs to the environment $bound, not to $env" >&2; exit 1; }
fi
APP_CONTENT_MODEL=$(env_value "$ENV_FILE" APP_CONTENT_MODEL) || { [ "$?" = 1 ] && APP_CONTENT_MODEL=v3; } || { echo 'The host .env cannot be read' >&2; exit 1; }
export APP_CONTENT_MODEL
. docker/php/content-model.sh
content_model_apply "$release"
docker_mode=$(env_get DOCKER_MODE)
case "$docker_mode" in prod|staging) ;; *) echo 'Deploy requires prod or staging Compose mode' >&2; exit 1 ;; esac
[ "$env" != stage ] || [ "$docker_mode" = staging ] || { echo 'Stage requires staging Compose mode' >&2; exit 1; }
[ "$env" != prod ] || [ "$docker_mode" = prod ] || { echo 'Production requires prod Compose mode' >&2; exit 1; }
# Compose gives the invoking shell precedence over its env file. Keep the validated mode for every service.
export DOCKER_MODE="$docker_mode"
[ "$(env_get APP_NAME)" = "$stack" ] && [ "$(env_get IMAGE_REPOSITORY)" = "$stack" ] && [ "$(env_get NGINX_PORT)" = "$nginx_port" ] && [ "$(env_get CADDY_PORT)" = "$caddy_port" ] || {
  echo "Refusing a stack outside $stack (APP_NAME, IMAGE_REPOSITORY) / ports $nginx_port, $caddy_port" >&2; exit 1;
}
# docker-list owns selection and reads APP_NAME from the host .env. Paths are restricted by deploy.sh. A former release brings a docker-list of its own,
# which can take a default for what it could not read. So the answer has to name this stack, and on stage the mail catcher.
compose_files() { # sets compose for the release in the working directory
  local args index found=0
  args=$(bin/docker-list.sh --env-file "$ENV_FILE" --compose-args) || { echo 'Cannot read which Compose files this release needs' >&2; return 1; }
  case "$docker_mode $args " in "$docker_mode -p $stack "*) ;; *) echo "The Compose files of this release are not those of $stack" >&2; return 1 ;; esac
  case "$docker_mode $args " in prod\ *|*docker-compose.mailer.yml\ *) ;; *) echo 'The Compose files of this release have no mail catcher, so stage would send real mail' >&2; return 1 ;; esac
  read -r -a compose <<< "$args"
  # A release older than the page binds its own file even when CADDY_CONFIG_FILE is set.
  # For such a target use the script's service and configuration as a pair.
  edge_release=$PWD
  if { [ "$PWD" = "$release" ] && [ "$PWD" != "$script_release" ]; } || ! grep -qF 'handle @maintenance {' docker/caddy/Caddyfile; then
    edge_release=$script_release
    grep -qF 'handle @maintenance {' "$edge_release/docker/caddy/Caddyfile" || return 1
    for index in "${!compose[@]}"; do
      case "${compose[index]}" in
        */docker-compose.caddy.yml|docker-compose.caddy.yml)
          compose[index]="$edge_release/docker-compose.caddy.yml"; found=1 ;;
      esac
    done
    [ "$found" = 1 ] || { echo 'Cannot select the maintenance service for this release' >&2; return 1; }
  fi
}
compose_files || exit 1
dc() { docker compose "${compose[@]}" "$@"; }
# Caddy shows the page while everything behind it is replaced, so an ordinary deployment must not replace Caddy itself. Compose does that when a setting
# of the container changes, and the path of a mounted file is one. So Caddy mounts its configuration from the stack directory, under the checksum
# of the content, and not from the release.
file_sum() { if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1"; else shasum -a 256 < "$1"; fi | cut -d' ' -f1; }
caddy_anew=''
caddy_config() { # $1 release directory: sets CADDY_CONFIG_FILE for docker-compose.caddy.yml
  local sum file
  sum=$(file_sum "$1/docker/caddy/Caddyfile") && [ -n "$sum" ] && own_place "$base" caddy d || return 1
  [ -d "$base/caddy" ] || (umask 022; mkdir "$base/caddy") || return 1
  own_place "$base/caddy" "$sum" f || return 1
  file=$base/caddy/$sum
  if [ -f "$file" ] && [ "$(file_sum "$file")" != "$sum" ]; then caddy_anew=--force-recreate; fi # somebody has changed it, and Caddy may run with that
  if [ ! -f "$file" ] || [ -n "$caddy_anew" ]; then
    (umask 022; cat "$1/docker/caddy/Caddyfile" > "$base/tmp/caddy-config") && give_name "$base/tmp/caddy-config" "$file" || return 1
  fi
  export CADDY_CONFIG_FILE=$file
}
# The same mode-derived noindex default as make dev and docker-up (#1210); an explicit host .env value wins, production stays off.
ROBOTS_NOINDEX=$(derive_robots_noindex "$docker_mode") || exit 1; export ROBOTS_NOINDEX
# Transport security follows the target, not the mode: dev and stage never bind a browser for a year, also when their .env was copied
# from production.
public_origin=$(env_get APP_PUBLIC_BASE_URL)
if [ "$env" = prod ]; then
  HSTS_POLICY=$(derive_hsts_policy prod "$public_origin") || exit 1
else
  case "${HSTS_POLICY:-$(env_get HSTS_POLICY)}" in ''|off) ;; *) echo 'Notice: HSTS_POLICY is ignored: only production sends Strict-Transport-Security' ;; esac
  HSTS_POLICY=off
fi
export HSTS_POLICY
# Direct HTTP would bypass the maintenance mark. Pin the checked values for Compose, also on rollback.
NGINX_HTTP_REDIRECT=$(env_get NGINX_HTTP_REDIRECT auto)
APP_PUBLIC_BASE_URL=$public_origin
export NGINX_HTTP_REDIRECT APP_PUBLIC_BASE_URL
require_redirect() {
  local redirect
  redirect=$(sh "$1/docker/nginx/entrypoint-http-redirect.sh" --action) && [ "$redirect" = redirect ] && return 0
  echo "The published HTTP port of ${1##*/} does not redirect or could not be checked. Deploy requires the nginx redirect script, an HTTPS APP_PUBLIC_BASE_URL and NGINX_HTTP_REDIRECT=auto. Forward visitors to Caddy over HTTPS" >&2
  return 1
}
require_redirect "$release" || exit 1
public_host=''
if [ "$env" = prod ]; then
  public_host=${public_origin#https://}; public_host=${public_host%%[:/]*}
  hsts_notice "$public_origin"
fi
export IMAGE_TAG="sha-${sha:0:12}"
# Caddy must serve and publish the LAN origin of the health check; the host .env may override these values. Production publishes
# Caddy on the loopback address unless the host .env says otherwise, and also answers the public host an outer proxy forwards.
caddy_bind=$(env_get CADDY_BIND)
[ "$env" = prod ] || [ -n "$caddy_bind" ] || export CADDY_BIND=0.0.0.0
origin=${url#https://}; origin_host=${origin%%:*}
site_address=$(env_get CADDY_SITE_ADDRESS)
# The value of the template names no public host, so production treats it as unset.
[ "$env" != prod ] || [ "$site_address" != 'localhost:8443, 127.0.0.1:8443' ] || site_address=''
if [ -z "$site_address" ]; then
  CADDY_SITE_ADDRESS='localhost:8443, 127.0.0.1:8443'
  for name in "$origin_host" $public_host; do
    case ", $CADDY_SITE_ADDRESS," in *", $name:8443,"*) ;; *) CADDY_SITE_ADDRESS="$CADDY_SITE_ADDRESS, $name:8443" ;; esac
  done
  export CADDY_SITE_ADDRESS
  export CADDY_DEFAULT_SNI="$origin_host"
fi
# Two stacks on one host need distinct edge blocks, otherwise Docker refuses the second network ("Pool overlaps"). Each
# EDGE_* key is resolved on its own: a value in the host .env wins, except that stage and prod treat the .env.dist defaults
# (172.30.250.0/29, .2, .3) as unset because they are the dev block; a missing key gets the block of its target (dev
# 172.30.250, stage 172.30.251, prod 172.30.252) or, for the addresses, the network address of the resolved subnet plus 2 (Caddy) and 3
# (nginx), so that nginx's trusted forwarding peer always lies inside the edge subnet, also for a block such as 10.99.0.8/29.
case "$env" in dev) edge_block=172.30.250 ;; stage) edge_block=172.30.251 ;; prod) edge_block=172.30.252 ;; esac
edge_subnet=$(env_get EDGE_SUBNET); edge_caddy=$(env_get EDGE_CADDY_ADDR); edge_nginx=$(env_get EDGE_NGINX_ADDR)
if [ "$env" != dev ]; then
  [ "$edge_subnet" != 172.30.250.0/29 ] || edge_subnet=''
  [ "$edge_caddy" != 172.30.250.2 ] || edge_caddy=''
  [ "$edge_nginx" != 172.30.250.3 ] || edge_nginx=''
fi
[ -n "$edge_subnet" ] || edge_subnet="$edge_block.0/29"
edge_net=${edge_subnet%/*}; edge_prefix=${edge_net%.*}; edge_last=${edge_net##*.}
case "$edge_last" in ''|*[!0-9]*) echo "EDGE_SUBNET must be an IPv4 block a.b.c.d/p, got $edge_subnet" >&2; exit 1 ;; esac
[ -n "$edge_caddy" ] || edge_caddy="$edge_prefix.$((edge_last + 2))"
[ -n "$edge_nginx" ] || edge_nginx="$edge_prefix.$((edge_last + 3))"
export EDGE_SUBNET="$edge_subnet" EDGE_CADDY_ADDR="$edge_caddy" EDGE_NGINX_ADDR="$edge_nginx"
repository=$(env_get IMAGE_REPOSITORY basic)
MEDIA_VOLUME_PATH=$(env_get MEDIA_VOLUME_PATH ./docker-data/media)
case "$MEDIA_VOLUME_PATH" in /*) ;; *) MEDIA_VOLUME_PATH="$base/$MEDIA_VOLUME_PATH" ;; esac
MAIL_VOLUME_PATH=$(env_get MAIL_VOLUME_PATH ./docker-data/mail)
case "$MAIL_VOLUME_PATH" in /*) ;; *) MAIL_VOLUME_PATH="$base/$MAIL_VOLUME_PATH" ;; esac
export MEDIA_VOLUME_PATH MAIL_VOLUME_PATH
# Only a readable ledger without the journal name proves a former writer.
serving_writer() {
  local ledger=$1/backend/src/Core/Newsletter/Infrastructure/Retention/FilesystemNewsletterErasureLedger.php
  records_withdrawals=false
  [ -n "$1" ] || return 0
  if grep -F newsletter-withdrawals.jsonl "$ledger" >/dev/null; then
    records_withdrawals=true
  elif [ "$?" -ne 1 ]; then
    echo "Cannot check newsletter withdrawals in $ledger" >&2
    return 1
  fi
}
previous='' by_hand=0
# Stands while the first deployment can have containers: without a release they are then its remains, not a stack set up by hand. A first
# deployment that ends without any takes it away again, because somebody may set the stack up by hand after that.
first_mark="$base/.deploy-first"
# Without a release this is a first deployment, and a failure of that stops the whole stack. So a look-up that failed must not look like one.
running=$(host_state -L "$base/current")
if [ "$running" = present ]; then
  previous=$(readlink "$base/current") || { echo "Cannot read $base/current; nothing was changed" >&2; exit 1; }
  [ "$previous" = "$base/releases/${previous##*/}" ] && deploy_commit_ok "${previous##*/}" || { echo 'Invalid current symlink' >&2; exit 1; }
  [ -d "$previous" ] || { echo 'Previous release is missing' >&2; exit 1; }
  # Automatic rollback starts the retained images without entering this script again.
  if [ "$previous" != "$release" ]; then require_redirect "$previous" || exit 1; fi
elif [ "$running" != absent ]; then
  echo "$base/current is not a link to a release, or it cannot be looked up; nothing was changed" >&2; exit 1
else
  # A failed first deployment stops the stack. That must never happen to a site that somebody set up by hand and that is live.
  existing=$(docker ps -aq --filter "label=com.docker.compose.project=$stack") || { echo 'Cannot list the containers of the stack' >&2; exit 1; }
  # Dev and stage go on: they continue an interrupted first deployment, and they take over containers set up by hand if the new release passes its check.
  [ "$env" = prod ] || [ -z "$existing" ] || there "$first_mark" || by_hand=1
  [ "$env" != prod ] || [ -z "$existing" ] || ! there "$first_mark" || {
    echo "Refusing: the first deployment of $stack was interrupted and left containers; nothing was changed. Remove them with: docker compose -p $stack down (the volumes stay). Then start a new run" >&2
    exit 1
  }
  [ "$env" != prod ] || [ -z "$existing" ] || {
    echo "Refusing: containers of $stack exist, but no release of this pipeline is current; nothing was changed. See docs/cd.md, Adopt a stack that was set up by hand" >&2
    exit 1
  }
fi
serving_writer "$previous" || exit 1
switch_current() {
  # One chain, because on_exit calls it without "set -e": a new link inside the directory of an old one would be moved into its place.
  rm -f "${base:?}/tmp/current.next" && ln -s "$1" "$base/tmp/current.next" && give_name "$base/tmp/current.next" "$base/current"
}
health_get() { # $1: path, then further curl options; the body goes to stdout, retries cover the start of the containers
  local path=$1; shift
  curl --fail --silent --show-error --cacert "$base/tmp/caddy-ca.crt" \
    --connect-timeout 5 --max-time 20 --retry 6 --retry-delay 5 --retry-all-errors "$@" "$url$path"
}
# dev and stage ask for the English start page. A production site may not offer English, so prod starts at / and follows the
# redirect to the start page of its default language, on the same origin only (the certificate of another one is not trusted).
health_page() {
  if [ "$env" = prod ]; then health_get / --location --max-redirs 3 --proto-redir =https; else health_get /en; fi
}
# Visitors of production come with the public host, which the checked address does not name: Caddy must hold a certificate for it
# (CADDY_SITE_ADDRESS) and the rendering server must accept it (NG_ALLOWED_HOSTS). The request goes to the Caddy of this stack.
public_failure() {
  echo "Health check: the stack does not answer for the public host $public_host. In the host .env CADDY_SITE_ADDRESS must be empty or name $public_host:8443 beside 127.0.0.1:8443, and NG_ALLOWED_HOSTS must name $public_host" >&2
}
health_public() {
  [ "$env" = prod ] || return 0
  local port=${origin#"$origin_host"}
  port=${port#:}
  curl --fail --silent --show-error --cacert "$base/tmp/caddy-ca.crt" --connect-timeout 5 --max-time 20 --retry 2 --retry-delay 5 --retry-all-errors \
    --location --max-redirs 3 --proto-redir =https --connect-to "$public_host::$origin_host:${port:-443}" "https://$public_host/" >/dev/null || {
    public_failure
    return 1
  }
}
# The page must answer, and /api/health must report the version and commit just deployed (not a stale container).
reports_release() { # $1: body of /api/health
  local body
  body=$(printf '%s' "$1" | tr -d ' \t\r\n')
  case "$body" in *"\"version\":\"$APP_VERSION\""*"\"commit\":\"$APP_COMMIT\""* | *"\"commit\":\"$APP_COMMIT\""*"\"version\":\"$APP_VERSION\""*) return 0 ;; esac
  echo "Health check: /api/health does not report version $APP_VERSION and commit $APP_COMMIT" >&2
  return 1
}
health() {
  dc cp caddy:/data/caddy/pki/authorities/local/root.crt "$base/tmp/caddy-ca.crt" || return 1
  local body page
  if [ "$marked" = 0 ]; then
    page=$(dc exec -T caddy sh -c "[ ! -e $maintenance_mark ] || echo on" 2>/dev/null) || {
      echo 'Cannot read the maintenance mark from Caddy' >&2; return 1
    }
    [ -z "$page" ] || marked=1
  fi
  # In the EXIT trap a bare return can inherit the failed deployment's status.
  if [ "$marked" = 1 ]; then maintenance_end; return "$?"; fi
  health_page >/dev/null || return 1
  health_public || return 1
  body=$(health_get /api/health) || return 1
  reports_release "$body"
}
# Caddy answers 503 during the switch (#2757). The mark goes on earlier for migrations that a
# release names in backend/migrations/needs-maintenance.txt, or a project in its own project/ directories: those remove, rename or
# narrow something, so the previous release cannot serve on the new schema. From the first such migration on no older release is started
# any more, and the page stays until a release that knows the migration has passed its check. The note below remembers this
# across deployments: the release, the backup from before the migration and the names, one per line.
maintenance_mark=/data/maintenance/on
maintenance_note="$base/.deploy-maintenance"
declared_migrations() { # $1 release directory: the names, one per line; fails when a list cannot be read
  local lists names name files
  there "$1/backend/migrations" || return 0
  lists=$(find "$1/backend/migrations" \( -path "$1/backend/migrations/needs-maintenance.txt" -o -path "$1/backend/migrations/*/project/needs-maintenance.txt" \) -print) || return 1
  [ -n "$lists" ] || return 0
  # A list without a migration has its comments, and what it names is a file of this release: an empty or a cut one must not read like "nothing breaks".
  names=$(printf '%s\n' "$lists" | { while IFS= read -r list; do [ -s "$list" ] && cat "$list" || exit 1; echo; done; } |
    sed -e 's/#.*//' -e 's/[[:space:]]//g' -e '/^$/d' | LC_ALL=C sort -u) || return 1
  for name in $names; do
    files=$(find "$1/backend/migrations" -name "$name.php" -print) && [ -n "$files" ] || { echo "The release ${1##*/} lists $name in a needs-maintenance.txt and has no such migration" >&2; return 1; }
    printf '%s\n' "$name"
  done
}
# Of the listed migrations of release $1 the ones that release $2 cannot serve on. The list says that a migration breaks something, the files say who
# knows it: a release from before the lists has the files and names nothing.
migrations_unknown_to() { # $1 release directory with the list, $2 the other release directory; fails when it cannot tell
  local name names
  names=$(declared_migrations "$1") || { echo "Cannot read which migrations of ${1##*/} need the maintenance page" >&2; return 1; }
  for name in $names; do
    if migration_known "$1" "$db" "$name" && ! migration_known "$2" "$db" "$name"; then printf '%s\n' "$name"; fi
  done
}
maintenance_note_value() { closed_note "$maintenance_note" "$1"; } # $1 release, backup or migration
note_is_over() { # $1 release directory: it knows every migration of the note
  local name names
  names=$(maintenance_note_value migration) && [ -n "$names" ] || return 1
  for name in $names; do migration_known "$1" "$db" "$name" || return 1; done
}
# The releases that lie here, one name per line. Not with a glob: that never fails, and a folder that cannot be read would be one without releases.
releases_here() {
  local all name
  all=$(ls -A "$base/releases") || { echo "Cannot list $base/releases" >&2; return 1; }
  for name in $all; do ! deploy_commit_ok "$name" || printf '%s\n' "$name"; done
}
# The listed migrations that have run here and that the release that comes does not have: it cannot serve on this schema. What the running release has has
# run. Every release that has run here is asked for its list, because a line can have been added later. After a restored backup the running release is one from
# before the migration, so nothing is held against the next one.
migrations_taken_back() {
  local here dir names name all=''
  here=$(releases_here) || return 1
  for name in $here; do
    dir=$base/releases/$name
    # One that was refused, or that never passed its check, must not stand in the way of the next one.
    there "$dir/.deploy-version" || continue
    names=$(declared_migrations "$dir") || {
      echo "Cannot read which migrations of ${dir##*/} need the maintenance page, and that release has run here. Nothing was changed. If it is an old one that nobody goes back to, move $dir away and start again" >&2; return 1
    }
    all=$all$'\n'$names
  done
  # Not in the head of the loop: there a sort that fails is an empty list, and an empty list lets the release through.
  names=$(printf '%s\n' "$all" | LC_ALL=C sort -u) || { echo 'Cannot sort the listed migrations; nothing was changed' >&2; return 1; }
  for name in $names; do
    if migration_known "$previous" "$db" "$name" && ! migration_known "$release" "$db" "$name"; then printf '%s\n' "$name"; fi
  done
}
# Can the running Caddy show the page? yes; no, it is older than the page; down, no Caddy runs, so no visitor gets an answer anyway; nothing when nobody
# knows. That is not "no": with a Caddy that could show it, visitors would meet the errors of the old code on the new schema.
page_known() {
  local answer running
  answer=$(dc exec -T caddy sh -c 'grep -qF /data/maintenance /etc/caddy/Caddyfile; case $? in 0) echo yes ;; 1) echo no ;; esac' 2>/dev/null) || answer=''
  if [ -z "$answer" ] && running=$(awake "$stack" 2>/dev/null); then
    case $'\n'$running$'\n' in *$'\n'"${stack}_caddy"$'\n'*) ;; *) answer=down ;; esac
  fi
  printf '%s' "$answer"
}
mark_command="mkdir -p ${maintenance_mark%/*} && touch $maintenance_mark && sync -f $maintenance_mark"
maintenance_page() { # fails when the running Caddy does not know the page yet
  [ "$(page_known)" = yes ] && dc exec -T caddy sh -c "$mark_command" || return 1
  if [ "${DEPLOY_ADMIN_ACTION:-}" = restore ]; then
    # Restore owns the stack lock and has consent. Only the restored release may start workers after health passes.
    workers_closed=1
    workers_pause "$stack" "$maintenance_note" && workers_persist_stop "$stack" || {
      echo 'Cannot keep workers stopped during restore. Check both workers and Docker storage before retrying.' >&2
      return 1
    }
  fi
}
# The page goes off only when the new release answers inside at https://127.0.0.1:8443. If Caddy does not serve this address, the page would stay for
# ever, however often the job is repeated. So it is asked while the site is still open.
maintenance_can_end() { # $1 what page_known says
  local wanted='In the host .env CADDY_SITE_ADDRESS must be empty or also name 127.0.0.1:8443 (docs/cd.md, The host environment)'
  [ "$closed" = 0 ] || return 0
  case ",${site_address//[[:space:]]/}," in ,,|*,127.0.0.1:8443,*|*,https://127.0.0.1:8443,*|*,:8443,*) ;; *)
    echo "The maintenance page is needed and could not be switched off again: CADDY_SITE_ADDRESS does not name 127.0.0.1:8443. $wanted" >&2; return 1 ;;
  esac
  # A Caddy that cannot show the page does not get it either.
  [ "$1" = yes ] || return 0
  # An error status is an answer as well: a release that is ill may be the reason for this deployment.
  case "$(dc exec -T caddy wget --no-check-certificate -q -O - https://127.0.0.1:8443/api/health 2>&1)" in *'"commit"'*|*'server returned error: HTTP/'*) return 0 ;; esac
  echo "The maintenance page is needed and could not be switched off again: the running release does not answer inside at https://127.0.0.1:8443. $wanted" >&2
  return 1
}
# No migration has started, so the site must not count as closed after a power failure either.
forget_note() { noted=0; drop_note "$maintenance_note" || echo "Notice: look whether $maintenance_note is gone after the next start of this server. No migration has started, so it must not be there" >&2; }
maintenance_start() { # $1 the names of the migrations; fails, and the migration does not start, when the page is possible and does not stand
  local name page lines still
  # The code of the previous release must not work on the new schema in the background. The backup has already stopped the workers.
  workers_pause "$stack" "$maintenance_note" && [ "$workers_run_on" = 0 ] || { echo 'The workers of the running release cannot be stopped, so the migration did not start' >&2; return 1; }
  still=$(workers_awake "$stack") && [ -z "$still" ] || { echo "The workers of the running release do not stand still (${still:-nobody knows}), so the migration did not start" >&2; return 1; }
  page=$(page_known)
  [ -n "$page" ] || {
    echo "The maintenance page is needed, and the running Caddy does not say whether it can show it, so the migration did not start. Look at it: docker logs ${stack}_caddy" >&2; return 1
  }
  maintenance_can_end "$page" || return 1
  # A second attempt makes a backup of its own, but only the first one is from before the migration. It can bring a further migration of this
  # kind, for example a repair: that one is added, because from now on a release has to know both.
  if [ "$closed" = 1 ]; then lines=$(note_lines "$maintenance_note") || return 1; else lines="release $sha"$'\n'"backup $backup_path"; fi
  for name in $1; do case $'\n'$lines$'\n' in *$'\n'"migration $name"$'\n'*) ;; *) lines=$lines$'\n'"migration $name" ;; esac; done
  noted=1
  # Read back: what nobody can read later must not close a site now.
  write_note "$maintenance_note" "$lines"$'\nend' && maintenance_note_value backup > /dev/null || {
    echo "Cannot write $maintenance_note to the disk, so the migration did not start" >&2
    [ "$closed" = 1 ] || forget_note
    return 1
  }
  if [ "$page" != yes ]; then
    echo 'Notice: no Caddy runs, or it is older than the maintenance page; visitors can see errors until the new release serves' >&2
  elif maintenance_page; then
    marked=1
    echo 'Maintenance page on: visitors get 503 until the health check has passed'
  else
    echo "The maintenance page cannot be switched on ($maintenance_mark in the Caddy container cannot be written), so the migration did not start" >&2
    # Nothing has changed yet. The former release goes on serving, unless an earlier attempt has closed the site.
    if [ "$closed" = 0 ]; then
      dc exec -T caddy rm -f "$maintenance_mark" 2>/dev/null || echo "Notice: nobody knows whether the page stands. If it does: docker exec ${stack}_caddy rm -f $maintenance_mark" >&2
      forget_note
    fi
    return 1
  fi
  # A retry on a half migrated schema must keep the original figures.
  if [ "$closed" = 0 ] && [ -n "${backup_proof:-}" ]; then
    if ! restore_record_counts "$backup_proof"; then
      echo 'Cannot save loss counts before migration. Check the database and backup receipt and repeat the deployment.' >&2
      forget_note
      if [ "$page" = yes ] && dc exec -T caddy rm -f "$maintenance_mark"; then marked=0; fi
      return 1
    fi
  fi
  # A power cut also kills the watcher. Keep backup recovery until the note and, where available, the page are on disk.
  # Until the stop is durable the workers can still boot, so the schema must remain untouched.
  if ! workers_persist_stop "$stack"; then
    echo 'Cannot keep the workers stopped after a power failure, so the migration did not start' >&2
    if [ "$closed" = 0 ]; then
      # A partial policy update may already have disabled recovery for one worker. Start both before reopening.
      local resume=$paused_workers
      if ! workers_resume; then
        # A refused policy reset also reports failure after a successful start.
        still=$(workers_awake "$stack") || return 1
        for name in $resume; do
          case $'\n'$still$'\n' in *$'\n'"$name"$'\n'*) ;; *) return 1 ;; esac
        done
      fi
      if [ "$page" = yes ]; then
        dc exec -T caddy rm -f "$maintenance_mark" || return 1
        if [ "${marked:-0}" = 1 ]; then marked=0; fi
      fi
      forget_note
    fi
    return 1
  fi
  workers_stay_stopped
}
# An ordinary switch needs only the mark. The migration note would forbid rollback. With no running edge,
# put the mark on the shared volume before Caddy can accept its first request.
switch_page() {
  local page
  if [ -z "$previous" ] && [ "$by_hand" = 0 ]; then page=down; else page=$(page_known); fi
  if [ -z "$page" ]; then
    echo 'Cannot confirm that the running Caddy supports the maintenance page. The switch did not start' >&2
    return 1
  fi
  maintenance_can_end "$page" || return 1
  # A stop during the write may leave the mark in place. From here the exit handler must restore service.
  active=1
  case "$page" in
    yes|no) dc exec -T caddy sh -c "$mark_command" ;;
    down) dc run --rm --no-deps -T --entrypoint sh caddy -c "$mark_command" ;;
    *) return 1 ;;
  esac || { echo 'Cannot set the maintenance mark for the switch' >&2; return 1; }
  marked=1
  # A legacy edge ignores the mark. Stop it before changing upstreams. Its replacement reads the same volume.
  if [ "$page" = no ]; then
    echo 'The old Caddy cannot show the page. Visitors get no answer until its replacement starts'
    dc stop -t 5 caddy || return 1
  fi
  echo 'Maintenance page on: visitors get 503 until the health check has passed'
}
# Verify the published listener and certificate while the page stands. curl --retry would
# retry the expected 503, so retry transport errors here with the same limits.
check_closed() { # retry count, then curl options and URL
  local retries=$1 code
  shift
  while :; do
    if code=$(curl --silent --show-error --cacert "$base/tmp/caddy-ca.crt" --connect-timeout 5 --max-time 20 \
      --output /dev/null --write-out '%{http_code}' "$@"); then
      [ "$code" = 503 ] && return 0
      echo "Expected maintenance on the published address, got HTTP $code" >&2
      return 1
    fi
    [ "$retries" -gt 0 ] || return 1
    retries=$((retries - 1))
    sleep 5
  done
}
# Only the socket destination changes. Keep the original URL, Host, TLS name and CA.
# One local curl process checks all routes through the serving Caddy's loopback.
# 127.0.0.2, not .1: without a server name (a site reached by its IP address) Caddy presents the certificate of the address
# it was reached at, and it holds one for 127.0.0.1. The connection still comes from 127.0.0.1, which passes the page (#3009).
check_behind_page() {
  local page=/en port=${origin#"$origin_host"} body
  local tls=(--silent --show-error --fail --cacert /tmp/root.crt --connect-timeout 5 --max-time 20
    --retry-delay 5 --retry-all-errors --connect-to ::127.0.0.2:8443)
  local redirects=(--location --max-redirs 3 --proto-redir =https)
  local requests=()
  if [ "$env" = prod ]; then
    page=/
    port=${port#:}
    check_closed 2 "${redirects[@]}" --connect-to "$public_host::$origin_host:${port:-443}" "https://$public_host/" || {
      public_failure
      return 1
    }
    requests=("${tls[@]}" --retry 2 "${redirects[@]}" --output /dev/null "https://$public_host/" --next "${redirects[@]}")
    check_closed 6 "${redirects[@]}" "$url/" || return 1
  else
    check_closed 6 "$url/en" || return 1
  fi
  check_closed 6 "$url/api/health" || return 1
  # The PHP image runs as www-data. The public CA copy can inherit mode 0600.
  own_place "$base/tmp" caddy-ca.crt f && chmod 0644 "$base/tmp/caddy-ca.crt" || return 1
  body=$(docker run --rm --pull never --network "container:${stack}_caddy" --read-only --cap-drop ALL --security-opt no-new-privileges \
    --mount "type=bind,src=$base/tmp/caddy-ca.crt,dst=/tmp/root.crt,readonly" --entrypoint curl "$repository/php:$IMAGE_TAG" \
    --fail-early ${requests[@]+"${requests[@]}"} "${tls[@]}" --retry 6 --output /dev/null "$url$page" --next \
    "${tls[@]}" --retry 6 "$url/api/health") || { [ "$env" != prod ] || public_failure; return 1; }
  reports_release "$body"
}
# Asks the release from inside the Caddy container, where the page does not stand in the way, and opens the site when it answers.
maintenance_end() {
  local attempt body=''
  for attempt in 1 2 3 4 5 6; do
    body=$(dc exec -T caddy wget --no-check-certificate -q -O - https://127.0.0.1:8443/api/health 2>/dev/null) && break
    body='' # A failed transfer can still have printed both fields.
    [ "$attempt" -eq 6 ] || { echo "The new release does not answer behind the maintenance page yet (attempt $attempt of 6)" >&2; sleep 5; }
  done
  reports_release "$body" && check_behind_page || return 1
  dc exec -T caddy sh -c "rm -f $maintenance_mark && { sync -f ${maintenance_mark%/*} || echo 'Notice: the page can come back when this server loses its power now; the next deployment takes it off'; }" || return 1
  marked=0
  echo 'Maintenance page off'
}
backup_is_gone() { # only when the container says so; one that does not run proves nothing
  local path
  path=$(maintenance_note_value backup) && [ "$(dc exec -T php sh -c '[ -f "$1" ] || echo gone' sh "$path" 2>/dev/null)" = gone ]
}
# For somebody who reads this at three in the morning.
maintenance_help() {
  local gone='' visitors='a page that says the website is being updated (503). It stays until you decide; nothing runs out.'
  maintenance_page || visitors='errors: the running Caddy does not answer or is older than the maintenance page. Close the site at the outer proxy now, if there is one.'
  ! backup_is_gone || gone='
   THIS FILE IS GONE. Look for a copy of it on another machine first. Without one only way 1 is left.'
  cat >&2 <<TEXT

================ $stack: the site is closed and needs a decision ================
What happened:     a migration has started that no older release can work with ($(maintenance_note_value migration | tr '\n' ' ' | sed 's/ $//')).
                   The deployment did not reach its end. The error is above.
What visitors see: $visitors
What waits:        ${1:-the workers are stopped. Mails and pictures wait in the queue, nothing is lost.}

A failed health check after a listed migration leaves .deploy-confirmations and blocks the next deployment.
   If the note exists, follow "Interrupted confirmation cleanup" in docs/cd.md before retrying.
   Keep deployments locked and writers stopped. Remove the note only after cleanup succeeds. Way 2 needs no manual cleanup.

Way 1, first choice: repeat. $retry. It continues here.
   Do this if the cause is gone (disk was full, network, database restarted).
   If the release itself is wrong, merge a fix and deploy the next release; it continues here as well.

   On MariaDB a migration that stopped halfway usually cannot be repeated because its first tables already exist.
   Use Way 2 in that case.

Way 2: restore the backup from before the migration. Also choose this if you need the former release now.
   $(maintenance_note_value backup)   (inside the php container of $stack)$gone
   What was entered after that backup is lost. The steps: docs/operations.md, "After a failed migration: put the backup back".

Do not start the former release without the backup: it would show errors to visitors.
================================================================================
TEXT
}
# Why a deployment failed, before the rollback replaces its containers: state, health-check output and the last log
# lines of every service that is not running healthy. The services log without secrets (R-95-70).
diagnose() {
  local services service id state
  echo 'Diagnostics of the failed deployment:' >&2
  services=$(dc ps -a --services 2>/dev/null) || echo 'The containers cannot be listed' >&2
  for service in $services; do
    id=$(dc ps -a -q "$service" 2>/dev/null | head -n 1)
    [ -n "$id" ] || continue
    state=$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2>/dev/null)
    case "$state" in 'running healthy' | 'running ') continue ;; esac
    echo "== $service: $state" >&2
    docker inspect --format '{{if .State.Health}}{{range .State.Health.Log}}{{.ExitCode}} {{.Output}}{{end}}{{end}}' "$id" 2>/dev/null | tail -n 10 >&2
    dc logs --no-color --tail 40 "$service" 2>&1 | tail -n 40 >&2
  done
}
# php and node are gone in a moment, but nginx would still take requests and wait for them until Docker kills it after ten seconds. So nginx ends first and
# alone: the requests that it has get their answer, and Caddy shows the page to new ones at once.
end_nginx() { dc stop -t 5 nginx; }
# Does everything behind Caddy run already as this release and the .env want it? Compose compares the same two things, the settings and the image; an
# image whose name was given to another one shows up without a name. Whatever cannot be read counts as a change: then visitors see the page for a moment.
nothing_changes() {
  local wanted runs service hash
  wanted=$(dc config --hash '*') && [ -n "$wanted" ] &&
    runs=$(docker ps --filter "label=com.docker.compose.project=$stack" --format '{{.Label "com.docker.compose.service"}} {{.Label "com.docker.compose.config-hash"}} {{.Image}}') || {
    echo 'Notice: nobody can say whether a container changes, so nginx ends first in any case'; return 1
  }
  while read -r service hash; do
    [ "$service" = caddy ] || grep -Eq "^$service $hash [^ ]*:" <<< "$runs" || return 1
  done <<< "$wanted"
}
# The switch in two steps: first everything behind Caddy, while the running Caddy answers, then Caddy. Compose replaces it only when its image, a
# setting or its configuration has changed; then visitors get no answer for the moment of one start.
start_behind_caddy() { # [--force-recreate]
  local services service others=()
  if [ -n "$previous" ] && [ "$replace" = 1 ]; then end_nginx || return 1; fi
  # A network whose definition has changed can only be made anew without any container in it. A partial start would stop the site and then fail.
  if [ "$together" = 1 ]; then dc up -d --no-build "$@" --wait --wait-timeout 180; return "$?"; fi
  # From Compose and not from a list here, so that a new service of a release or of a project is started as well.
  services=$(dc config --services) && [ -n "$services" ] || { echo 'Cannot read which services this release has' >&2; return 1; }
  for service in $services; do
    case "$service" in
      caddy) continue ;;
      worker|media-worker) [ "${DEPLOY_ADMIN_ACTION:-}" != restore ] || continue ;;
    esac
    others+=("$service")
  done
  [ "${#others[@]}" -gt 0 ] || return 1
  dc up -d --no-build "$@" --wait --wait-timeout 180 "${others[@]}"
}
start_caddy() {
  local attempt
  # While nginx was away the health check of a running Caddy has failed as well. It counts as ill until its next check, ten seconds later.
  for attempt in 1 2 3; do
    ! dc up -d --no-build --no-deps "$@" --wait --wait-timeout 60 caddy || return 0
    [ "$attempt" = 3 ] || sleep 6
  done
  return 1
}
# Compose up leaves removed services and one-off containers alone. Even a stopped worker can
# restart, so check the whole project before retiring approvals. Never delete unknown containers.
check_confirmation_writers() {
  local services containers service oneoff
  services=$(dc config --services) && [ -n "$services" ] || return 1
  containers=$(docker ps -a --filter "label=com.docker.compose.project=$stack" --format '{{.Label "com.docker.compose.service"}} {{.Label "com.docker.compose.oneoff"}}') &&
    [ -n "$containers" ] || return 1
  while read -r service oneoff; do
    if [[ "$oneoff" != False && "$oneoff" != false ]] || ! grep -Fxq -- "$service" <<< "$services"; then
      echo "Cannot clear confirmations with a removed service or one-off container in $stack. See docs/cd.md" >&2
      return 1
    fi
  done <<< "$containers"
}
# The services that run an image of this release: php, nginx, node and the workers, and one that a project adds.
release_services() {
  dc config | awk -v tag=":$IMAGE_TAG" '/^[^ ]/ { on = ($0 == "services:") } on && /^  [^ ]/ { name = $1; sub(/:$/, "", name) }
    on && /^    image: / && substr($2, length($2) - length(tag) + 1) == tag { print name }'
}
stack_networks() { dc config | awk '/^[^ ]/ { on = ($0 == "networks:") } on'; }
networks_note="$base/.deploy-networks"
together=0
replace=1
marked=0
active=0
first_switch=0
migrating=0
live=0
untouched=0
noted=0 # 1: this run has read or written the note of a closed site
copying=0
backup_path='not known: the newest archive from before this deployment'
# A partial restore must never enter the deployment rollback path.
if [ "${DEPLOY_ADMIN_ACTION:-}" = restore ]; then
  . "${0%/*}/lib/deploy-restore.sh"
  restore_stack "${0%/bin/deploy-host.sh}"
  exit 0
fi
# Everything below then speaks about the release that was live before this deployment. Fails when it cannot be set up: the Compose files of the new
# release must not start under its name.
use_previous() {
  cd "$previous" || return 1
  IMAGE_TAG=${previous##*/}; IMAGE_TAG=sha-${IMAGE_TAG:0:12}; export IMAGE_TAG
  # The restored stack reports its own version, recorded by its successful deployment (develop if absent or invalid).
  APP_VERSION=$(note_line "$previous/.deploy-version") || APP_VERSION=develop
  deploy_version_ok "$APP_VERSION" || APP_VERSION=develop
  APP_COMMIT=${previous##*/}; APP_COMMIT=${APP_COMMIT:0:12}; export APP_VERSION APP_COMMIT
  compose_files || return 1
  # Without it Compose takes the file of that release, as before v3.9.
  caddy_config "$edge_release" || { [ "$edge_release" = "$previous" ] && unset CADDY_CONFIG_FILE; }
}
# --force-recreate: a plain up leaves unchanged containers alone, so a rollback to the same images (a same-SHA rerun)
# would keep the very containers that just failed their health check (stale upstream, #952) and report a failure. It is for the containers of the
# release only: the database and the mail catcher have not failed, and their restart would take visitors longer. Caddy goes on running if
# the former release answers through it, and is replaced as well if not.
roll_back() {
  local services replace=1
  # A disk that does not take the name is no reason to stay with the failed release.
  use_previous && { switch_current "$previous" || [ "$(readlink "$base/current")" = "$previous" ]; } || return 1
  if [ "$together" = 1 ]; then start_behind_caddy --force-recreate || return 1
  else
    services=$(release_services) && [ -n "$services" ] || { echo 'Cannot read which containers belong to the former release' >&2; return 1; }
    # shellcheck disable=SC2086
    end_nginx && dc up -d --no-build --force-recreate --wait --wait-timeout 180 $services || return 1
    if nothing_changes; then replace=0; fi
    start_behind_caddy || return 1
  fi
  if start_caddy; then
    health && return 0
    # A failed probe can leave a working Caddy serving maintenance. Check again
    # before interrupting visitors to replace it.
    if [ "$marked" = 1 ]; then
      echo 'Retrying the rollback health check while Caddy serves maintenance' >&2
      health && return 0
    fi
  fi
  start_caddy --force-recreate && health
}
stop_first() { # a failed first deployment leaves no containers, but it only removes its own
  [ "$by_hand" = 0 ] || { echo "Containers of $stack were here before this first deployment, so somebody has set them up by hand. None is removed; look at them: docker compose -p $stack ps -a" >&2; return 0; }
  dc down --remove-orphans && drop_note "$first_mark"
}
# Nothing disturbs what comes now. A signal to this script is ignored. Ctrl-C in the terminal of an administrator goes to every program of this terminal,
# and docker does not ignore it, so docker gets a session of its own.
undisturbed() {
  trap '' INT TERM
  ! command -v setsid >/dev/null 2>&1 || docker() { setsid --wait docker "$@"; }
}
# The end is decided once: whatever has begun here, the way back or the closing of the site, goes to its end, also when a second stop arrives.
end_log() {
  if [ "${building:-0}" = 1 ]; then
    # The caller observed the name absent under the lock. Never discard an existing release on a retry.
    if [ "${DEPLOY_NEW_RELEASE:-0}" = 1 ] && deploy_commit_ok "$sha" && [ "$previous" != "$release" ] && [ ! -e "$release/.deploy-version" ]; then
      cd "$base" && rm -rf "${base:?}/releases/${sha:?}" || echo 'Could not remove the failed release. Check the stack disk' >&2
    fi
  fi
  if [ "$1" -gt 128 ] && [ "$1" -le 192 ]; then
    if deploy_interruption "$base" "$phase" "$retry"; then
      [ "${DEPLOY_RECOVERY:-}" != 1 ] || progress reported
    fi
  fi
  deploy_log_end
}
on_exit() { # $1 exit code
  undisturbed
  trap - EXIT
  local rc=$1 note=absent
  set +e
  rm -f "$base/tmp/current.next" "$base/tmp/caddy-ca.crt" "$base/tmp/backup-output"
  [ "$copying" -eq 0 ] || copy_clean
  [ "$rc" -eq 0 ] || [ "$live" -eq 1 ] || [ "$untouched" = 1 ] || note=$(host_state -e "$maintenance_note")
  # A look that fails is neither "there" nor "not there". Then what this run has read and written itself counts: without a note of its own it does not
  # close a site that is well.
  if [ "$note" = error ]; then
    note=absent; [ "$noted" = 0 ] || note=present
    echo "Notice: $maintenance_note cannot be looked up. This run $([ "$noted" = 1 ] && echo 'has seen it: the site is closed' || echo 'has not closed the site')" >&2
  fi
  if [ "$note" != absent ]; then
    # Nothing older starts, whatever failed. "current" keeps naming the last release that passed its check: the next attempt compares with it.
    if [ "$active" -eq 1 ]; then
      diagnose
      switch_current "$previous"
    fi
    workers_stay_stopped
    workers_closed=1
    local warning=''
    workers_pause "$stack" "$maintenance_note" || warning="Warning: check and stop the workers of $stack now."
    # A signal may have arrived after publication with both workers already exited under always.
    workers_persist_stop "$stack" || warning="${warning:+$warning }Warning: cannot confirm a durable stop. Run docker update --restart=unless-stopped ${stack}_worker ${stack}_media-worker and check Docker storage."
    maintenance_help "$warning"
    end_log "$rc"
    exit "$rc"
  fi
  workers_resume
  if [ "$rc" -ne 0 ] && [ "$active" -eq 1 ]; then
    diagnose
    echo 'Deployment failed; rolling back' >&2
    if [ -n "$previous" ]; then
      if roll_back; then
        # The former release is current and healthy again. Its approvals still apply.
        drop_note "$confirmation_note" || echo "Check $confirmation_note before deploying again" >&2
        echo "Rollback restored $(basename "$previous")"
      else echo 'Rollback failed; operator intervention required' >&2; fi
    else
      [ "$by_hand" = 1 ] || echo 'First deployment: no previous release; stopping failed stack' >&2
      # Only a complete teardown can undo a first switch that never passed health.
      rm -f "$base/current" || first_switch=0
      if stop_first && [ "$first_switch" = 1 ]; then
        drop_note "$confirmation_note" || echo "Check $confirmation_note before deploying again" >&2
      fi
    fi
  elif [ "$rc" -ne 0 ] && [ "$migrating" -eq 1 ]; then
    # The containers of the live release were never touched, only the schema may have moved on (expand/contract, R-94-06).
    echo 'Migration or base data failed; the running release was not replaced' >&2
    if use_previous && health; then
      echo "The release $(basename "$previous") still serves. The backup named above is from before the migration. Look at the error, and copy this backup to another place before the next attempts: each of them makes one of its own, and the oldest go" >&2
    else echo 'The running release does not answer its health check; operator intervention required' >&2; fi
  elif [ "$rc" -ne 0 ] && [ "$live" -eq 1 ]; then
    echo "The release $sha is live; only a step after its health check failed" >&2
  elif [ "$rc" -ne 0 ] && [ -z "$previous" ]; then
    [ ! -e "$first_mark" ] || stop_first
  elif [ "$rc" -ne 0 ] && [ "$phase" = migrated ]; then
    echo "The migration completed but the switch did not start. The containers of ${previous##*/} were not replaced" >&2
  elif [ "$rc" -ne 0 ] && [ "$space_refused" = 0 ]; then
    echo "The deployment stopped before the migration; the release $(basename "$previous") was not touched" >&2
  fi
  rm -f "$base/tmp/caddy-ca.crt"
  end_log "$rc"
  exit "$rc"
}
building=0 space_refused=0
trap 'on_exit $?' EXIT
# Not HUP: that is the end of the connection (bin/lib/deploy-log.sh). It calls on_exit and not exit: a stop in the moment in which the script ends for
# another reason would otherwise end it before on_exit has done anything.
trap 'on_exit 130' INT TERM
# A completed build is immutable on rerun, especially if this SHA is already current.
built=1
# For the way back only the images count: a release that bin/deploy-root.sh created again from the mirror has no build mark.
[ -f .deploy-built ] || [ "$origin_check" = back ] || built=0
for service in php nginx node; do
  docker image inspect "$repository/$service:$IMAGE_TAG" >/dev/null 2>&1 || built=0
done
# A release without the file of a migration that has already started cannot serve on this schema: the former release, or one that takes the
# whole change back.
closed=0; ! there "$maintenance_note" || { closed=1; noted=1; }
# Nobody knows whether the site is closed and what it needs, so the page and the workers stay as they are too.
[ "$closed" = 0 ] || maintenance_note_value migration > /dev/null || { untouched=1; note_help "$maintenance_note" "$base/logs" >&2; exit 1; }
if [ "$closed" = 1 ] && [ -n "$previous" ] && note_is_over "$previous"; then
  # Killed in the last lines of a good deployment: "current" names a release that knows these migrations and has passed its check.
  echo "The note of the closed site is out of date: the running release knows $(maintenance_note_value migration | paste -sd' ' -) and has passed its check. It goes"
  untouched=1; rm -f "$maintenance_note"; untouched=0; closed=0; noted=0
fi
if [ "$closed" = 1 ] && [ "${DEPLOY_BACKUP_RESTORED:-0}" = 1 ]; then
  # The word of an administrator (bin/deploy-admin.sh again): the schema is the one from before that migration, so this release can serve on it.
  echo "The site is closed since the deployment of $(maintenance_note_value release); the backup from before its migration was put back"
elif [ "$closed" = 1 ]; then
  unknown=''
  started=$(maintenance_note_value migration) || exit 1
  for name in $started; do migration_known "$release" "$db" "$name" || unknown="$unknown$name "; done
  [ -z "$unknown" ] || {
    echo "Refusing $sha: an earlier deployment started ${unknown% }, and this release does not bring it. The next release must keep the migration and its line in needs-maintenance.txt" >&2
    exit 1
  }
  echo "The site is closed since the deployment of $(maintenance_note_value release); this deployment continues from there"
fi
if [ "$origin_check" = back ]; then
  [ "$built" -eq 1 ] || { echo "Cannot go back to $sha: its images are gone" >&2; exit 1; }
fi
declared_migrations "$release" > /dev/null || { echo "Cannot read which migrations of $sha need the maintenance page; nothing was changed" >&2; exit 1; }
if [ -n "$previous" ] && [ "$previous" != "$release" ] && [ "${DEPLOY_BACKUP_RESTORED:-0}" != 1 ]; then
  removed=$(migrations_taken_back) || exit 1
  removed=${removed//$'\n'/ }
  [ -z "$removed" ] || [ "$origin_check" != back ] || { echo "Cannot go back to $sha: it cannot serve on the present schema because of $removed. Restore the backup instead" >&2; exit 1; }
  [ -z "$removed" ] || {
    echo "Refusing $sha: $removed has run here and is not in this release, so it cannot serve on the present schema. Nothing was changed. A revert keeps the file of such a migration and its line in needs-maintenance.txt; a new migration takes the change itself back (docs/cd.md, Go back to the previous release)" >&2
    exit 1
  }
fi
# Empty host rehearsal, 2026-12-24 (docs/cd.md): 5.5 GiB in total, including 4.1 GB of cache.
build_disk() {
  if on_a_mac; then stat -L -f %d "$1"; else stat -L -c %d "$1"; fi
}
build_free() {
  df -Pk "$1" | awk 'NR == 2 { for (i = 5; i <= NF; i++) if ($i ~ /^[0-9]+%$/ && $(i-1) ~ /^[0-9]+$/) { print int($(i-1)/1024); exit } }'
}
build_space() {
  local need root disk here free available size reserve report
  need=${DEPLOY_BUILD_MIB:-$(env_get DEPLOY_BUILD_MIB 5632 2>/dev/null)} || { echo 'Cannot read the build space setting. Check host settings' >&2; return 1; }
  [[ "$need" =~ ^[1-9][0-9]{0,7}$ ]] || { echo 'Set DEPLOY_BUILD_MIB to a positive whole number of MiB' >&2; return 1; }
  # Keep room for one more extraction on the stack disk. Measure this release, including project files.
  root=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null) && [[ "$root" = /* ]] &&
    disk=$(build_disk "$root" 2>/dev/null) && here=$(build_disk "$base" 2>/dev/null) &&
    free=$(build_free "$root" 2>/dev/null) && available=$(build_free "$base" 2>/dev/null) &&
    size=$(du -sk . 2>/dev/null | awk 'NR == 1 {print $1}') &&
    [[ "$disk:$here:$free:$available:$size" =~ ^[0-9]+:[0-9]+:[0-9]+:[0-9]+:[0-9]+$ ]] ||
    { echo 'Cannot measure build space. Check Docker and both disks with df -h' >&2; return 1; }
  reserve=$(((size + 1023) / 1024))
  if [ "$disk" = "$here" ]; then
    [ "$free" -le "$available" ] || free=$available
    need=$((need + reserve))
    [ "$free" -lt "$need" ] || return 0
    report="Docker and stack together have $free MiB free and need $need MiB"
  else
    [ "$free" -lt "$need" ] || [ "$available" -lt "$reserve" ] || return 0
    report="Docker has $free MiB free and needs $need MiB. The stack has $available MiB free and needs $reserve MiB"
  fi
  echo "$report. Check docker image prune and docker builder prune before retrying. With a warm cache you can lower DEPLOY_BUILD_MIB" >&2
  return 1
}

# Keep snapshots in memory even when the build fills the disk. Discard partial output on error.
cache_ids() {
  docker buildx du --verbose 2>/dev/null | awk '
    $1 == "ID:" {
      if (NF != 2 || $2 !~ /^[a-zA-Z0-9_-]+$/) exit 1
      print $2
    }'
}
cache_notice() {
  echo 'Cannot read the build cache. The remaining cache stays. Check docker buildx du --verbose and review docker builder prune' >&2
}
clean_failed_build() {
  local after pending remaining id pass service image
  after=$(cache_ids) || { cache_notice; return; }
  pending=$(printf '%s\n' "$before" : "$after" | awk '
    /^:$/ { new = 1; next }
    !new { old[$0] = 1; next }
    NF && !($0 in old) { print }
  ') || { cache_notice; return; }

  # Only an unclaimed tag of a newly extracted commit can be a partial export.
  if [ "$check_images" = 1 ]; then
    for service in php nginx node; do
      image=$repository/$service:$IMAGE_TAG
      case " $existing " in *" $image "*) continue ;; esac
      if docker image inspect "$image" >/dev/null 2>&1; then
        docker image rm "$image" >/dev/null || echo 'Cannot remove a partial image. Check Docker space' >&2
      elif ! docker image ls >/dev/null 2>&1; then
        echo 'Cannot list partial images. Check docker image ls' >&2
        break
      fi
    done
  fi

  # A parent can become reclaimable after its child goes. Never add ids during retries.
  for pass in 1 2 3 4 5; do
    [ -n "$pending" ] || return 0
    for id in $pending; do
      docker buildx prune -f --filter "id=$id" >/dev/null || echo 'Cannot remove a build record. Check docker buildx du --verbose' >&2
    done
    after=$(cache_ids) || { cache_notice; return; }
    remaining=$(printf '%s\n' "$after" : "$pending" | awk '
      /^:$/ { retry = 1; next }
      !retry { present[$0] = 1; next }
      NF && ($0 in present) { print }
    ') || { cache_notice; return; }
    [ "$remaining" != "$pending" ] || break
    pending=$remaining
  done
  [ -z "$pending" ] || echo 'Some build records remain. Check docker buildx du --verbose' >&2
}
if [ "$built" -eq 0 ]; then
  building=1
  image_permissions "$release" || exit 1
  build_space || { space_refused=1; exit 1; }
  check_images=0
  if [ "${DEPLOY_NEW_RELEASE:-0}" = 1 ]; then
    if existing=$(docker image ls --format '{{.Repository}}:{{.Tag}}' | tr '\n' ' '); then
      check_images=1
    else
      echo 'Cannot list images. A failed build will keep all images. Check docker image ls' >&2
    fi
  fi
  snapshot=1
  before=$(cache_ids) || { snapshot=0; cache_notice; }
  if dc build php nginx node; then
    building=0
    touch .deploy-built
  else
    result=$?
    [ "$snapshot" = 0 ] || clean_failed_build
    exit "$result"
  fi
fi
for service in php nginx node; do
  docker image inspect --format '{{.RepoTags}} {{.Id}}' "$repository/$service:$IMAGE_TAG"
done
if [ "$origin_check" = remote ]; then
  # An older host set-up (dev and stage, until v4.0.0): recheck under the deployment lock after the build, before up changes
  # running containers. The host needs read-only Git access; never forward the runner token or use a cached ref.
  remote_url=${7:-${DEPLOY_REPOSITORY_URL:-}}
  lookup_failed() { echo 'deploy: cannot verify remote deployment head; live stack unchanged (check repository URL and host Git access)' >&2; exit 1; }
  [[ "$remote_url" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/[a-zA-Z0-9._/-]+$ ]] || lookup_failed
  ref=refs/heads/develop
  [ "$env" != stage ] || ref='refs/tags/v*'
  remote_refs=$(GIT_TERMINAL_PROMPT=0 git -c http.lowSpeedLimit=1 -c http.lowSpeedTime=30 \
    ls-remote --exit-code "$remote_url" "$ref" 2>/dev/null) || lookup_failed
  if [ "$env" = stage ]; then
    # Compare the newest stable version too: an unchanged old tag must not replace a newer release.
    latest=$(printf '%s\n' "$remote_refs" | awk '$2 ~ /^refs\/tags\/v[0-9]+\.[0-9]+\.[0-9]+$/ {sub(/^refs\/tags\/v/, "", $2); print $2}' |
      sort -t . -k1,1n -k2,2n -k3,3n | tail -n 1)
    [ -n "$latest" ] || lookup_failed
    ref="refs/tags/v$latest"
  fi
  remote_sha=$(printf '%s\n' "$remote_refs" | awk -v ref="$ref" '$2 == ref {plain=$1} $2 == ref "^{}" {peeled=$1} END {print (peeled != "" ? peeled : plain)}')
  [[ "$remote_sha" =~ ^[0-9a-f]{40}$ ]] || lookup_failed
  if [ "$remote_sha" != "$sha" ] || { [ "$env" = stage ] && [ "$latest" != "$APP_VERSION" ]; }; then
    echo 'skipped: newer deploy exists'
    exit 0
  fi
fi
# Every refusal that needs no container is behind us: from here on the stack directory changes.
for path in "$MEDIA_VOLUME_PATH" "$MAIL_VOLUME_PATH"; do
  # Only a first deployment makes them. Later a missing one is a disk that is not mounted: the site would run without its files, and so would every backup.
  [ -z "$previous" ] || there "$path" || {
    echo "$path does not exist, and this stack has run with it. Nothing was changed. If it lies on a disk of its own, mount that; if the .env names a new place, move the files there or make the folder yourself" >&2; exit 1
  }
  mkdir -p "$path"
done
caddy_config "$edge_release" || { echo "Cannot put the configuration of Caddy into $base/caddy; no container was touched" >&2; exit 1; }
# A refused host key (APP_MODULES_AVAILABLE, #2067) stops here, while the previous release still serves. The check needs
# only the new image and the host environment: the kernel's own manifest rule runs with the entrypoint bypassed (no
# database wait), so it behaves the same on the first and on the hundredth deployment. A first deployment owns the networks
# that the one-off container created, so they are removed again; an existing stack is never touched.
# On the disk before the first container is there: without it a restarted server would take our own remains for a site that somebody set up by hand.
[ "$by_hand" = 1 ] || [ -n "$previous" ] || write_note "$first_mark" '' || { echo "Cannot write $first_mark to the disk; no container was started" >&2; exit 1; }
if ! dc run --rm --no-deps -T --entrypoint php php bin/modules-check.php; then
  [ -n "$previous" ] || stop_first || true
  echo 'deploy: the host key APP_MODULES_AVAILABLE is refused; the live stack was not changed' >&2
  exit 1
fi
# bin/restore.sh leaves its list of deletions in the mail storage until it has erased again whoever came back with the database (#2626). The backup refuses then
# too, but it comes from the release that starts here, and an older one does not know this mark. Only a container may read the folder.
mails=$(dc run --rm --no-deps -T --entrypoint ls php -A var/mail) || {
  [ -n "$previous" ] || stop_first || true
  echo 'Cannot look into the mail storage; nothing was changed' >&2; exit 1
}
case $'\n'"$mails" in *$'\n'.restore-deletions-*)
  [ -n "$previous" ] || stop_first || true
  echo 'A restore of this stack was not finished: its list .restore-deletions-* lies in the mail storage. Persons who were erased may be back in the database, so nothing is started. Restore again into an empty stack, until the restore prints "restore: OK". If this site has been live since then, it is a leftover (docs/operations.md, "A restore was not finished")' >&2; exit 1 ;;
esac
networks=$(stack_networks) || { echo 'Cannot read the networks of this release; nothing was changed' >&2; exit 1; }
if [ -n "$previous" ]; then
  # Without the note an earlier release made the networks, and nobody knows how: once in one step, as before.
  own_place "$base" .deploy-networks f || exit 1
  if ! there "$networks_note"; then together=1
  else
    before=$(cat "$networks_note") || { echo "Cannot read $networks_note; nothing was changed" >&2; exit 1; }
    [ "$before" = "$networks" ] || together=1
  fi
  [ "$together" = 0 ] || echo 'Notice: a network of the stack is new or not known here yet, so all containers are replaced together. Visitors get no answer for some seconds'
fi
# Backup and migration come before the switch (#2602): both run in the new image while the previous release still serves. No
# visitor and no worker meets the new code on the old schema while the media are backed up, and a failure here leaves
# the running containers alone. The previous release copes with the new schema by the rule a rollback relies on (expand/contract,
# R-94-06); a migration that removes or renames something the previous release still uses breaks that rule and is named by the release:
# then the maintenance page stands from here until the health check has passed.
run_backup() { # [option]: in a one-off container of the current image, with paused workers; sets backup_path and backup_damaged
  local said
  backup_proof=''
  backup_damaged='' database_empty=0 schema_ready=0
  # An interruption during the recovery backup must still report the completed migration.
  [ "${phase:-}" = migrated ] || progress backup || return 1
  [ -x bin/backup.sh ] || { echo 'Missing bin/backup.sh: no migration without a backup' >&2; exit 1; }
  # The container user owns private media. Keep verified archives on its persistent data volume; backup.sh prints the path.
  # The PHP image normally starts in backend/, while the shared backup script lives in the project root.
  backup_settings "$base" && workers_pause "$stack" "$maintenance_note" || return 1
  # The incoming image writes the manifest, but the previous release served unsubscribes.
  if [ "${phase:-}" != migrated ]; then
    backup_options+=(-e "BACKUP_RECORDS_WITHDRAWALS=$records_withdrawals")
  fi
  dc run --rm --no-deps -T --workdir /var/www/html ${backup_options[@]+"${backup_options[@]}"} php bash bin/backup.sh --runtime "$@" | tee "$base/tmp/backup-output" || return 1
  [ "${phase:-}" = migrated ] || progress ready || return 1
  said=$(cat "$base/tmp/backup-output") && backup_path=$(printf '%s\n' "$said" | sed -nE 's/^backup: wrote ([^ ]+\.tar\.gz) .*/\1/p' | tail -n 1) || return 1
  case "$said" in *'backup: damaged lists: '*) backup_damaged=${said##*'backup: damaged lists: '}; backup_damaged=${backup_damaged%%$'\n'*} ;; esac
  # During back or again the script can belong to a different release from the destination.
  local proof receipt script_sha=${BASH_SOURCE[0]%/bin/deploy-host.sh}
  script_sha=${script_sha##*/}
  deploy_commit_ok "$script_sha" || script_sha=$sha
  if [ -n "$previous" ] && [ "$closed" = 0 ] && [ -z "$backup_damaged" ] && [ -n "$backup_path" ]; then
    proof=$(printf '%s\n' "$said" | sed -n 's/^backup: verified //p') || return 1
    if [ -n "$proof" ]; then
      [[ "$proof" =~ ^[0-9a-f]{64}\ [0-9T:Z-]{20}$ ]] && [[ "${backup_path##*/}" =~ ^[a-z0-9_-]+-backup-[0-9]{8}T[0-9]{6}Z-[a-z]+[.]tar[.]gz$ ]] || return 1
      receipt=.restore-${backup_path##*/}
      own_place "$base" "$receipt" f && own_place "$base" "$receipt.next" f &&
        write_note "$base/$receipt" "${previous##*/} $script_sha $proof" || return 1
      backup_proof=$proof
    fi
  fi
  if [ -n "$backup_path" ]; then
    case $'\n'"$said"$'\n' in
      *$'\nbackup: database has no tables\n'*|*$'\nbackup: no installation yet\n'*) database_empty=1 ;;
      *$'\nbackup: schema and base data verified\n'*) schema_ready=1 ;;
    esac
    return 0
  fi
  # Only a first deployment with SQLite has nothing to back up, and then the backup says that. No answer is not "no database".
  case "${1:-} $said" in '--if-database-exists '*'backup: no SQLite database yet'*) database_empty=1 ;; *) echo 'The backup did not say which archive it wrote, so no migration starts' >&2; return 1 ;; esac
}
# No way puts a backup with a damaged list of erasures back: a restore refuses the list, and a list that was repaired later does not continue the one in the
# backup (#2626). When the site is closed already, the backup from before the first attempt leads back, and that one was looked at then.
backup_can_go_back() {
  local required
  [ -n "$backup_damaged" ] && [ "$closed" = 0 ] || return 0
  required=$(env_get BACKUP_LISTS_REQUIRED) || return 1
  [ "$required" != 0 ] || { echo "Warning: a list of erasures is damaged ($backup_damaged), and the migration starts all the same (BACKUP_LISTS_REQUIRED=0). If it fails, this backup cannot be put back" >&2; return 0; }
  migration_repair_message "$backup_damaged"
  echo "If the command refuses and this deployment has to run, set BACKUP_LISTS_REQUIRED=0 in the .env for it: then only a repetition of the deployment leads out of a failed migration" >&2
  return 1
}
# From here on the workers stop and start. A backup by hand or by a timer does the same and may take long, so it ends first.
stack_work_lock "$base" 15 'The deployment' || {
  echo 'A backup of this stack is still running, or flock is missing on this host. Nothing was changed; start the deployment again when the backup has ended' >&2
  exit 1
}
# Before anything changes: whoever dies between the switch and the new note leaves networks that nobody knows, and the way back names its release first.
{ if [ "$together" = 1 ]; then drop_note "$networks_note"; else on_disk "$base"; fi; } || { echo "The disk of $base does not take what is written; nothing was changed" >&2; exit 1; }
check_production_mail() {
  local mail_check
  if [ "$env" = prod ]; then
    # A retry without a current release can still have an operator on a retained volume.
    mail_check=(app:mail:check --no-interaction --no-ansi)
    [ -n "$previous" ] || mail_check+=(--first-install)
    dc run --rm --no-deps -T php php bin/console "${mail_check[@]}" || {
      echo 'Production mail check failed before backup. The migration did not start.' >&2
      exit 1
    }
  fi
}
have_migrations() { # an error is not "no migrations": the new code would run on the old schema
  local files
  there backend/migrations || return 1
  files=$(find backend/migrations -type f -name '*.php' -print) || { echo 'Cannot list the migrations; the running release was not touched' >&2; exit 1; }
  [ -n "$files" ]
}
if [ "$origin_check" = back ]; then
  # The former code will write into the newer schema, so the present state is kept first. DEPLOY_BACK_WITHOUT_BACKUP=1 is for a night in which
  # that is not possible (bin/deploy-admin.sh back --without-backup).
  if [ "${DEPLOY_BACK_WITHOUT_BACKUP:-0}" = 1 ]; then echo 'Going back without a backup, as asked'
  else
    # The script and the database client come from the image of the running release, which made the schema.
    was=${previous##*/}
    IMAGE_TAG="sha-${was:0:12}" run_backup || {
      echo "Not going back: the backup failed and nothing was changed. If it has to be now: deploy-admin.sh ... back --without-backup" >&2; exit 1
    }
    workers_resume || true # the switch starts them again
  fi
  echo 'Going back: no migration, no base data; the schema and the contents stay as they are'
elif have_migrations; then
  # First deployment: from here on a failure stops the new stack and keeps its volumes.
  [ -n "$previous" ] || active=1
  # The database server of this stack must run. A running one is left as it is: a new image or setting of it comes with the switch.
  case "$db" in
    mariadb|postgres) dc up -d --no-build --no-recreate --wait --wait-timeout 180 "$db" ;;
  esac
  check_production_mail
  # The copy outside the host (#2626), opt-in. Its target is checked before the backup, which can take long. In production a copy that fails
  # stops the deployment here, before the migration; elsewhere, or with BACKUP_COPY_REQUIRED=0, it is a warning. A closed site does not wait for an
  # upload, because its visitors would. The newest copy is then the one of the deployment that closed it, and what was entered between that copy and the
  # maintenance page is only in the backup on this host.
  backup_php=(docker compose "${compose[@]}" run --rm --no-deps -T --entrypoint php php)
  copy_wanted=1; copy_settings || copy_wanted=0
  copy_asked=$copy_required # as it is in the .env
  [ -n "$copy_required" ] || { copy_required=0; [ "$env" != prod ] || copy_required=1; }
  case "$copy_required" in 0|1) ;; *) echo 'BACKUP_COPY_REQUIRED must be 0 or 1' >&2; exit 1 ;; esac
  send_backup() {
    local archive_bytes
    archive_bytes=$(cat "$base/tmp/backup-output") && archive_bytes=$(printf '%s\n' "$archive_bytes" | sed -nE 's/^backup: wrote [^ ]+\.tar\.gz \(([0-9]+) bytes.*/\1/p' | tail -n 1) || {
      echo 'Cannot read the backup size for the external copy' >&2
      return 1
    }
    copy_send "$backup_path" "$archive_bytes" # judge exactly this copy
  }
  copy_failed() {
    copying=0
    if [ "$copy_required" -eq 1 ] && [ "${1:-}" = seeded ]; then
      echo 'Migration and seeding finished, but the required recovery copy failed (BACKUP_COPY_REQUIRED). The release will not start. Correct the failure and repeat the deployment' >&2
      exit 1
    fi
    if [ "$copy_required" -eq 1 ]; then echo 'No migration without a good copy of the backup outside this host (BACKUP_COPY_REQUIRED)' >&2; exit 1; fi
    echo 'Warning: no good new copy of the backup outside this host; the deployment goes on' >&2
    copy_check || true
  }
  if [ "$copy_wanted" = 0 ]; then
    # A key, an explicit 1 or the record of former copies says that a copy is wanted, so the name of the setting is misspelt, or the last lines of the .env
    # are gone. An explicit 0 is an answer.
    if [ "$closed" = 0 ] && [ "$copy_asked" != 0 ] && { [ -n "$copy_key" ] || [ "$copy_asked" = 1 ] || there "$base/.backup-copies"; }; then
      echo 'BACKUP_TARGET is empty or misspelt in the .env, but BACKUP_PUBLIC_KEY, BACKUP_COPY_REQUIRED=1 or the copies that this host has made (.backup-copies) ask for a copy outside this host. The migration did not start. If no copy is wanted any more, set BACKUP_COPY_REQUIRED=0' >&2; exit 1
    fi
    [ "$env" != prod ] || echo 'Notice: the backup stays on this host only (BACKUP_TARGET is empty)'
  elif [ "$closed" = 1 ]; then
    echo 'Notice: the site is closed, so nothing is copied to the other machine now. Do it when the site is open again: bin/backup-copy.sh copy'
  elif ! there "$release/backend/bin/backup-seal.php"; then
    [ "$copy_asked" != 1 ] || {
      echo 'This release is older than the copy outside the host and cannot encrypt, but BACKUP_COPY_REQUIRED=1 asks for a copy. The migration did not start. If this release has to run, empty the setting in the .env for this deployment' >&2; exit 1
    }
    echo 'Notice: this release is older than the copy outside the host and cannot encrypt, so its backup stays on this host'
  else
    copying=1
    copy_ready || copy_failed
  fi
  # A backup before every migration (R-94-06): a missing script, a failed or unusable backup stops the deployment before the
  # migration. Only the first deployment of a SQLite stack that nobody has set up by hand may have no database file yet.
  first=''; [ -n "$previous" ] || [ "$by_hand" = 1 ] || [ "$db" != sqlite ] || first=--if-database-exists
  # shellcheck disable=SC2086
  run_backup $first
  backup_can_go_back
  # Container ownership only decides cleanup. A failed seed can leave tables even in a
  # manually started container. Remember the verified empty start before the first write.
  installing="$base/.deploy-installing"
  installation=0
  if [ -z "$previous" ]; then
    if there "$installing"; then
      [ "$(note_line "$installing")" = "$db" ] || { echo "Cannot confirm the engine of the interrupted installation in $installing. Check the stack and repeat the deployment" >&2; exit 1; }
      echo 'Resuming initial migration and seeding'
      installation=1
    elif [ "$database_empty" = 1 ]; then
      write_note "$installing" "$db" || { echo "Cannot mark the initial installation in $installing. No migration started" >&2; exit 1; }
      installation=1
    fi
  fi
  # An interrupted first install can have tables but no seed. A closed site retains its original rollback archive.
  require_recovery() {
    [ "$closed" = 1 ] || [ "$schema_ready" = 1 ] || {
      echo 'The backup did not verify schema and base data. Check the installed release and its seed before retrying. No migration started.' >&2
      return 1
    }
  }
  [ "$installation" = 1 ] || require_recovery
  if [ "$copying" -eq 1 ] && [ "$installation" = 1 ]; then
    echo 'First deployment: the recovery copy follows migration and seeding'
  elif [ "$copying" -eq 1 ]; then
    # The locks are free again, and a copy over the network can take long: the site is open and the workers go on meanwhile.
    workers_resume || true
    send_backup || copy_failed
    # What was entered meanwhile is in no backup. After a listed migration only a backup leads back, so there is a second one right before it: a failure
    # then loses no more than without a copy. It stays on this host.
    listed=''; [ -z "$previous" ] || listed=$(migrations_unknown_to "$release" "$previous")
    if [ -n "$listed" ]; then
      echo 'A second backup, because the site was open while the copy was sent:'
      # The first one has named the surplus archives a moment ago, and nobody has had the time to read it. So this one removes nothing.
      BACKUP_PROTECT=${backup_path##*/} run_backup
      backup_can_go_back
      require_recovery
    fi
  fi
  declared=''
  if [ -n "$previous" ]; then
    migrating=1
    # New for this installation is what the running release does not bring, also over several releases.
    declared=$(migrations_unknown_to "$release" "$previous")
  fi
  if [ -n "$declared" ]; then
    echo "Migrations that the previous release cannot serve on: $(printf '%s' "$declared" | tr '\n' ' ')"
    if [ -n "$backup_proof" ]; then . "${0%/*}/lib/deploy-restore.sh"; fi
    maintenance_start "$declared"
  else workers_resume || true; fi # the switch starts them again
  progress migration
  dc run --rm --no-deps -T php php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration
  # The Messenger table (auto_setup is off) as in bin/db-migrate.sh: the worker that also creates it starts only with the switch.
  dc run --rm --no-deps -T php php bin/console messenger:setup-transports --no-interaction
  # Base data of every environment: app:seed only inserts what is missing, so a repeated deploy keeps edited data; a failure
  # counts like a failed migration. Demo fixtures require an explicit operator action (#739/#740) and never run here.
  dc run --rm --no-deps -T php php bin/console app:seed
  # Verify the final record even if the first check found no operator yet.
  if [ "$env" = prod ] && [ -z "$previous" ]; then
    dc run --rm --no-deps -T php php bin/console app:mail:check --no-interaction --no-ansi || {
      echo 'Production mail check failed after seeding. The new site did not start.' >&2
      exit 1
    }
  fi
  progress migrated
  migrating=0
  if [ "$installation" = 1 ]; then
    drop_note "$installing" || { echo "Cannot clear $installing after seeding. Check the disk and repeat the deployment" >&2; exit 1; }
  fi
  if [ "$installation" = 1 ] && [ "$copying" -eq 1 ]; then
    # Archive names have second precision. Keep the installation snapshot and its retention notice.
    if [ -n "$backup_path" ]; then
      sleep 1
      BACKUP_PROTECT=${backup_path##*/} run_backup || copy_failed seeded
    else
      run_backup || copy_failed seeded
    fi
    workers_resume || true
    if [ "$copying" -eq 1 ]; then send_backup || copy_failed seeded; fi
  fi
else
  check_production_mail
  echo 'SKIP migrations: backend has no migration files yet'
fi
# A repeat with the same containers stays open. A listed migration already took care of the page.
if [ "$previous" = "$release" ] && [ "$together" = 0 ] && nothing_changes; then replace=0; fi
if [ "$replace" = 1 ] && [ "$marked" = 0 ]; then switch_page; fi
# Record the image needed for recovery before either link switch, including the early one on the way back.
confirmation_command=backend/src/Core/Shared/Presentation/Console/ClearObsoleteConfirmationsCommand.php
cleanup=''
if there "$release/$confirmation_command"; then
  cleanup="release $sha"
elif [ "$origin_check" = back ] && [ -n "$previous" ] && there "$previous/$confirmation_command"; then
  cleanup="legacy ${previous##*/}"
fi
[ -z "$cleanup" ] || write_note "$confirmation_note" "$cleanup"
if [ -n "$cleanup" ] && [ -z "$previous" ] && [ "$by_hand" = 0 ]; then first_switch=1; fi
active=1
# "current" names the release that passed its check last, also after a power failure in the next lines: a repetition can then still go back to it. Only
# the way back is decided by a person, for a release that has run here before. It counts from the first container on.
[ "$origin_check" != back ] || switch_current "$release"
start_behind_caddy
# shellcheck disable=SC2086
start_caddy $caddy_anew
health
first_switch=0
[ -z "$cleanup" ] || check_confirmation_writers
# The release has passed. A stop that arrives now is too late: it would start the former release on a schema that it may not know.
undisturbed
printf '%s\n' "$APP_VERSION" > "$release/.deploy-version"
switch_current "$release"
# A failed console call can have committed. Keep the healthy replacement and recovery note
# instead of restarting a release whose confirmations may be gone. A first failure still tears down.
if [ -n "$previous" ]; then active=0 live=1; fi
if [ "$cleanup" = "release $sha" ]; then
  dc run --rm --no-deps -T php php bin/console app:modules:clear-obsolete-confirmations
elif [ -n "$cleanup" ]; then
  # The target predates fragments. As for the backup, use the image that knows the newer schema.
  was=${previous##*/}
  IMAGE_TAG="sha-${was:0:12}" dc run --rm --no-deps -T php php bin/console app:modules:clear-obsolete-confirmations --legacy-release
fi
active=0 live=1
[ -z "$cleanup" ] || drop_note "$confirmation_note"
[ "$env" != prod ] || write_note "$environment_mark" "$env"
rm -f "$first_mark" "$maintenance_note"
# This also writes to the disk that these two are gone. After a restored backup nobody could tell that a note which comes back is out of date.
write_note "$networks_note" "$networks"
# The base data was written before the test mail catcher of this release ran, so its sender account could not be verified then. A
# failure here leaves a working site without test mail and is no reason to roll back.
if [ "$docker_mode" = staging ]; then
  dc run --rm --no-deps -T php php bin/console app:mail:sink-account ||
    echo 'Warning: the sender account for the test mail catcher is not verified, so the site sends no mail. Repeat: app:mail:sink-account in the php container (docs/docker.md)' >&2
fi
touch "$release"
echo "Deployed $sha ($IMAGE_TAG, version=$APP_VERSION, commit=$APP_COMMIT)"
# Retain current and the rollback candidate, then the newest remaining releases up to KEEP. The new release serves, whatever happens here.
clean_up() {
  local slots=$((keep - 1)) old service tag name retained result=0 releases here files tags sums=''
  [ -z "$previous" ] || [ "$previous" = "$release" ] || slots=$((slots - 1))
  # The releases lose their names first and their files then: half a release must never look like one that can be started again.
  releases=$(ls -dt "$base"/releases/*) || return 1
  for old in $releases; do
    [ "$old" != "$release" ] && [ "$old" != "$previous" ] && deploy_commit_ok "${old##*/}" || continue # another name is not from a deployment
    if [ "$slots" -gt 0 ]; then slots=$((slots - 1)); else mv "$old" "$base/tmp/${old##*/}.gone" || result=1; fi
  done
  on_disk "$base/releases" && rm -rf "$base"/tmp/*.gone || result=1
  # The configurations of Caddy that no release here has any more.
  here=$(releases_here) && [ -n "$here" ] || return 1
  for name in $here; do sums="$sums $(file_sum "$base/releases/$name/docker/caddy/Caddyfile")" || return 1; done
  files=$(ls -A "$base/caddy") || return 1
  for old in $files; do
    [[ "$old" =~ ^[0-9a-f]{64}$ ]] || continue
    case "$sums " in *" $old "*) ;; *) rm -f "$base/caddy/$old" || result=1 ;; esac
  done
  # Remove only sha-<12 characters> tags of these three repositories (never release tags vX.Y.Z), never global image/builder prune.
  for service in php nginx node; do
    tags=$(docker image ls --format '{{.Tag}}' "$repository/$service") || { result=1; continue; }
    for tag in $tags; do
      case "$tag" in sha-????????????) ;; *) continue ;; esac
      retained=0
      for name in $here; do [ "$tag" != "sha-${name:0:12}" ] || retained=1; done
      [ "$retained" -eq 1 ] || docker image rm "$repository/$service:$tag" || true
    done
  done
  return "$result"
}
clean_up || echo "Warning: $sha is live, but old releases in $base/releases or old images could not be removed; the error is above. They take room until somebody removes them" >&2
