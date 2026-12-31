#!/bin/bash
# Register an already provisioned test mailbox in MCR's private account store (legacy, one anonymous sink login), or run the
# persona mailbox operation (#1668, docs/docker.md "Persona mailboxes"):
#   bin/mail-accounts.sh --operation provision|check --opt-in --environment ENV --accounts-file FILE --runtime RUNTIME
#                        [--env-file FILE | --ssh HOST --installation DIR | --ssh HOST --stack-dir DIR] [--rotate]
# --installation names the directory of the deployment scripts on a host where the .env belongs to root (docs/deploy-host-setup.md):
# the host half then runs through sudo and bin/deploy-persona.sh. --stack-dir is for older hosts, where the SSH user owns the .env.
# --rotate (provision only, #2057) generates NEW mailbox passwords instead of reusing the existing ones; on dev and stage the
# command then answers that a redeploy is required, and the same command is run again afterwards to register them.
# --rotate refuses ("nothing to rotate") unless all three mailboxes are registered already; it never reports old passwords as rotated.
# provision ensures the role accounts, writes their addresses and mailbox passwords where the stack keeps them, checks SMTP
# AUTH and IMAP LOGIN/LIST and only then registers the three mailboxes; check runs the synthetic contract and registers nothing.
set +x
set -euo pipefail
umask 077
. "$(dirname "$0")/_project.sh"
rotate='' account_environment='' account_file='' operation='' runtime='' opt_in='' env_file_given='' ssh_host='' stack_dir='' installation=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    --environment) account_environment=${2:?missing environment}; shift 2 ;;
    --env-file) ENV_FILE=${2:?missing environment file}; env_file_given=1; shift 2 ;;
    --ssh) ssh_host=${2:?missing host}; shift 2 ;;
    --installation) installation=${2:?missing installation directory}; shift 2 ;;
    --stack-dir) stack_dir=${2:?missing stack directory}; shift 2 ;;
    --accounts-file) account_file=${2:?missing accounts file}; shift 2 ;;
    --operation) operation=${2:?missing operation}; shift 2 ;;
    --runtime) runtime=${2:?missing runtime}; shift 2 ;;
    --opt-in) opt_in=--opt-in; shift ;;
    --rotate) rotate=--rotate; shift ;;
    *) echo 'Usage: bin/mail-accounts.sh --environment local-docker|dev|stage --env-file FILE --accounts-file PROJECT/.accounts.json' >&2; exit 2 ;;
  esac
done
[ -z "$rotate" ] || [ -n "$operation" ] || { echo 'Usage: bin/mail-accounts.sh --operation provision --rotate --opt-in --environment ENV --accounts-file FILE --runtime RUNTIME [--env-file FILE | --ssh HOST --installation DIR | --ssh HOST --stack-dir DIR]' >&2; exit 2; }
command -v node >/dev/null 2>&1 || { echo 'node missing (the registry helper is Node)' >&2; exit 2; }
if [ -n "$operation$runtime$opt_in" ]; then
  case "$account_environment:$operation:$opt_in" in
    local-native:provision:--opt-in|local-native:check:--opt-in|local-docker:provision:--opt-in|local-docker:check:--opt-in|dev:provision:--opt-in|dev:check:--opt-in|stage:provision:--opt-in|stage:check:--opt-in) ;;
    *) echo 'Explicit persona operation, non-production environment and opt-in are required.' >&2; exit 2 ;;
  esac
  [ -n "$account_file" ] && [ -n "$runtime" ] || { echo 'Explicit account file and runtime are required.' >&2; exit 2; }
  target=()
  if [ -n "$env_file_given" ]; then
    case "$ENV_FILE" in /*) ;; *) ENV_FILE="$(cd "$(dirname "$ENV_FILE")" && pwd)/$(basename "$ENV_FILE")" ;; esac
    target=(--env-file "$ENV_FILE")
  fi
  [ -z "$rotate" ] || [ "$operation" = provision ] || { echo '--rotate belongs to the provision operation.' >&2; exit 2; }
  [ -z "$rotate" ] || target+=("$rotate")
  [ -z "$installation" ] || [ -z "$stack_dir" ] || { echo '--installation and --stack-dir exclude each other.' >&2; exit 2; }
  if [ -n "$installation" ]; then target+=(--ssh "$ssh_host" --installation "$installation")
  elif [ -n "$ssh_host$stack_dir" ]; then target+=(--ssh "$ssh_host" --stack-dir "$stack_dir"); fi
  exec node "$(dirname "$0")/../mcr/tools/ensure-role-accounts.mjs" --persona-operation "$operation" \
    --environment "$account_environment" --registry "$account_file" --runtime "$runtime" --opt-in ${target[@]+"${target[@]}"}
fi
case "$account_environment" in local-docker|dev|stage) ;; *) echo 'Select a non-production mailbox environment.' >&2; exit 2 ;; esac
[ -f "$ENV_FILE" ] && [ -n "$account_file" ] || { echo 'Explicit environment and account files are required.' >&2; exit 2; }
mail_user=$(env_get MAILER_IMAP_USER)
mail_password=$(env_get MAILER_IMAP_PASSWORD)
mail_box=$(env_get MAILER_MAILBOX Default)
printf '%s\0%s\0%s' "$mail_user" "$mail_password" "$mail_box" | \
  node "$(dirname "$0")/../mcr/tools/ensure-role-accounts.mjs" \
    --register-mail --environment "$account_environment" --registry "$account_file"
