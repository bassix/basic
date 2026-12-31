# shellcheck shell=bash
# Deploy target guard (#1033): a repository deploys only to targets it configured itself, never to the starter's own.
# Sourced by bin/deploy.sh (runner side) and bin/deploy-host.sh (host side). Functions print the reason on stderr and
# return non-zero; the caller exits. Nothing here contacts a host. bin/deploy-admin.sh and bin/deploy-host.sh also take migration_known from here.

# Character classes below must not follow the locale's collation (macOS bash 3.2).
LC_COLLATE=C

# Shared by the installed wrapper, the release and the maintenance instructions.
deploy_retry() { # environment, commit, stack, optional admin action
  case "${4:-}" in
    again|back|status) printf 'Run deploy-admin.sh %s %s %s\n' "$1" "$3" "$4"; return ;;
  esac
  case "$1" in
    dev) printf 'Run bin/deploy.sh dev %s\n' "$2" ;;
    stage) printf '%s\n' 'Run the release job of the Release workflow again on the same tag' ;;
    prod) printf '%s\n' 'Use Actions > Production > Run workflow with the same tag, a new run and not "Re-run"' ;;
  esac
}

deploy_interruption() { # stack directory, phase, retry instruction
  local site=closed database='may have changed'
  if [ -L "$1/current" ]; then
    case "$(host_state -e "$1/.deploy-maintenance")" in
      absent) site='not closed for maintenance. Check the address' ;;
      present) ;;
      *) site='status unknown' ;;
    esac
  fi
  case "$2" in
    start|backup|ready) database='was not changed by this run' ;;
    migrated) database='completed migration' ;;
  esac
  printf 'Deployment interrupted. Site %s. The database %s. %s\n' "$site" "$database" "$3"
}

# Stack names reserved for the starter repository bassix/basic.
DEPLOY_STARTER_REPOSITORY=bassix/basic

# deploy_repository [url]: owner/name from GITHUB_REPOSITORY, else from a credential-free repository URL, else empty.
deploy_repository() {
  local path
  if [ -n "${GITHUB_REPOSITORY:-}" ]; then printf '%s\n' "$GITHUB_REPOSITORY"; return 0; fi
  path=${1:-}
  # URL forms: https://host/o/r, ssh://git@host:port/o/r, scp-style git@host:o/r and an insteadOf alias alias:o/r.
  case "$path" in *://*) path=${path#*://}; path=${path#*/} ;; *:*) path=${path#*:} ;; *) path=${path#*/} ;; esac
  path=${path%.git}
  case "$path" in */*/*) path=${path#"${path%/*/*}"/} ;; esac
  printf '%s\n' "$path"
}

# deploy_target_check <env> <repository> <stack> <nginx_port> <caddy_port>: configured and not the starter's stack.
deploy_target_check() {
  local env=$1 repo=$2 stack=$3 nginx=$4 caddy=$5 upper port
  upper=$(printf '%s' "$env" | tr '[:lower:]' '[:upper:]')
  [ -n "$stack" ] || { echo "deploy: no target configured for $env: set the repository variable DEPLOY_STACK_$upper (and DEPLOY_NGINX_PORT_$upper, DEPLOY_CADDY_PORT_$upper, DEPLOY_ENABLED_$upper=true); there is no default stack" >&2; return 1; }
  case "$stack" in
    ''|[!a-z0-9]*|*[!a-z0-9_-]*) echo "deploy: DEPLOY_STACK_$upper must be a lowercase stack name (a-z, 0-9, _ and -)" >&2; return 1 ;;
  esac
  [ ${#stack} -le 40 ] || { echo "deploy: DEPLOY_STACK_$upper is longer than 40 characters" >&2; return 1; }
  for port in "$nginx" "$caddy"; do
    case "$port" in ''|*[!0-9]*) echo "deploy: DEPLOY_NGINX_PORT_$upper and DEPLOY_CADDY_PORT_$upper must be numeric ports" >&2; return 1 ;; esac
    [ ${#port} -le 5 ] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ] || { echo "deploy: ports for $env must be between 1024 and 65535" >&2; return 1; }
  done
  [ "$nginx" != "$caddy" ] || { echo "deploy: nginx and Caddy port of $env must differ" >&2; return 1; }
  # The environment is bound to the stack name: a dev deploy must never reach the stage database and vice versa (R-14-11).
  case "$stack" in
    basic-dev) [ "$env" = dev ] || { echo "deploy: the stack basic-dev belongs to dev, not to $env" >&2; return 1; } ;;
    basic-stage) [ "$env" = stage ] || { echo "deploy: the stack basic-stage belongs to stage, not to $env" >&2; return 1; } ;;
  esac
  case "$repo" in
    '') ;;
    *[!A-Za-z0-9._/-]*|/*|*/|*//*|*/*/*|*/../*|../*|*/..) echo 'deploy: the repository must be owner/name (A-Z, a-z, 0-9, dot, underscore, hyphen)' >&2; return 1 ;;
  esac
  # The starter's names and port blocks (dev 10200/10210, stage 20200/20210) are reserved to the starter repository.
  if [ "$repo" != "$DEPLOY_STARTER_REPOSITORY" ]; then
    case "$stack" in
      basic-dev|basic-stage) echo "deploy: refusing the starter stack $stack for repository '${repo:-unknown}'; only $DEPLOY_STARTER_REPOSITORY deploys it (name your own stack, #1030)" >&2; return 1 ;;
    esac
    for port in "$nginx" "$caddy"; do
      case "$port" in 10200|10210|20200|20210) echo "deploy: port $port belongs to the starter's dev/stage blocks; use your own port block (#1030)" >&2; return 1 ;; esac
    done
  fi
}

# migration_known <release directory> <DB of the stack> <migration>: the release brings the file of this migration, so its code works with the schema
# that the migration leaves (#2095). The lists of breaking migrations do not answer that: a release from before the lists has the files and no list.
# A look-up that fails ends the script; the caller has sourced bin/lib/fs-probe.sh.
migration_known() {
  local engine=$2
  [ "$engine" != postgres ] || engine=postgresql
  there "$1/backend/migrations/$engine/core/$3.php" || there "$1/backend/migrations/$engine/project/$3.php"
}
