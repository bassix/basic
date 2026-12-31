#!/bin/bash
# Refreshes a RUNNING local Docker stack after a pull or fast-forward (#1186). Called by bin/sync.sh; safe to run by hand.
# Usage: bin/stack-refresh.sh <tree> [<old-sha> <new-sha>]
#   - migrations pending (doctrine:migrations:up-to-date fails): bin/db-migrate.sh, which takes a backup first;
#   - backend/composer.lock changed: composer install in the php container;
#   - development node_modules volumes: compare install contents; stop watchers before repairing stale dependencies;
#   - design/ or frontend/tools/tokens changed: yarn tokens:build in the node container (the dev server runs it at start only).
# No running stack of the APP_NAME of <tree>/.env (containers <APP_NAME>_php / _node): prints nothing and does nothing.
# Every running service must belong to this checkout's Compose working directory before any refresh step runs.
# Only local docker and git commands run; the .env is read for APP_NAME only, never written, and no value is printed besides it.
set -u
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/resource-gate.sh"
tree=${1:-$BASIC_ROOT} old=${2:-} new=${3:-}
command -v docker >/dev/null 2>&1 || exit 0
[ -f "$tree/.env" ] || exit 0
app=$(sed -En 's/^[[:space:]]*(export[[:space:]]+)?APP_NAME=//p' "$tree/.env" | tail -n 1 | tr -d "\"'\r")
case "$app" in '' | *[!A-Za-z0-9_.-]*) exit 0 ;; esac
running=$(docker ps --format '{{.Names}}' 2>/dev/null) || exit 0
php=${app}_php node=${app}_node
printf '%s\n' "$running" | grep -qFx "$php" || exit 0
tree=$(cd "$tree" && pwd -P) || exit 1

owns_container() {
	local directory physical
	directory=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$1" 2>/dev/null) || return 1
	[ -n "$directory" ] && [ -d "$directory" ] || return 1
	physical=$(cd "$directory" && pwd -P) || return 1
	[ "$physical" = "$tree" ]
}
for container in "$php" "$node"; do
	printf '%s\n' "$running" | grep -qFx "$container" || continue
	if ! owns_container "$container"; then
		info "Stack $app not refreshed: $container Compose working directory does not match this checkout"
		exit 1
	fi
done

changed() { [ -n "$old" ] && [ "$old" != "$new" ] && ! git -C "$tree" diff --quiet "$old" "$new" -- "$@"; }
done_steps=() failed=()
failure_output_lines=20
capture_output() {
	local label=$1 output rc
	shift
	if ! output=$(mktemp "${TMPDIR:-/tmp}/basic-refresh.XXXXXX"); then
		failed[${#failed[@]}]=$label
		info "Stack $app FAILED: $label; cannot capture command output"
		return 1
	fi
	"$@" >"$output" 2>&1
	rc=$?
	if [ "$rc" = 0 ]; then
		rm -f "$output"
		return 0
	fi
	info "Stack $app FAILED: $label (exit $rc); last $failure_output_lines output lines:"
	tail -n "$failure_output_lines" "$output" >&2
	rm -f "$output"
	failed[${#failed[@]}]=$label
	return 1
}
with_resources() {
	local label=$1
	shift
	resource_gate "Stack $app $label" && "$@"
}
attempt() { # Successful probes do not count as refresh work.
	local label=$1
	shift
	capture_output "$label" with_resources "$label" "$@"
}
record_step() {
	local runner=$1 label=$2
	shift
	if "$runner" "$@"; then
		done_steps[${#done_steps[@]}]=$label
		return 0
	fi
	return 1
}
step() { record_step attempt "$@"; }
inspect_modules() {
	local format='{{range .Mounts}}{{if eq .Destination "/app/node_modules"}}{{.Type}}{{end}}{{end}}'
	modules=$(docker inspect --format "$format" "$node") || return 1
	[ "$modules" = volume ] || return 0
	format='{{range .Mounts}}{{if eq .Destination "/docs/handbook"}}{{.Type}}{{end}}{{end}}'
	local handbook
	handbook=$(docker inspect --format "$format" "$node") || return 1
	if [ "$handbook" != bind ]; then
		info 'Node lacks the docs/handbook bind mount. Run make up to recreate the dev stack.'
		return 1
	fi
}
compare_dependencies() {
	dependency_state=$(docker exec -i -w /app "$node" bash -s -- check <"$dependency_script")
}
inspect_installer() {
	local tmpfs mount has_tmp=0
	local format='{{range $path, $options := .HostConfig.Tmpfs}}{{printf "%s:%s\n" $path $options}}{{end}}'
	image=$(docker inspect --format '{{.Image}}' "$node") || return 1
	memory=$(docker inspect --format '{{.HostConfig.Memory}}' "$node") || return 1
	tmpfs=$(docker inspect --format "$format" "$node") || return 1
	tmpfs_args=()
	while IFS= read -r mount; do
		[ -n "$mount" ] || continue
		tmpfs_args+=(--tmpfs "$mount")
		case "$mount" in /tmp:*) has_tmp=1 ;; esac
	done <<<"$tmpfs"
	if [ "$has_tmp" = 0 ]; then
		info 'Node has no /tmp tmpfs; refusing dependency repair before stopping Node'
		return 1
	fi
	case "$image" in
	sha256:*) ;;
	*)
		info 'Node image ID is unavailable'
		return 1
		;;
	esac
	case "$memory" in
	'' | *[!0-9]* | 0)
		info 'Node memory limit is unavailable'
		return 1
		;;
	esac
}
run_installer() {
	docker run --rm -i --pull never --volumes-from "$node" --workdir /app --user node \
		"${tmpfs_args[@]}" \
		--read-only --cap-drop ALL --security-opt no-new-privileges --memory "$memory" \
		--entrypoint bash "$image" -s -- "$1" <"$dependency_script"
}
wait_for_node() {
	# Match docker-up.sh's 420-second compilation allowance; tests inject the probe budget.
	local attempts=${STACK_REFRESH_HEALTH_ATTEMPTS:-84} poll_seconds=5 status
	local format='{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}'
	case "$attempts" in
	'' | *[!0-9]* | 0)
		info 'STACK_REFRESH_HEALTH_ATTEMPTS must be a positive integer'
		return 1
		;;
	esac
	while [ "$attempts" -gt 0 ]; do
		if ! status=$(docker inspect --format "$format" "$node"); then
			status='inspection failed'
			break
		fi
		case "$status" in
		'running healthy') return 0 ;;
		'running starting') ;;
		*) break ;;
		esac
		attempts=$((attempts - 1))
		[ "$attempts" -gt 0 ] || break
		sleep "$poll_seconds"
	done
	info "Node did not become healthy (last state: $status)"
	docker logs --tail "$failure_output_lines" "$node" >&2
	return 1
}
refresh_dependencies() {
	attempt 'node installer inspection' inspect_installer || return 1
	attempt 'node installer probe' run_installer probe || return 1
	attempt 'Node stop' docker stop "$node" || return 1
	node_stopped=1
	if ! step 'yarn install + tokens:build' run_installer install; then
		node_repair_failed=1
		start_node && node_recovered=1
		return 1
	fi
	start_node || return 1
	node_refreshed=1
}
start_node() {
	# Resuming the stopped service must not wait for admission of new work after a failed repair.
	record_step capture_output 'Node start' docker start "$node" || return 1
	node_stopped=0
	record_step capture_output 'Node health' wait_for_node || return 1
}
has_node=0
printf '%s\n' "$running" | grep -qFx "$node" && has_node=1

if changed backend/composer.lock; then
	step 'composer install' docker exec -w /var/www/html/backend "$php" composer install --no-interaction
fi
node_ready=1 node_refreshed=0 node_stopped=0 modules=''
node_repair_failed=0 node_recovered=0
dependency_script="$BASIC_ROOT/bin/lib/node-dependencies.sh"
if [ "$has_node" = 1 ]; then
	if ! attempt 'node dependency inspection' inspect_modules; then
		node_ready=0
	fi
	if [ "$node_ready" = 1 ] && [ "$modules" = volume ]; then
		if ! attempt 'node dependency comparison' compare_dependencies; then
			node_ready=0
		elif [ "$dependency_state" = stale ]; then
			refresh_dependencies || node_ready=0
		elif [ "$dependency_state" != current ]; then
			failed[${#failed[@]}]='node dependency comparison: unexpected result'
			node_ready=0
		fi
	fi
fi
docker exec "$php" php bin/console doctrine:migrations:up-to-date >/dev/null 2>&1
if [ $? -eq 1 ]; then step 'migrations (backup taken)' "$tree/bin/db-migrate.sh"; fi
if [ "$modules" = volume ] && [ "$node_ready" = 1 ] && [ "$node_refreshed" = 0 ] && changed design frontend/tools/tokens docs/handbook frontend/tools/handbook.mjs; then
	step 'tokens:build' docker exec "$node" yarn tokens:build
fi

# A running watcher container can lose a server even when dependencies are current.
details='; see causes above'
if [ "$has_node" = 1 ] && [ "$node_stopped" = 0 ]; then
	[ "${#failed[@]}" -gt 0 ] || details=''
	format='{{with .State.Health}}{{if eq .Status "unhealthy"}}node unhealthy{{$last := ""}}{{range .Log}}{{$last = .Output}}{{end}}{{if $last}}: {{$last}}{{end}}{{end}}{{end}}'
	if ! health=$(docker inspect --format "$format" "$node" 2>/dev/null); then
		failed[${#failed[@]}]='node health inspection'
	elif [ -n "$health" ]; then
		failed[${#failed[@]}]=$(printf '%s' "$health" | tr -s '\r\n' ' ')
	fi
fi

summary="Stack $app refreshed:"
if [ "${#failed[@]}" -gt 0 ]; then summary="Stack $app refresh incomplete:"; fi
if [ "${#done_steps[@]}" -gt 0 ]; then
	summary="$summary ${done_steps[*]}"
elif [ "${#failed[@]}" -gt 0 ]; then
	summary="$summary no steps completed"
else
	summary="$summary nothing to do"
fi
if [ "$node_stopped" = 1 ]; then
	summary="$summary; Node remains stopped; Node start failed"
elif [ "$node_recovered" = 1 ]; then
	summary="$summary; Node runs on old dependencies (available tree); repair incomplete"
elif [ "$node_repair_failed" = 1 ]; then
	summary="$summary; Node started on old dependencies; recovery health check failed"
fi
if [ "${#failed[@]}" -gt 0 ]; then
	info "$summary; FAILED: ${failed[*]}$details"
	exit 1
fi
info "$summary"
