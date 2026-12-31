#!/bin/bash
# Prepare the ignored environment; never overwrite an existing value.
set -eu -o pipefail
. "$(dirname "$0")/_base.sh"
. "$(dirname "$0")/_project.sh"
. "$(dirname "$0")/lib/resource-gate.sh"
cd "$PROJECT_DIR"
# --secrets-only: called by docker-up.sh so that `cp .env.dist .env && make up` works; touches only empty secret keys.
# PERSONA_ENVIRONMENT names whose role addresses become the persona logins: local-docker (default), or dev or stage when the
# file is a CD host's .env (docs/cd.md, Set up a Dev environment from scratch), so that the first deploy already has them.
SECRETS_ONLY=0
[ "${1:-}" != --secrets-only ] || SECRETS_ONLY=1
if [ "$SECRETS_ONLY" = 0 ]; then
  # No Git hooks (R-10-22): remove the value that older clones still point to the retired .githooks folder.
  hooks=$(git config --get core.hooksPath 2>/dev/null || true)
  case "$hooks" in
    .githooks | .githooks/ | */.githooks | */.githooks/) git config --unset core.hooksPath || true ;;
  esac
  # Say at once when the computer is short of memory or disk space, before anything is written or downloaded (#1997).
  if [ -f backend/composer.json ] && [ -f frontend/package.json ]; then
    resource_gate_shortage "${DOCKER_MODE:+DOCKER_MODE=$DOCKER_MODE }make setup" || exit 1
  fi
fi
umask 077
ENV_FILE=${DOCKER_ENV_FILE:-$PROJECT_DIR/.env}
if [ ! -e "$ENV_FILE" ]; then
  # `make setup` prepares a local environment, so the NEW .env of the checkout gets the mode dev unless DOCKER_MODE names another (#1997).
  # The template says prod: a copy of it, a file named with DOCKER_ENV_FILE (perhaps for a server) and --secrets-only keep the strict mode.
  # An existing file is never changed.
  mode=
  if [ "$SECRETS_ONLY" = 0 ]; then
    case "${DOCKER_MODE:-}" in
      dev|staging|prod) mode=$DOCKER_MODE ;;
      '') [ -n "${DOCKER_ENV_FILE:-}" ] || { mode=dev; echo 'New .env with DOCKER_MODE=dev: local environment; for a server see docs/go-live.md.'; } ;;
    esac
  fi
  awk -v mode="$mode" 'mode != "" && /^DOCKER_MODE=/ {$0="DOCKER_MODE=" mode} {print}' "$PROJECT_DIR/.env.dist" > "$ENV_FILE" ||
    { rm -f "$ENV_FILE"; echo "cannot write $ENV_FILE" >&2; exit 1; }
fi
chmod 600 "$ENV_FILE"
if [ "$SECRETS_ONLY" = 0 ]; then
  # Graphify is a download for people who work with agents here; everybody else gets one line (#1997).
  graphify=${BASIC_GRAPHIFY:-1}
  if [ "$graphify" = 1 ] && { [ -z "$(env_get GITEA_URL)" ] || [ -z "$(env_get GITEA_TOKEN)$(env_get GITEA_TOKEN_CODEX)" ]; }; then
    graphify=0
    echo 'Graphify, the code graph for AI agents, is not installed: .env names no Gitea server with a token. make graphify adds it.'
  fi
  BASIC_GRAPHIFY=$graphify "$PROJECT_DIR/bin/agent-setup.sh"
fi
# A build-out (.starter.lock) gets its own project values (name, port block, EDGE subnet, Gitea repository) instead of the
# starter's, otherwise a second stack on the machine collides with it (#1030). Values already changed stay; see
# bin/project-env.sh. The name comes from the `origin` repository unless PROJECT_NAME is set.
if [ "$SECRETS_ONLY" = 0 ] && [ -f "$PROJECT_DIR/.starter.lock" ] && [ -x "$PROJECT_DIR/bin/project-env.sh" ] \
  && [ "$(env_get APP_NAME basic)" = basic ]; then
  origin=$(git -C "$PROJECT_DIR" remote get-url origin 2>/dev/null || true)
  pname=${PROJECT_NAME:-$(printf '%s' "${origin%.git}" | sed -e 's|.*[/:]||' | tr 'A-Z' 'a-z' | sed -e 's/[^a-z0-9-]/-/g' -e 's/^-*//')}
  if [ -n "$pname" ] && [ "$pname" != basic ]; then
    "$PROJECT_DIR/bin/project-env.sh" "$pname" ${origin:+--remote "$origin"} --env-file "$ENV_FILE" \
      || { echo "Cannot derive the project environment; set APP_NAME, the ports and EDGE_* in $ENV_FILE (docs/operations.md)." >&2; exit 1; }
    # The Compose project is APP_NAME: a stack that ran as `basic` before leaves its containers and networks behind (#1049).
    # The data stays in the docker-data binds. The project `basic` may also be the starter's own stack on this machine, so no
    # ready-made removal command is printed.
    if [ "$(env_get APP_NAME basic)" != basic ]; then
      echo "Note: the Compose project of this checkout is now $(env_get APP_NAME basic) (it was basic). Containers of an earlier run as project 'basic' may stay behind: check 'docker compose ls' and remove that project only if it belongs to this checkout (the starter's own stack uses the same name); docker-data is kept." >&2
    fi
  else
    echo "Build-out without a usable origin: set PROJECT_NAME=<name> and run make setup again, or run bin/project-env.sh <name>." >&2
    exit 1
  fi
fi
"$PROJECT_DIR/bin/env-check.sh" "$ENV_FILE"
tmp=$(mktemp "${ENV_FILE}.setup.XXXXXX")
# Other setup files may be the only complete copy left by a failed write.
next=
trap 'rm -f "$tmp" ${next:+"$next"}' EXIT
cp "$ENV_FILE" "$tmp"
for key in APP_SECRET SETUP_TOKEN SECRETS_KEY DB_PASSWORD DB_ROOT_PASSWORD PG_PASSWORD; do
  [ -z "$(env_get "$key")" ] || continue
  if [ "$key" = SECRETS_KEY ]; then
    value=$(head -c 32 /dev/urandom | base64 | tr -d '\n')
  else
    value=$(head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n')
  fi
  # Only the generated value is substituted. Never evaluate environment content.
  next=$(mktemp "${ENV_FILE}.setup.XXXXXX")
  # The value travels in the environment of awk, not on its command line (visible in `ps`).
  SETUP_VALUE="$value" awk -v key="$key" '$0 ~ ("^(export )?" key "=") {$0=key "=" ENVIRON["SETUP_VALUE"]} {print}' "$tmp" > "$next"
  mv "$next" "$tmp"
  next=
done
# Persona mailboxes (#1668) are explicit state: only MAIL_PERSONAS=1 fills their empty logins (the addresses the local role
# ensuring creates) and mailbox passwords, once; bin/mail-accounts.sh --operation provision replaces addresses it ensured otherwise.
# A failed read must stop setup before it can provision test addresses.
setup_mode=$(ENV_FILE=$tmp env_get DOCKER_MODE prod)
# Only the wrapper's explicit selection overrides the file, never an inherited shell variable.
if [ "$SECRETS_ONLY" = 1 ] && [ "${2:-}" = --mode ]; then
  case "${3:-}" in
    dev|staging|e2e|prod) setup_mode=$3 ;;
    minimal|supervisor) ;; # No persona overlay. Keep the file setting.
    *) echo 'Unknown setup mode.' >&2; exit 2 ;;
  esac
fi
if [ "$setup_mode" = prod ]; then
  echo 'DOCKER_MODE=prod: skipping persona mailboxes and passwords.'
elif [ "$(ENV_FILE=$tmp env_get MAIL_PERSONAS)" = 1 ]; then
  persona_env=${PERSONA_ENVIRONMENT:-local-docker}
  case "$persona_env" in
    local-docker | dev | stage) ;;
    *) echo 'PERSONA_ENVIRONMENT must be local-docker, dev or stage.' >&2; exit 1 ;;
  esac
  kept=0
  for role in admin editorial contact; do
    key=MAIL_PERSONA_$(printf '%s' "$role" | tr '[:lower:]' '[:upper:]')
    current=$(ENV_FILE=$tmp env_get "$key")
    # An explicitly named environment whose addresses are not the ones already written: say so once, never a value.
    [ -z "${PERSONA_ENVIRONMENT:-}" ] || [ -z "$current" ] || [ "$current" = "qa-$role-$persona_env@example.invalid" ] || kept=1
    for pair in "$key:qa-$role-$persona_env@example.invalid" "${key}_PASSWORD:"; do
      [ -z "$(ENV_FILE=$tmp env_get "${pair%%:*}")" ] || continue
      value=${pair#*:}
      [ -n "$value" ] || value=$(head -c 16 /dev/urandom | od -An -v -tx1 | tr -d ' \n')
      next=$(mktemp "${ENV_FILE}.setup.XXXXXX")
      SETUP_VALUE="$value" awk -v key="${pair%%:*}" '$0 ~ ("^(export )?" key "=") {$0=key "=" ENVIRON["SETUP_VALUE"]} {print}' "$tmp" > "$next"
      mv "$next" "$tmp"
      next=
    done
  done
  [ "$kept" = 0 ] || echo "Persona addresses already set in $ENV_FILE were kept; empty MAIL_PERSONA_ADMIN, _EDITORIAL and _CONTACT to write the $persona_env addresses." >&2
fi
# Written in place, because the file can be mounted or be a link. A failure in between would leave it empty, and the secrets of the stack with it:
# then the content stays in the file beside it.
if ! cmp -s "$tmp" "$ENV_FILE"; then
  cat "$tmp" > "$ENV_FILE" || { trap - EXIT; echo "cannot write $ENV_FILE; its whole content is in $tmp" >&2; exit 1; }
fi
unset value SETUP_VALUE
[ "$SECRETS_ONLY" = 0 ] || exit 0
printf '%s\n' 'Environment prepared; empty secrets and database passwords were generated in the ignored environment.'
if [ -f backend/composer.json ] && [ -f frontend/package.json ]; then
  # A failed step names the command that continues; starter defaults are seeded only after migrations succeed.
  "$PROJECT_DIR/bin/docker-up.sh" || {
    if [ "$setup_mode" = prod ] && [ "$(env_get MAIL_FROM_ADDRESS)" = noreply@example.com ]; then
      echo 'Workers cannot start in production with the reserved example sender. Set MAIL_FROM_ADDRESS to a real sender address before retrying. On your own computer set DOCKER_MODE=dev in .env instead: that mode has a mail catcher.' >&2
    fi
    echo "make setup stopped at step 1 of 3 (start the stack): fix the cause above, then run 'make up', 'make migrate' and 'make seed' (migrations have NOT run). A node container that is unhealthy only because of its first compile usually recovers with 'make up' again." >&2
    exit 1
  }
  "$PROJECT_DIR/bin/db-migrate.sh" || { echo "make setup stopped at step 2 of 3 (migrations): the stack is up; fix the cause above and run 'make migrate' before 'make seed'." >&2; exit 1; }
  STARTER_SETUP=1 "$PROJECT_DIR/bin/seed.sh" || { echo "make setup stopped at step 3 of 3 (starter defaults): fix the cause above and run 'make setup' again." >&2; exit 1; }
  # The last lines a person reads: where the website is and what comes next (#1997).
  url=$(env_get APP_PUBLIC_BASE_URL)
  printf '%s\n' '' 'Setup is complete.' "  Website      ${url%/}/" "  Admin area   ${url%/}/admin/" \
    '  First account for the admin area:' '    make exec ARGS="php php bin/console app:admin:create you@example.com"'
else
  printf '%s\n' 'SKIP stack setup: backend/ or frontend/ is not checked out.'
fi
