#!/bin/bash
# Fresh environment for a demo set (#985): back up, wipe, rebuild. Called by bin/demo.sh --fresh; not meant to be run alone.
# Usage: bin/demo-fresh.sh --environment <local-native|local-docker|dev|stage|production> [--native] [--yes]
#                          [--ask] [Docker selection flags: --mode, --db, --env-file, --with-tools]
#        bin/demo-fresh.sh --accounts --native|... : production role accounts, passwords printed once to the terminal
# Steps: 1 verified backup (bin/backup.sh; database, media and mail) 2 drop the database or schema of the configured
# engine 3 empty the media storage (the configured MEDIA_VOLUME_PATH only) and the mail store, whose erasure logs stay 4 clear
# caches 5 migrations, messenger tables and the base seed. The caller then loads the set and ensures the role accounts. The wipe
# starts only after the backup exists, is non-empty and its manifest is valid; otherwise nothing is deleted. On Docker
# environments whose media and mail are plain named volumes (CD: dev, stage, production) all storage work goes through the php
# container (#994): the backup is bin/backup.sh --runtime and lands in the data volume, never in the release folder; unreachable
# storage refuses the run. Without --yes the plan is printed and nothing happens
# (exit 3, which tells demo.sh to stop); --ask prints the plan and goes on only when the name of the project is typed.
# The production decision (--force) is taken by demo.sh.
set -u
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/store-guard.sh"
usage='Usage: bin/demo-fresh.sh --environment <env> [--native] [--yes | --ask] [--accounts] [--no-accounts] [Docker selection flags]'
environment='' native='' yes='' ask='' accounts='' plan_accounts=1 fx=()
while [ $# -gt 0 ]; do
	case "$1" in
	--environment) [ $# -ge 2 ] || die "$usage"; environment=$2; shift 2 ;;
	--native) native=1; shift ;;
	--yes) yes=1; shift ;;
	--ask) ask=1; shift ;;
	--accounts) accounts=1; shift ;;
	--no-accounts) plan_accounts=0; shift ;;
	--mode | --db | --env-file) [ $# -ge 2 ] || die "$usage"; fx+=("$1" "$2"); shift 2 ;;
	--with-tools) fx+=("$1"); shift ;;
	*) die "$usage" ;;
	esac
done
[ -n "$environment" ] || die "$usage"
if [ -n "$native" ]; then
	engine=sqlite
	sqlite_file="$BASIC_ROOT/backend/var/data/basic.sqlite"
	media=${MEDIA_VOLUME_PATH:-$BASIC_ROOT/backend/var/media}
	console() { "$BASIC_ROOT/bin/dev-native-console.sh" "$@"; }
else
	explicit_media=${MEDIA_VOLUME_PATH:-} explicit_mail=${MAIL_VOLUME_PATH:-}
	. "$BASIC_ROOT/bin/_docker.sh" ${fx[@]+"${fx[@]}"}
	engine=$DB
	app=$(env_get APP_NAME basic)
	media=$MEDIA_VOLUME_PATH
	sqlite_path=$(env_get SQLITE_PATH var/data/basic.sqlite)
	case "$sqlite_path" in /* | *..* | *[!A-Za-z0-9_./-]*) die "SQLITE_PATH must be a relative path without .." ;; esac
	console() { dc run --rm --no-deps -T php php bin/console "$@"; }
	# CD deployment (dev, stage, production; #994): <app>_media and <app>_mail exist and are not bound inside the project folder
	# (plain named volumes, or a bind to a folder elsewhere on the host, owned by the container user). Their storage is reached
	# only through the php container: no host paths, no host permissions. The local stack binds ./docker-data/* inside the
	# project and keeps the host paths. Anything in between is ambiguous and refused.
	vol='' present=0 outside=0 inside_n=0 dev_media='' dev_mail=''
	for v in media mail; do
		docker volume inspect "${app}_$v" >/dev/null 2>&1 || continue
		present=$((present + 1))
		device=$(docker volume inspect "${app}_$v" --format '{{ index .Options "device" }}' 2>/dev/null | sed 's#/\./#/#g; s#//*#/#g')
		eval "dev_$v=\$device"
		case "$device" in
		"$PROJECT_DIR"/*) inside_n=$((inside_n + 1)) ;;
		*) outside=$((outside + 1)) ;;
		esac
	done
	[ "$present" = 0 ] || [ "$present" = 2 ] || die "Only one of the volumes ${app}_media and ${app}_mail exists; the storage is ambiguous, nothing was deleted."
	[ "$outside" = 0 ] || [ "$inside_n" = 0 ] || die "The volumes ${app}_media and ${app}_mail are bound partly inside the project and partly elsewhere; the storage is ambiguous, nothing was deleted."
	# A store bound inside the project is owned by the container user as well (uid of www-data, mode 700 for the mail store): the
	# host user cannot enter it, and a store the host emptied is unusable for the container on Docker Desktop (#2067). Both
	# kinds are therefore emptied by the running php container; the host only judges the path.
	if [ "$outside" = 2 ] || [ "$inside_n" = 2 ]; then
		vol=1
		for device in "$dev_media" "$dev_mail"; do
			[ -n "$device" ] || continue # a plain named volume has no host folder
			why=$(store_refuse "$device" "${HOME:-}" "$BASIC_ROOT") || die "The storage folder $why; nothing was deleted. Check MEDIA_VOLUME_PATH and MAIL_VOLUME_PATH."
		done
		if inside "$dev_media" "$dev_mail" || inside "$dev_mail" "$dev_media"; then die "The media storage '$dev_media' and the mail store '$dev_mail' lie inside each other; nothing was deleted."; fi
		# an explicit absolute path that is not the folder the volume is bound to would be ignored silently: refuse instead
		case "$explicit_media$explicit_mail$dev_media$dev_mail" in *:*) die "A media or mail path contains a colon; that is not supported here, nothing was deleted." ;; esac
		for pair in "MEDIA_VOLUME_PATH:$explicit_media:$dev_media" "MAIL_VOLUME_PATH:$explicit_mail:$dev_mail"; do
			name=${pair%%:*} rest=${pair#*:}; given=${rest%%:*} device=${rest#*:}
			[ -n "$given" ] || given=$(env_get "$name" "")
			case "$given" in /*) [ -z "$device" ] || [ "$given" = "$device" ] || die "$name '$given' differs from the folder the volume is bound to ('$device'); the storage is ambiguous, nothing was deleted." ;; esac
		done
	fi
fi
vol=${vol:-}
rt() { docker exec -i "${app}_php" "$@"; }
# Container mode: the console runs in the running container (its WORKDIR is /var/www/html/backend), never through `compose run`,
# which from a release folder can disagree with the deployed volumes ("Recreate (data will be lost)?").
if [ -n "$vol" ]; then console() { rt php bin/console "$@"; }; fi

if [ -n "$accounts" ]; then
	# Production: the accounts are created for this one run; the passwords go to the terminal once, never to a file, the
	# registry (.accounts.json rejects production by design) or a log.
	command -v jq >/dev/null 2>&1 || die "jq missing"
	for role in admin editorial contact; do
		upper=$(printf '%s' "$role" | tr '[:lower:]' '[:upper:]')
		email="qa-$role-production@example.invalid"
		# docker exec, not run: the password then travels in this process only and never reaches a container log
		if [ -n "$native" ]; then
			line=$(console app:staff:ensure "$email" --role "ROLE_$upper" --show-password --force-production --no-interaction --no-ansi | grep '^{' | tail -n 1)
		else
			line=$(docker exec -i "${app}_php" php bin/console app:staff:ensure "$email" --role "ROLE_$upper" --show-password --force-production --no-interaction --no-ansi | grep '^{' | tail -n 1)
		fi
		status=$(printf '%s' "$line" | jq -r '.status // "error"' 2>/dev/null || echo error)
		case "$status" in
		created) printf 'ACCOUNT %s %s password: %s\n' "$role" "$email" "$(printf '%s' "$line" | jq -r '.password')" ;;
		ok) printf 'ACCOUNT %s %s exists; its password is not shown\n' "$role" "$email" ;;
		*) info "Account $role not created (status $status): $(printf '%s' "$line" | jq -r '.reason // "no answer"' 2>/dev/null)" ;;
		esac
	done
	info "These passwords are shown once and stored nowhere. Change them or remove the accounts."
	exit 0
fi

# --- a media folder is only ever emptied when it is clearly the configured storage ---------------------------------------
safe_media() {
	local dir=$1 real
	case "$dir" in /*) ;; *) return 1 ;; esac
	[ -d "$dir" ] || return 1
	real=$(canon "$dir") || return 1
	case "$real" in / | /tmp | /var | /home | /Users | "${HOME:-/nonexistent}") return 1 ;; esac
	# at least three path components: never a top-level folder
	[ "$(printf '%s' "$real" | awk -F/ '{print NF-1}')" -ge 3 ] || return 1
	return 0
}
MEDIA_PARTS="private public protected"
# The privacy logs record permanent deletions and newsletter withdrawals. They outlive the database: a backup restored later
# needs them to repeat those actions (#2601).
MAIL_LOGS="deletions.jsonl newsletter-erasures.jsonl newsletter-withdrawals.jsonl account-erasures.jsonl"
# The mail store holds only year folders (YYYY/MM/...), the erasure logs and the lock files; anything else (a link too) means
# the path is not a mail store and is never emptied. find selects what is unknown, so no name is ever split or parsed: any
# output refuses, and so does a listing that fails.
mail_store_check() {
	local dir=$1 unknown
	[ -d "$dir" ] || return 0
	unknown=$(find "$dir/" -mindepth 1 -maxdepth 1 ! \( -type d -name '[0-9][0-9][0-9][0-9]' \) ! \( -type f \( -name deletions.jsonl \
		-o -name newsletter-erasures.jsonl -o -name newsletter-withdrawals.jsonl -o -name account-erasures.jsonl -o -name .snapshot.lock -o -name .withdrawals.lock -o -name .deletions.lock -o -name .gitkeep \) \)) || return 1
	[ -z "$unknown" ] || return 1
	unknown=$(find "$dir/" -mindepth 2 -maxdepth 2 ! \( -type d -name '[0-9][0-9]' \)) || return 1
	[ -z "$unknown" ]
}
mail_store_empty() { # everything but the erasure logs
	local dir=$1 log keep=()
	shift
	for log in "$@"; do keep+=(! -name "$log"); done
	find "${dir:?}" -mindepth 1 -maxdepth 1 "${keep[@]}" -exec rm -rf {} +
}
mail_store_ok() {
	if [ -n "$vol" ]; then rt bash -c "$(declare -f mail_store_check); mail_store_check \"\$1\"" bash "$1"; else mail_store_check "$1"; fi
}
media_count() { # entries of the three archived media folders
	local n=0 part
	if [ -n "$vol" ]; then
		rt sh -c 'n=0; for p in private public protected; do [ ! -d "$1/$p" ] || n=$((n + $(find "$1/$p" -mindepth 1 | wc -l))); done; echo $n' sh "$media" | tr -d ' ' || echo unreachable
		return
	fi
	for part in $MEDIA_PARTS; do [ ! -d "$media/$part" ] || n=$((n + $(find "$media/$part" -mindepth 1 2>/dev/null | wc -l))); done
	echo "$n"
}

db_state() { # present, absent or error for the database to be dropped (only SQLite can be absent)
	if [ "$engine" = sqlite ] && [ -n "$native" ]; then [ -e "$sqlite_file" ] && echo present || echo absent; else echo present; fi
}

if [ -n "$vol" ]; then
	media=/var/www/html/backend/var/media mail=/var/www/html/backend/var/mail
	backup_dir=/var/www/html/backend/var/data/backups
	[ "$(docker inspect --format '{{.State.Running}}' "${app}_php" 2>/dev/null)" = true ] || die "The media and mail volumes can only be reached through the container ${app}_php, which is not running; nothing was deleted."
	rt test -d "$media" && rt test -d "$mail" || die "The storage $media or $mail is not reachable in ${app}_php; nothing was deleted."
	case "$(media_count)" in '' | *[!0-9]*) die "The media storage in ${app}_php cannot be read; nothing was deleted." ;; esac
	mail_store_ok "$mail" || die "The mail store '$mail' in ${app}_php holds entries that are not part of a mail store (or cannot be read); it will not be emptied; nothing was deleted."
elif [ -n "$native" ]; then
	mail=${MAIL_VOLUME_PATH:-$BASIC_ROOT/backend/var/mail}
	backup_dir=${BACKUP_DIR:-$BASIC_ROOT/docker-data/backups}
else
	mail=$MAIL_VOLUME_PATH
	backup_dir=${BACKUP_DIR:-$(env_get BACKUP_DIR "$PROJECT_DIR/docker-data/backups")}
	case "$backup_dir" in /*) ;; *) backup_dir="$PROJECT_DIR/$backup_dir" ;; esac
fi
if [ -z "$vol" ]; then # host paths; the container paths of a named volume are fixed and separate
case "$mail" in /*) ;; *) die "MAIL_VOLUME_PATH must be an absolute path; nothing was deleted." ;; esac
# the mail store is emptied: it must not be the home folder, the project or a parent of either, and it must be resolvable
why=$(store_refuse "$mail" "${HOME:-}" "$BASIC_ROOT") || die "The mail store $why; it would not be emptied. Check MAIL_VOLUME_PATH; nothing was deleted."
mail_store_ok "$mail" || die "The mail store '$mail' holds entries that are not part of a mail store (only YYYY/MM folders, the erasure logs $MAIL_LOGS and lock files are); it will not be emptied. Check MAIL_VOLUME_PATH; nothing was deleted."
# What is deleted must never contain the backups or the other storage that survives: refuse before anything happens.
for guarded in "$backup_dir" "$mail"; do
	if inside "$guarded" "$media"; then die "'$guarded' lies inside the media storage '$media', which would be emptied; nothing was deleted. Point MEDIA_VOLUME_PATH, MAIL_VOLUME_PATH and BACKUP_DIR at separate folders."; fi
done
if inside "$backup_dir" "$mail" || inside "$media" "$mail"; then die "The backup folder '$backup_dir' or the media storage '$media' lies inside the mail store '$mail', which would be emptied; nothing was deleted."; fi
fi

# --- plan ----------------------------------------------------------------------------------------------------------------
backup_needed=1
if [ -n "$native" ] && [ "$(db_state)" = absent ] && { [ ! -d "$media" ] || [ "$(media_count)" = 0 ]; }; then
	# The validated store holds messages below YYYY/MM. Logs and locks at the root are not messages.
	if [ ! -d "$mail" ]; then
		backup_needed=0
	else
		entries=$(set -o pipefail; find "$mail/" -mindepth 3 -maxdepth 3 | wc -l) || die "Cannot read the mail store; nothing was deleted."
		if [ "$entries" -eq 0 ]; then backup_needed=0; fi
	fi
fi
[ -n "$vol" ] || safe_media "$media" || { [ ! -e "$media" ] && [ -n "$native" ]; } || die "Media storage '$media' is not a safe folder to empty (absolute, existing, not a top-level folder); nothing was deleted."
[ -n "$vol" ] || { safe_media "$mail" || [ ! -e "$mail" ]; } || die "Mail store '$mail' is not a safe folder to empty (absolute, existing, not a top-level folder); nothing was deleted."
printf 'Fresh demo load on environment: %s (database engine: %s)\n' "$environment" "$engine"
[ -z "$vol" ] || printf 'Storage: named Docker volumes, reached through the container %s_php; the backup is written to its data volume (%s)\n' "$app" "$backup_dir"
if [ -z "$native" ]; then
	printf 'Compose project: %s; environment file: %s\n' "$app" "$ENV_FILE"
	case "$engine" in
	sqlite) printf 'Database: /var/www/html/backend/%s in %s_data\n' "$sqlite_path" "$app" ;;
	mariadb) printf 'Database: %s in %s_mariadb\n' "$(env_get DB_NAME)" "$app" ;;
	postgres) printf 'Database: %s, schema public in %s_postgres\n' "$(env_get PG_NAME)" "$app" ;;
	esac
fi
printf 'This will\n'
if [ "$backup_needed" = 1 ]; then printf '  1. back up the database, media and mail with bin/backup.sh (aborts everything if the backup fails or is incomplete)\n'; else printf '  1. (no database, media or messages yet: no backup needed)\n'; fi
case "$engine" in
sqlite) printf '  2. DELETE the SQLite database file%s\n' "${sqlite_file:+ $sqlite_file}" ;;
mariadb) printf '  2. DROP and recreate the MariaDB database (container %s_mariadb)\n' "${app:-basic}" ;;
postgres) printf '  2. DROP and recreate the PostgreSQL schema public (container %s_postgres)\n' "${app:-basic}" ;;
esac
printf '  3. DELETE private/, public/ and protected/ inside the media storage %s (exactly what the backup archives), and every file inside the mail store %s (it is backed up with the database) except the erasure logs, which stay\n' "$media" "$mail"
printf '  4. clear the caches and the Messenger queues (they live in the database), run the migrations and the base seed\n'
if [ "$plan_accounts" = 1 ]; then
	printf '  5. load the demo set and ensure the role accounts\n'
else
	printf '  5. load the demo set (role accounts skipped by --no-accounts)\n'
fi
if [ -n "$ask" ]; then
	# The operator of a live site answers with the name, not with a reflex (#2600); --ask wins over --yes.
	yes=''
	name=${app:-native}
	printf "This deletes the database, %s media entries and the stored mails of '%s'. After it the way back is the backup.\nType %s to go on: " "$(media_count)" "$name" "$name"
	answer=''
	IFS= read -r answer || true
	printf '\n'
	[ "$answer" != "$name" ] || yes=1
fi
if [ -z "$yes" ]; then
	if [ -n "$ask" ]; then printf 'The answer was not the name. Nothing was changed.\n'; else printf 'Nothing was changed. Run again with --yes to do it.\n'; fi
	exit 3
fi

if [ -n "$native" ] && [ -s "$BASIC_ROOT/var/dev-native.pid" ]; then
	die "Stop the native stack with make dev-native-stop before --fresh --yes; start it afterwards with make dev-native. Nothing was changed."
fi

# The console is needed after the wipe; prove it works now, before anything is backed up or deleted.
console about --no-interaction >/dev/null 2>&1 || die "The console cannot be run (${vol:+container ${app}_php}${vol:-compose run or native console}); nothing was backed up or deleted."

# --- 1 backup (mandatory everywhere, also with --force) --------------------------------------------------------------------
verify_backup() { # $1: archive; present, non-empty, manifest of this tool and this engine
	if [ -n "$vol" ]; then rt test -s "$1"; else [ -s "$1" ]; fi || return 1
	if [ -n "$vol" ]; then rt tar -xzOf "$1" manifest.json; else tar -xzOf "$1" manifest.json; fi 2>/dev/null | jq -e --arg e "$engine" --arg m "$media_before" '.generator == "basic bin/backup.sh" and .engine == $e and (.files | type == "array") and (.finished_at | type == "string") and ([.files[].path] | any(startswith("db/"))) and (($m == "0") or ([.files[].path] | any(startswith("media/"))))' >/dev/null
}
. "$BASIC_ROOT/bin/lib/stack-work.sh"
if [ -n "$native" ]; then
	ENV_FILE=${DOCKER_ENV_FILE:-$BASIC_ROOT/.env}
fi
stack=$(stack_directory "$ENV_FILE") || die "Cannot find the stack directory; nothing was deleted."
fixture_backup_lock "$stack"
# Data can appear while the operator confirms the plan or waits for the lock.
media_before=$(media_count)
if [ "$backup_needed" = 0 ] && { [ "$(db_state)" != absent ] || [ "$media_before" != 0 ]; }; then backup_needed=1; fi
if [ "$backup_needed" = 1 ]; then
	result=$(mktemp "${TMPDIR:-/tmp}/basic-fresh-backup.XXXXXX") || die "no temporary file; nothing was deleted"
	trap 'rm -f "$result"' EXIT
	if [ -n "$vol" ]; then
		# bin/backup.sh --runtime inside the container, as the deploy does: database, media and mail from the volumes, archive in the data volume
		backup_settings "$stack" || die "The settings of the backup cannot be read; nothing was deleted."
		stack_docker_guard "$fixture_stack"
		docker exec -i ${backup_options[@]+"${backup_options[@]}"} "${app}_php" bash -c 'cd /var/www/html && f=$(mktemp) && { bash bin/backup.sh --runtime --result-file "$f" >&2; rc=$?; [ "$rc" = 0 ] && cat "$f"; rm -f "$f"; exit "$rc"; }' >"$result" || die "The backup failed; nothing was deleted."
	elif [ -n "$native" ]; then
		MIGRATION_STACK_LOCK="$fixture_stack" BACKUP_SQLITE_FILE=$sqlite_file MEDIA_VOLUME_PATH=$media MAIL_VOLUME_PATH=$mail "$BASIC_ROOT/bin/backup.sh" --db sqlite --result-file "$result" || die "The backup failed; nothing was deleted."
	else
		MIGRATION_STACK_LOCK="$fixture_stack" "$BASIC_ROOT/bin/backup.sh" --db "$engine" --result-file "$result" || die "The backup failed; nothing was deleted."
	fi
	archive=$(head -n 1 "$result")
	verify_backup "$archive" || die "The backup '$archive' is missing, empty, has no valid manifest, no db/ entry, or no media entries although the media storage holds files; nothing was deleted."
	if [ -z "$vol" ] && { inside "$archive" "$media" || inside "$archive" "$mail"; }; then die "The backup '$archive' lies inside a folder that would be emptied; nothing was deleted."; fi
	info "Backup verified: $archive"
	if [ -n "$vol" ]; then printf 'BACKUP %s (in container %s_php)\n' "$archive" "$app"; else printf 'BACKUP %s\n' "$archive"; fi
fi

fail_after() { die "$1 The backup is '${archive:-none (nothing existed to back up)}'; restore from it if needed."; }

# --- 2 database ---------------------------------------------------------------------------------------------------------
# A host backup checks the guard itself. Arm it before the first Docker write.
if [ -z "$native" ] && [ -z "$vol" ]; then stack_docker_guard "$fixture_stack"; fi
console messenger:stop-workers --no-interaction >/dev/null 2>&1 || true
case "$engine" in
sqlite)
	if [ -n "$native" ]; then
		rm -f "$sqlite_file" "$sqlite_file-wal" "$sqlite_file-shm" || fail_after "The SQLite file could not be deleted."
	else
		docker exec -i "${app}_php" sh -c 'f=/var/www/html/backend/$1; rm -f "$f" "$f-wal" "$f-shm"' sh "$sqlite_path" || fail_after "The SQLite file could not be deleted."
	fi ;;
mariadb) docker exec -i "${app}_mariadb" sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --user=root -e "DROP DATABASE IF EXISTS \`$MARIADB_DATABASE\`; CREATE DATABASE \`$MARIADB_DATABASE\`; GRANT ALL ON \`$MARIADB_DATABASE\`.* TO \`$MARIADB_USER\`@\`%\`;"' || fail_after "The MariaDB database could not be recreated." ;;
postgres) docker exec -i "${app}_postgres" sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --no-psqlrc -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"' || fail_after "The PostgreSQL schema could not be recreated." ;;
esac

# --- 3 media storage and mail store (these folders only, and only what the backup archives) ---------------------------------
if [ -n "$vol" ]; then
	rt sh -c 'for p in private public protected; do rm -rf "${1:?}/$p" || exit 1; done' sh "$media" || fail_after "The media folders could not be emptied."
	mail_store_ok "$mail" || fail_after "Mail store '$mail' is not a mail store."
	rt bash -c "$(declare -f mail_store_empty); mail_store_empty \"\$@\"" bash "$mail" $MAIL_LOGS || fail_after "The mail store could not be emptied."
else
safe_media "$media" || [ ! -e "$media" ] || fail_after "Media storage '$media' is not a safe folder to empty."
for part in $MEDIA_PARTS; do
	[ ! -d "$media/$part" ] || rm -rf "${media:?}/$part" || fail_after "The media folder $part could not be emptied."
done
if [ -d "$mail" ]; then
	safe_media "$mail" && mail_store_ok "$mail" || fail_after "Mail store '$mail' is not a safe folder to empty."
	mail_store_empty "$mail" $MAIL_LOGS || fail_after "The mail store could not be emptied."
fi
fi

# --- 4 caches, migrations, queue tables, base seed --------------------------------------------------------------------------
console cache:clear --no-warmup --no-interaction >/dev/null || fail_after "The cache could not be cleared after the wipe."
console cache:pool:clear insights.dedupe --no-interaction >/dev/null ||
	echo 'WARNING: Visitor cache could not be cleared; continuing startup.' >&2
console doctrine:migrations:migrate --no-interaction --allow-no-migration || fail_after "The migrations failed after the wipe."
console cache:warmup --no-interaction || fail_after "The cache could not be warmed after migration."
console messenger:setup-transports --no-interaction || fail_after "The Messenger tables could not be created."
console app:seed || fail_after "The base seed failed."
if [ -z "$native" ]; then stack_docker_finished "$fixture_stack"; fi
info "Fresh environment ready."
