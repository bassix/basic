# shellcheck shell=bash
# Shared admission gate for heavy tools (#1632). Bash 3.2; environment only, never .env.
# Probes print numeric metrics, never process arguments. Functions can be stubbed by shell tests.
[ "${RESOURCE_GATE_LOADED:-0}" != 1 ] || return 0
RESOURCE_GATE_LOADED=1
# Numbers are read and printed with a decimal point in every locale (#2102): awk compares and formats by the locale, and LC_ALL
# beats LC_NUMERIC, so every call goes through this one function instead of an export that would leak into the caller.
gate_awk() { LC_ALL=C awk "$@"; }

resource_gate_sleep() { sleep "$1"; }
resource_gate_disabled() {
	[ "${RESOURCE_GATE_DISABLED:-0}" = 1 ] ||
		{ { [ "${CI:-}" = true ] || [ "${GITEA_ACTIONS:-}" = true ]; } && [ "${RESOURCE_GATE_IN_CI:-0}" != 1 ]; }
}
resource_gate_now() { printf '%s\n' "$SECONDS"; }

resource_gate_config() {
	RESOURCE_GATE_LOAD_PER_CORE=${RESOURCE_GATE_LOAD_PER_CORE:-1.5}
	RESOURCE_GATE_MIN_MEMORY_GB=${RESOURCE_GATE_MIN_MEMORY_GB:-8}
	RESOURCE_GATE_MIN_DISK_GB=${RESOURCE_GATE_MIN_DISK_GB:-50}
	RESOURCE_GATE_MAX_WAIT=${RESOURCE_GATE_MAX_WAIT:-1800}
	RESOURCE_GATE_POLL=${RESOURCE_GATE_POLL:-10}
	RESOURCE_GATE_SWAP_SAMPLE=${RESOURCE_GATE_SWAP_SAMPLE:-1}
	# The existing slot override also controls the cross-project process ceiling; zero disables both.
	RESOURCE_GATE_CODEX_MAX=${AI_CODEX_LOCK_SLOTS:-12}
	RESOURCE_GATE_WORKTREES_WARN=${RESOURCE_GATE_WORKTREES_WARN:-40}
	# Skip optional capacity limits with the brake; topic/review exclusivity still applies.
	if resource_gate_disabled; then RESOURCE_GATE_CODEX_MAX=0; return 0; fi
	local value
	for value in "$RESOURCE_GATE_LOAD_PER_CORE" "$RESOURCE_GATE_MIN_MEMORY_GB" "$RESOURCE_GATE_MIN_DISK_GB"; do
		if ! gate_awk -v n="$value" 'BEGIN {exit !(n ~ /^[0-9]+([.][0-9]+)?$/ && n > 0)}'; then
			printf 'ERROR: resource gate thresholds must be positive numbers\n' >&2
			return 1
		fi
	done
	for value in "$RESOURCE_GATE_MAX_WAIT" "$RESOURCE_GATE_POLL" "$RESOURCE_GATE_SWAP_SAMPLE" "$RESOURCE_GATE_CODEX_MAX" "$RESOURCE_GATE_WORKTREES_WARN"; do
		case "$value" in '' | *[!0-9]*) printf 'ERROR: resource gate intervals and ceilings must be integers\n' >&2; return 1 ;; esac
	done
	if [ "$RESOURCE_GATE_POLL" -eq 0 ] || [ "$RESOURCE_GATE_SWAP_SAMPLE" -eq 0 ]; then
		printf 'ERROR: resource gate polling and swap sampling must be positive\n' >&2
		return 1
	fi
}

# load and logical cores. Linux load is the 1-minute value, like vm.loadavg on macOS.
resource_probe_cpu() {
	local load cores
	case "$(uname -s)" in
	Darwin)
		# Query separately: structured sysctl values need not end with a newline.
		load=$(sysctl -n vm.loadavg) || return 1
		cores=$(sysctl -n hw.logicalcpu) || return 1
		printf '%s\n' "$load" | gate_awk -v cores="$cores" '{printf "%s %s\n", $2, cores}'
		;;
	Linux)
		cores=$(getconf _NPROCESSORS_ONLN) || return 1
		gate_awk -v cores="$cores" '{print $1, cores; exit}' /proc/loadavg
		;;
	*) return 1 ;;
	esac
}

# Resolve cgroup v2 in both host and container cgroup namespaces. Status 2 means no unified cgroup.
resource_probe_cgroup_dir() {
	local path
	path=$(gate_awk -F: '$1 == "0" {print $3}' /proc/self/cgroup) || return 1
	[ -n "$path" ] || return 2
	case "$path" in /*) ;; *) return 1 ;; esac
	printf '%s\n' "/sys/fs/cgroup$path"
}

# Container swap usage is scoped; /proc/vmstat also counts unrelated host workloads.
resource_probe_cgroup_memory() {
	local dir=$1 available=$2
	gate_awk -v host="$available" '
		FILENAME ~ /\/memory.current$/ {if (NF != 1 || $1 !~ /^[0-9]+$/) exit 1; used=$1; current++}
		FILENAME ~ /\/memory.max$/ {if (NF != 1 || $1 !~ /^(max|[0-9]+)$/) exit 1; limit=$1; maximum++}
		FILENAME ~ /\/memory.stat$/ && $1 == "inactive_file" {
			if (NF != 2 || $2 !~ /^[0-9]+$/) exit 1; reclaimable=$2; inactive++
		}
		FILENAME ~ /\/memory.swap.current$/ {if (NF != 1 || $1 !~ /^[0-9]+$/) exit 1; swap=$1; swapped++}
		END {
			if (current != 1 || maximum != 1 || inactive != 1 || swapped != 1) exit 1
			available=host
			if (limit != "max") {
				remaining=(limit-used+reclaimable)/1024
				if (remaining < 0) remaining=0
				if (remaining < available) available=remaining
			}
			printf "normal %.0f %.0f\n", available, swap/1024
		}' "$dir/memory.current" "$dir/memory.max" "$dir/memory.stat" "$dir/memory.swap.current" || return 1
}

# pressure, available KiB, swap KiB; unknown disables only that metric.
# Compare growth between samples, not swap already in use.
resource_probe_memory() {
	local pressure stats page available dir status level total
	case "$(uname -s)" in
	Darwin)
		pressure=$(sysctl -n kern.memorystatus_vm_pressure_level) || pressure=unknown
		case "$pressure" in 1) pressure=normal ;; 2) pressure=warn ;; 4) pressure=critical ;; *) pressure=unknown ;; esac
		# The kernel estimate also drives memory_pressure's percentage. Do not add
		# purgeable/compressed pages to VM queues: they overlap or are already in use.
		level=$(sysctl -n kern.memorystatus_level) || level=''
		total=$(sysctl -n hw.memsize) || total=''
		available=$(gate_awk -v level="$level" -v total="$total" 'BEGIN {
			if (level ~ /^[0-9]+$/ && level <= 100 && total ~ /^[0-9]+$/ && total > 0)
				printf "%.0f", int(total/1024*level/100)
		}')
		stats=$(vm_stat) || stats=''
		printf '%s\n' "$stats" | gate_awk -v pressure="$pressure" -v estimate="$available" '
			NR == 1 {for (i=1; i<=NF; i++) if ($i == "size") page=$(i+2)}
			/^Pages (free|inactive|speculative):/ {
				n=$NF; sub(/[.]$/,"",n); if (n !~ /^[0-9]+$/) badAvailable=1
				available+=n; seen[$2]++; count++
			}
			/^Swapouts:/ {swap=$NF; sub(/[.]$/,"",swap); if (swap !~ /^[0-9]+$/) badSwap=1; found++}
			END {
				memory=(estimate == "" ? "unknown" : estimate); swapped="unknown"
				if (page ~ /^[0-9]+$/ && page > 0) {
					if (memory == "unknown" && !badAvailable && count == 3 && seen["free:"] == 1 && seen["inactive:"] == 1 && seen["speculative:"] == 1)
						memory=sprintf("%.0f", available*page/1024)
					if (!badSwap && found == 1) swapped=sprintf("%.0f", swap*page/1024)
				}
				if (pressure == "unknown" && memory == "unknown" && swapped == "unknown") exit 1
				printf "%s %s %s\n", pressure, memory, swapped
			}'
		;;
	Linux)
		available=$(gate_awk '/^MemAvailable:/ {if (NF == 3 && $2 ~ /^[0-9]+$/ && $3 == "kB") {print $2; found++}}
			END {if (found != 1) exit 1}' /proc/meminfo) || return 1
		status=0
		dir=$(resource_probe_cgroup_dir) || status=$?
		case "$status" in
		0) resource_probe_cgroup_memory "$dir" "$available"; return $? ;;
		2) ;; # Without cgroup v2, retain the host metrics.
		*) return 1 ;;
		esac
		page=$(getconf PAGESIZE) || return 1
		case "$page" in '' | *[!0-9]* | 0) return 1 ;; esac
		gate_awk -v page="$page" '
			/^MemAvailable:/ {if ($2 !~ /^[0-9]+$/) exit 1; available=$2; seen=1}
			/^pswpout / {if (NF != 2 || $2 !~ /^[0-9]+$/) exit 1; swap=$2; found=1}
			END {if (!seen || !found) exit 1; printf "normal %.0f %.0f\n", available, swap*page/1024}' /proc/meminfo /proc/vmstat
		;;
	*) return 1 ;;
	esac
}

resource_probe_disk() {
	local stats
	# POSIX -P keeps the available KiB in column four, even for long device names.
	stats=$(df -Pk "${BASIC_ROOT:-.}") || return 1
	printf '%s\n' "$stats" | gate_awk 'NR == 2 {print $4; found=1} END {if (!found) exit 1}'
}

resource_probe_codex() {
	local processes
	# Match the native executable and its first argument, not a prompt mentioning `codex exec` or a node shim.
	processes=$(ps -axo comm=,args=) || return 1
	printf '%s\n' "$processes" | gate_awk '$1 ~ /(^|\/)codex$/ && $3 == "exec" {n++} END {print n+0}'
}

resource_probe_worktrees() {
	local trees
	trees=$(git -C "$1" worktree list --porcelain) || return 1
	printf '%s\n' "$trees" | gate_awk '/^worktree / {n++} END {print n+0}'
}

# Validate one complete record and normalize whitespace before shell field extraction.
resource_gate_metrics() {
	local kind=$1 metrics
	shift
	metrics=$("resource_probe_$kind" "$@" 2>/dev/null) || return 1
	printf '%s\n' "$metrics" | gate_awk -v kind="$kind" '
		NR == 1 {
			if (kind == "cpu") ok=(NF == 2 && $1 ~ /^[0-9]+([.][0-9]+)?$/ && $2 ~ /^[0-9]+$/ && $2 > 0)
			else if (kind == "memory") ok=(NF == 3 && $1 ~ /^(normal|warn|critical|unknown)$/ && $2 ~ /^(unknown|[0-9]+)$/ && $3 ~ /^(unknown|[0-9]+)$/ && ($1 != "unknown" || $2 != "unknown" || $3 != "unknown"))
			else ok=(NF == 1 && $1 ~ /^[0-9]+$/)
			$1=$1; record=$0
		}
		END {if (NR != 1 || !ok) exit 1; print record}'
}

resource_gate_warning() {
	printf 'WARNING: resource gate %s probe unavailable or invalid (%s); enforcing available metrics\n' "$2" "$1" >&2
}

resource_warn_worktrees() {
	resource_gate_disabled && return 0
	resource_gate_config || return 1
	local count
	count=$(resource_gate_metrics worktrees "$1") || { resource_gate_warning worktrees worktrees; return 0; }
	if [ "$RESOURCE_GATE_WORKTREES_WARN" -gt 0 ] && gate_awk -v count="$count" -v max="$RESOURCE_GATE_WORKTREES_WARN" 'BEGIN {exit !(count >= max)}'; then
		printf 'WARNING: %s worktrees (emergency warning threshold %s); run make tidy ARGS="--dry-run" to review merged worktrees, then make tidy\n' \
			"$count" "$RESOURCE_GATE_WORKTREES_WARN" >&2
	fi
}

# resource_gate_shortage <command>: for a person who starts something long by hand (#1997). Too little free memory or disk space does not
# pass by waiting, so it is said at once, with the way on, and the function returns 1. Load is left to resource_gate.
resource_gate_shortage() {
	resource_gate_disabled && return 0
	resource_gate_config || return 1
	local memory disk short=''
	memory=$(resource_gate_metrics memory) || memory='unknown unknown unknown'
	disk=$(resource_gate_metrics disk) || disk=''
	memory=${memory#* }
	short=$(gate_awk -v memory="${memory% *}" -v disk="$disk" -v floor="$RESOURCE_GATE_MIN_MEMORY_GB" -v space="$RESOURCE_GATE_MIN_DISK_GB" 'BEGIN {
		if (memory != "unknown" && memory < floor*1048576) printf "  %.1f GB of memory are free, %s GB are expected. Closing other programs helps.\n", memory/1048576, floor
		if (disk != "" && disk < space*1048576) printf "  %.1f GB of disk space are free, %s GB are expected.\n", disk/1048576, space
	}')
	[ -n "$short" ] || return 0
	printf 'Not started, because this computer is short of resources:\n%s\nRun the command again when there is more, or start anyway:\n  RESOURCE_GATE_DISABLED=1 %s\n' "$short" "$1" >&2
	return 1
}

# With RESOURCE_GATE_HINT=1 (commands a person starts by hand) the first line about waiting is followed by the way on, once.
# resource_gate <step> [codex-development]: unavailable probes warn; every observed overload waits.
# Sampling and polling use the same deadline. No files or locks are written by the gate.
resource_gate() {
	resource_gate_disabled && return 0
	resource_gate_config || return 1
	local step=${1:-heavy command} mode=${2:-} started elapsed previous memory cpu disk count reason delay kind metrics warned=''
	started=$(resource_gate_now)
	memory=$(resource_gate_metrics memory) || { resource_gate_warning "$step" memory; warned=' memory'; memory=''; }
	previous=${memory##* }
	# Give swap counters a real observation window before admitting work.
	delay=$RESOURCE_GATE_SWAP_SAMPLE
	[ "$delay" -le "$RESOURCE_GATE_MAX_WAIT" ] || delay=$RESOURCE_GATE_MAX_WAIT
	[ "$delay" -eq 0 ] || resource_gate_sleep "$delay"
	while :; do
		reason=''
		for kind in cpu memory disk; do
			metrics=$(resource_gate_metrics "$kind") || {
				case " $warned " in *" $kind "*) ;; *) resource_gate_warning "$step" "$kind"; warned="$warned $kind" ;; esac
				metrics=''
			}
			case "$kind" in cpu) cpu=$metrics ;; memory) memory=$metrics ;; disk) disk=$metrics ;; esac
		done
		if [ -n "$memory" ]; then
			for kind in pressure available-memory swap; do
				case "$kind" in pressure) metrics=${memory%% *} ;; available-memory) metrics=${memory#* }; metrics=${metrics% *} ;; swap) metrics=${memory##* } ;; esac
				if [ "$metrics" = unknown ]; then
					case " $warned " in *" $kind "*) ;; *) resource_gate_warning "$step" "$kind"; warned="$warned $kind" ;; esac
				fi
			done
		fi
		if [ -n "$cpu" ] && gate_awk -v cpu="$cpu" -v ratio="$RESOURCE_GATE_LOAD_PER_CORE" 'BEGIN {split(cpu,c); exit !(c[1] >= c[2]*ratio)}'; then
			reason="load ${cpu% *}/${cpu#* }"
		fi
		if [ -n "$memory" ]; then
			metrics=$(gate_awk -v memory="$memory" -v gb="$RESOURCE_GATE_MIN_MEMORY_GB" 'BEGIN {
				split(memory,m); available=(m[2] == "unknown" ? "unknown" : sprintf("%.2f GB", m[2]/1048576))
				if (m[1] == "critical" || (m[1] == "warn" && m[2] != "unknown" && m[2] < 2*gb*1048576)) {
					printf "memory pressure %s (available memory %s)", m[1], available; separator=", "
				}
				if (m[2] != "unknown" && m[2] < gb*1048576)
					printf "%savailable memory below %s GB (available memory %s)", separator, gb, available
			}')
			[ -z "$metrics" ] || reason="${reason:+$reason, }$metrics"
		fi
		if [ -n "$memory" ] && [ -n "$previous" ] && gate_awk -v swap="${memory##* }" -v previous="$previous" 'BEGIN {exit !(swap != "unknown" && previous != "unknown" && swap > previous)}'; then reason="${reason:+$reason, }swap growing"; fi
		previous=${memory##* }
		if [ -n "$disk" ] && gate_awk -v disk="$disk" -v gb="$RESOURCE_GATE_MIN_DISK_GB" 'BEGIN {exit !(disk < gb*1048576)}'; then
			reason="${reason:+$reason, }free disk below ${RESOURCE_GATE_MIN_DISK_GB} GB"
		fi
		if [ "$mode" = codex-development ] && [ "$RESOURCE_GATE_CODEX_MAX" -gt 0 ]; then
			count=$(resource_gate_metrics codex) || {
				case " $warned " in *' codex '*) ;; *) resource_gate_warning "$step" codex; warned="$warned codex" ;; esac
				count=''
			}
			if [ -n "$count" ] && gate_awk -v count="$count" -v max="$RESOURCE_GATE_CODEX_MAX" 'BEGIN {exit !(count >= max)}'; then
				reason="${reason:+$reason, }codex exec processes $count/$RESOURCE_GATE_CODEX_MAX (machine-wide emergency ceiling)"
			fi
		fi
		[ -n "$reason" ] || return 0
		elapsed=$(resource_gate_now)
		elapsed=$((elapsed - started))
		if [ "$elapsed" -ge "$RESOURCE_GATE_MAX_WAIT" ]; then
			printf 'ERROR: resource gate timed out after %s s (%s): %s; command not started\n' "$RESOURCE_GATE_MAX_WAIT" "$step" "$reason" >&2
			return 1
		fi
		printf 'waiting for resources: %s (%s)\n' "$reason" "$step" >&2
		[ "${RESOURCE_GATE_HINT:-0}" != 1 ] || printf 'It waits up to %s minutes. To go on at once, stop it with Ctrl+C and put RESOURCE_GATE_DISABLED=1 in front of the command.\n' "$(((RESOURCE_GATE_MAX_WAIT + 59) / 60))" >&2
		RESOURCE_GATE_HINT=0
		delay=$RESOURCE_GATE_POLL
		[ "$delay" -le "$((RESOURCE_GATE_MAX_WAIT - elapsed))" ] || delay=$((RESOURCE_GATE_MAX_WAIT - elapsed))
		resource_gate_sleep "$delay"
	done
}
