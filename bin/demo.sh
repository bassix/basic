#!/bin/bash
# Loads a named demo set and ensures the role accounts (#941): make demo ARGS="--set web-agency [--overwrite]".
# Usage: bin/demo.sh --set <name> [--overwrite] [--force] [--native] [--environment <local-native|local-docker|dev|stage>]
#                    [--no-activity] [--no-accounts] [--repair] [--fresh [--yes | --ask] [--with-accounts]]
#                    [Docker selection flags: --mode, --db, --env-file, --with-tools]
# --fresh (#985): back the environment up, drop its database and empty its media storage, migrate, seed, then load the set and
# ensure the role accounts (bin/demo-fresh.sh). Without --yes it only prints what would be deleted; --ask prints it and asks for
# the name of the project before it deletes anything. Production (an unrecognised host, or --environment production) is refused
# unless --force is given; the verified backup is mandatory everywhere. On production the role accounts are created only with --with-accounts and their passwords are printed once, never stored.
# The set is a folder of data under fixtures/project/<name>/ (build-out) or fixtures/demo/<name>/ (starter), with set.json,
# content/ and media/; a new set needs no code. A project set wins over a demo set of the same name (#1024).
# Without --overwrite a second run changes nothing. With --overwrite the records of the set are replaced and everything
# else stays; the command asks for confirmation and makes a verified backup first (bin/fixtures.sh, app:fixtures).
# After the import the active accounts of the three roles are ensured and registered (bin/ensure-role-accounts.sh);
# --no-accounts skips that. The accounts step never guesses a production host: it runs with --native (local-native), with an
# explicit --environment, or when the Docker stack is the local development stack (DOCKER_MODE=dev or --mode dev); otherwise
# it is skipped with a notice.
set -u
. "$(dirname "$0")/lib/common.sh"
usage='Usage: bin/demo.sh --set <name> [--overwrite] [--force] [--native] [--environment <env>] [--no-activity] [--no-accounts] [--repair] [--fresh [--yes | --ask] [--with-accounts]] [Docker selection flags]'
set_name='' environment='' native='' accounts=1 repair='' pass=() fx=() fresh='' yes='' ask='' force='' with_accounts=''
while [ $# -gt 0 ]; do
	case "$1" in
	--set) [ $# -ge 2 ] || die "$usage"; set_name=$2; shift 2 ;;
	--environment) [ $# -ge 2 ] || die "$usage"; environment=$2; shift 2 ;;
	--no-accounts) accounts=0; shift ;;
	--repair) repair=--repair; shift ;;
	--native) native=--native; shift ;;
	--fresh) fresh=1; shift ;;
	--yes) yes=1; shift ;;
	--ask) ask=1; shift ;;
	--with-accounts) with_accounts=1; shift ;;
	--force) force=1; pass+=("$1"); shift ;;
	--overwrite | --no-activity) pass+=("$1"); shift ;;
	--mode | --db | --env-file) [ $# -ge 2 ] || die "$usage"; fx+=("$1" "$2"); shift 2 ;;
	--with-tools) fx+=("$1"); shift ;;
	*) die "$usage" ;;
	esac
done
case "$set_name" in '' | *[!a-z0-9-]* | -* | *-) die "A set name is required: lower-case letters, digits and hyphens ($usage)" ;; esac
[ "$set_name" != demo ] || die "The set name 'demo' is reserved for the blog demo (make fixtures ARGS=demo); rename the folder under fixtures/project/ or fixtures/demo/."
# A build-out set (fixtures/project/<name>/) wins over a starter demo set of the same name (fixtures/demo/<name>/) (#1024).
if [ -f "$BASIC_ROOT/fixtures/project/$set_name/set.json" ]; then
	[ ! -f "$BASIC_ROOT/fixtures/demo/$set_name/set.json" ] || info "Set '$set_name': fixtures/project/$set_name takes precedence over the starter demo set of the same name."
else
	[ -f "$BASIC_ROOT/fixtures/demo/$set_name/set.json" ] || die "Unknown set '$set_name': no fixtures/project/$set_name/set.json and no fixtures/demo/$set_name/set.json"
fi
case "$environment" in
'' | local-native | local-docker | dev | stage) ;;
production) [ -n "$fresh" ] || die "Environment must be local-native, local-docker, dev or stage; production is refused (only --fresh --force may target it)" ;;
*) die "Environment must be local-native, local-docker, dev or stage; production is refused" ;;
esac
mode=''
for ((i = 0; i < ${#fx[@]}; i++)); do [ "${fx[i]}" = --mode ] && mode=${fx[i + 1]:-}; done
[ -n "$mode" ] || mode=$(env_value DOCKER_MODE)
if [ -z "$environment" ]; then
	if [ -n "$native" ]; then environment=local-native
	elif [ "$mode" = dev ]; then environment=local-docker
	fi
fi
production=''
if [ -n "$fresh" ]; then
	# A host that is not recognisably a development stack counts as production, like in the accounts step.
	[ "$environment" != local-native ] || [ -n "$native" ] || die "--environment local-native needs --native (the native SQLite stack); a Docker stack is local-docker."
	[ -n "$environment" ] || environment=production
	[ "$environment" != production ] || production=1
	[ -z "$production" ] || [ -n "$force" ] || die "Fresh load refused: this is production (or not recognisably a development stack). Name the environment with --environment dev|stage|local-docker, or pass --force to allow production; the backup is mandatory either way."
	plan_accounts=()
	[ "$accounts" = 1 ] || plan_accounts=(--no-accounts)
	"$BASIC_ROOT/bin/demo-fresh.sh" --environment "$environment" ${native:+"$native"} ${yes:+--yes} ${ask:+--ask} ${plan_accounts[@]+"${plan_accounts[@]}"} ${fx[@]+"${fx[@]}"}
	rc=$?
	[ "$rc" -ne 3 ] || exit 0
	[ "$rc" -eq 0 ] || exit "$rc"
	# the --yes or the answer of the fresh mode is the confirmation of the import as well
	case " ${pass[*]-} " in *' --force '*) ;; *) pass+=(--force) ;; esac
fi
[ -z "$environment" ] || printf 'Target environment: %s\n' "$environment"
"$BASIC_ROOT/bin/fixtures.sh" ${native:+"$native"} ${fx[@]+"${fx[@]}"} "$set_name" ${pass[@]+"${pass[@]}"} || exit $?
operator_accounts_hint() {
	info "Role accounts skipped. On the operator machine, run: DOCKER_HOST=ssh://<user>@<host> bin/ensure-role-accounts.sh --environment ${environment:-<dev|stage>} --stack <stack> --runtime docker:<stack>_php"
	info "The private .accounts.json belongs on the operator machine, never in the host's release folder (which is pruned)."
}
if [ "$accounts" != 1 ]; then
	if [ -z "$native" ] && [ "$mode" != dev ]; then
		case "$environment" in '' | dev | stage) operator_accounts_hint ;; esac
	fi
	exit 0
fi
if [ -n "$production" ]; then
	[ -n "$with_accounts" ] || { info "Role accounts skipped on production; pass --with-accounts to create them (the passwords are printed once, never stored)."; exit 0; }
	exec "$BASIC_ROOT/bin/demo-fresh.sh" --accounts --environment production ${native:+"$native"} ${fx[@]+"${fx[@]}"}
fi
if [ -z "$environment" ]; then
	info "Role accounts skipped: this is not recognisably a development stack (DOCKER_MODE=${mode:-unset})."
	operator_accounts_hint
	exit 0
fi
exec "$BASIC_ROOT/bin/ensure-role-accounts.sh" --environment "$environment" ${repair:+"$repair"}
