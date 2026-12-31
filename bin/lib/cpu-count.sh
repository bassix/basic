#!/bin/bash
# Worker capacity, Bash 3.2. No .env or external services; cgroup paths are overridable for shell fixtures.
# CLI: [--limit | --cap <default> | --run <command...>]. Without a quota, --limit prints nothing.

cpu_host_count() {
	local count
	count=$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)
	printf '%s\n' "$count" | awk 'NR == 1 {n=$1} END {print (n ~ /^[0-9]+$/ && n > 0) ? n : 1}'
}

# Print quotas from a controller's current group and its visible ancestors.
cpu_group_quotas() {
	local dir=$1 root=$2
	while :; do
		if [ -r "$dir/cpu.max" ]; then
			awk 'NF == 2 && $1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ && $1 > 0 && $2 > 0 {print $1/$2}' "$dir/cpu.max"
		elif [ -r "$dir/cpu.cfs_quota_us" ] && [ -r "$dir/cpu.cfs_period_us" ]; then
			awk 'NR == FNR {quota=$1; next}
				$1 ~ /^[0-9]+$/ && quota ~ /^[0-9]+$/ && quota > 0 && $1 > 0 {print quota/$1}' \
				"$dir/cpu.cfs_quota_us" "$dir/cpu.cfs_period_us"
		fi
		[ "$dir" != "$root" ] || break
		dir=${dir%/*}
	done
}

cpu_quota_count() {
	local root=${CPU_CGROUP_ROOT:-/sys/fs/cgroup} proc=${CPU_PROC_CGROUP:-/proc/self/cgroup} base path controller
	root=${root%/}
	{
		# A private cgroup namespace exposes the current group at the mount root.
		for base in "$root" "$root/cpu" "$root/cpu,cpuacct" "$root/cpuacct,cpu"; do
			cpu_group_quotas "$base" "$base"
		done
		# A host cgroup namespace exposes it below the mount root; parents can impose a tighter quota.
		if [ -r "$proc" ]; then
			while IFS=: read -r _ controller path; do
				case "$path" in /*) ;; *) continue ;; esac
				case "$path/" in *'/../'* | *'/./'*) continue ;; esac
				case ",$controller," in
				,,) cpu_group_quotas "$root${path%/}" "$root" ;;
				*,cpu,*)
					for base in "$root/cpu" "$root/cpu,cpuacct" "$root/cpuacct,cpu"; do
						cpu_group_quotas "$base${path%/}" "$base"
					done
					;;
				esac
			done <"$proc"
		fi
	} | awk -v host="$(cpu_host_count)" '
		$1 > 0 {if (!limit || $1 < limit) limit=$1}
		END {if (limit) {n=int(limit); if (n < 1) n=1; print (n < host ? n : host)}}'
}

# Preserve a tool's existing default when unlimited, and smaller explicit counts when limited.
cpu_cap_workers() {
	local requested=${1:-} limit=${2:-$(cpu_quota_count)}
	if [ -z "$limit" ]; then printf '%s\n' "$requested"; return; fi
	printf '%s\n' "$requested" | awk -v limit="$limit" '
		{print ($0 ~ /^[0-9]+$/ && $0 > 0 && $0 < limit) ? $0 : limit}'
}

cpu_count() {
	local limit
	limit=$(cpu_quota_count)
	if [ -n "$limit" ]; then printf '%s\n' "$limit"; else cpu_host_count; fi
}

# PHP enables its prefork pool only above one; an absent value selects single-process mode.
cpu_php_server_workers() {
	local workers
	workers=$(cpu_cap_workers "${1:-}")
	[ "$workers" = 1 ] || printf '%s\n' "$workers"
	return 0
}

# All these settings are ceilings for worker/thread pools, never test timeouts or budgets.
cpu_export_limits() {
	local limit
	limit=$(cpu_quota_count)
	[ -n "$limit" ] || return 0
	if [ -n "${PHP_CLI_SERVER_WORKERS:-}" ]; then
		PHP_CLI_SERVER_WORKERS=$(cpu_php_server_workers "$PHP_CLI_SERVER_WORKERS")
		if [ -n "$PHP_CLI_SERVER_WORKERS" ]; then export PHP_CLI_SERVER_WORKERS; else unset PHP_CLI_SERVER_WORKERS; fi
	fi
	export NG_BUILD_MAX_WORKERS="$(cpu_cap_workers "${NG_BUILD_MAX_WORKERS:-}" "$limit")"
	export BIOME_THREADS="$(cpu_cap_workers "${BIOME_THREADS:-}" "$limit")"
	export RAYON_NUM_THREADS="$(cpu_cap_workers "${RAYON_NUM_THREADS:-}" "$limit")"
	export GOMAXPROCS="$(cpu_cap_workers "${GOMAXPROCS:-}" "$limit")"
	export UV_THREADPOOL_SIZE="$(cpu_cap_workers "${UV_THREADPOOL_SIZE:-}" "$limit")"
	# PHPStan and Rector use Fidry's count-limit finder, which accepts this ceiling.
	export KUBERNETES_CPU_LIMIT="$(cpu_cap_workers "${KUBERNETES_CPU_LIMIT:-}" "$limit")"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
	case "${1:-}" in
	'') cpu_count ;;
	--limit) cpu_quota_count ;;
	--cap) cpu_cap_workers "${2:-}" ;;
	--run)
		shift
		cpu_export_limits
		if [ "${1:-}:${2:-}" = node:--test ]; then
			limit=$(cpu_quota_count)
			if [ -n "$limit" ]; then
				shift 2
				exec node --test --test-concurrency="$limit" "$@"
			fi
		fi
		exec "$@"
		;;
	*) printf 'Usage: cpu-count.sh [--limit | --cap <default> | --run <command...>]\n' >&2; exit 2 ;;
	esac
fi
