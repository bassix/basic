#!/bin/bash
# Executes the supplied helper in a fixture tree; refuses installation while watchers run.
printf '%s\n' "$*" >>"$FAKE_LOG"
case "$1" in
ps)
	printf '%s\n' ${FAKE_RUNNING:-}
	;;
inspect)
	case "$3" in
	*'com.docker.compose.project.working_dir'*)
		[ "${FAKE_OWNER_FAIL:-0}" != 1 ] || exit "$FAKE_FAILURE_EXIT"
		if [ "${FAKE_FOREIGN_NODE:-0}" = 1 ] && [ "$4" = demo_node ]; then
			printf '%s\n' "$FAKE_FOREIGN_DIR"
		else
			printf '%s\n' "${FAKE_WORKING_DIR:-}"
		fi
		exit 0
		;;
	esac
	if [ "${FAKE_FAIL_STEP:-}" = inspect ]; then
		printf 'fixture inspect failure\n' >&2
		exit "$FAKE_FAILURE_EXIT"
	fi
	case "$3" in
	'{{.Image}}') printf 'sha256:fixture\n' ;;
	'{{.HostConfig.Memory}}') printf '%s\n' "$FAKE_MEMORY_BYTES" ;;
	*'/docs/handbook'*) printf '%s\n' "${FAKE_HANDBOOK-bind}" ;;
	*'HostConfig.Tmpfs'*) printf '%s\n' "$FAKE_TMPFS" ;;
	*'with .State.Health'*)
		[ "${FAKE_HEALTH_STATE_FAIL:-0}" != 1 ] || exit "$FAKE_FAILURE_EXIT"
		if [ -n "${FAKE_LAST_HEALTH:-}" ]; then
			printf 'node unhealthy: %s\n' "$FAKE_LAST_HEALTH"
		fi
		;;
	*'State.Status'*)
		if [ "${FAKE_HEALTH_INSPECT_FAIL:-0}" = 1 ]; then
			printf 'fixture health inspection failure\n' >&2
			exit "$FAKE_FAILURE_EXIT"
		fi
		if [ "${FAKE_FAIL_STEP:-}" = health ] || [ "${FAKE_RECOVERY_HEALTH_FAIL:-0}" = 1 ]; then
			printf 'running starting\n'
		elif [ -f "$FAKE_STOPPED.health" ]; then
			rm "$FAKE_STOPPED.health"
			printf 'running starting\n'
		else
			printf 'running healthy\n'
		fi
		;;
	*) printf '%s\n' "${FAKE_MODULES:-}" ;;
	esac
	;;
exec)
	case "$*" in
	*up-to-date*) exit "${FAKE_UPTODATE_RC:-0}" ;;
	*'bash -s -- check')
		if [ "${FAKE_FAIL_STEP:-}" = compare ]; then
			printf 'fixture compare failure\n' >&2
			exit "$FAKE_FAILURE_EXIT"
		fi
		cd "$FAKE_FRONTEND" || exit 1
		bash -s -- check
		;;
	*'yarn tokens:build')
		cd "$FAKE_FRONTEND" || exit 1
		yarn tokens:build
		;;
	*'composer install'*)
		if [ "${FAKE_FAIL_STEP:-}" = composer ]; then
			printf 'fixture composer failure\n' >&2
			exit "$FAKE_FAILURE_EXIT"
		fi
		;;
	esac
	;;
stop | start)
	if [ "${FAKE_FAIL_STEP:-}" = "$1" ] || { [ "$1" = start ] && [ "${FAKE_START_FAIL:-0}" = 1 ]; }; then
		printf 'fixture %s failure\n' "$1" >&2
		exit "$FAKE_FAILURE_EXIT"
	fi
	if [ "$1" = stop ]; then
		: >"$FAKE_STOPPED"
	else
		rm -f "$FAKE_STOPPED"
		: >"$FAKE_STOPPED.health"
	fi
	;;
run)
	mode=${!#}
	if [ "$mode" = install ] && [ ! -f "$FAKE_STOPPED" ]; then
		printf 'refused installation while watchers run\n' >&2
		exit "$FAKE_FAILURE_EXIT"
	fi
	cd "$FAKE_FRONTEND" || exit 1
	bash -s -- "$mode"
	;;
logs) printf 'fixture dev server startup failure\n' ;;
*) exit 2 ;;
esac
