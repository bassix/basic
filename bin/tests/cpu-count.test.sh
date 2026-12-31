#!/bin/bash
# Quota detection and worker ceilings without a container or host-dependent CPU counts.
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/cpu-count.sh"
export CPU_CGROUP_ROOT="$T_DIR/cgroup" CPU_PROC_CGROUP="$T_DIR/proc-cgroup"
mkdir -p "$CPU_CGROUP_ROOT" "$T_DIR/stubs"
: >"$CPU_PROC_CGROUP"
printf '#!/bin/bash\necho 12\n' >"$T_DIR/stubs/getconf"
chmod +x "$T_DIR/stubs/getconf"
export PATH="$T_DIR/stubs:$PATH"

assert_eq 12 "$(cpu_count)" 'no cgroup files uses the host count'
assert_eq '' "$(cpu_quota_count)" 'no quota leaves tool defaults alone'
printf '#!/bin/bash\necho 0\n' >"$T_DIR/stubs/getconf"
assert_eq 1 "$(cpu_count)" 'an invalid host count never produces zero workers'
printf '#!/bin/bash\necho 12\n' >"$T_DIR/stubs/getconf"
run env -u NG_BUILD_MAX_WORKERS -u BIOME_THREADS bash "$T_ROOT/bin/lib/cpu-count.sh" --run bash -c \
	'printf "%s %s\n" "${NG_BUILD_MAX_WORKERS-unset}" "${BIOME_THREADS-unset}"'
assert_eq 'unset unset' "$(cat "$T_OUT")" 'unlimited wrappers leave native defaults unset'
printf 'max 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
assert_eq 12 "$(cpu_count)" 'v2 max uses the host count'
printf '200000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
assert_eq 2 "$(cpu_count)" 'v2 quota hides the twelve-thread host'
assert_eq 1 "$(cpu_cap_workers 1)" 'a smaller explicit worker count stays smaller'
assert_eq 2 "$(cpu_cap_workers 8)" 'an explicit worker count is capped'
printf '150000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
assert_eq 1 "$(cpu_count)" 'fractional quotas round down'
printf '50000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
assert_eq 1 "$(cpu_count)" 'a sub-core quota still permits one worker'
printf '2000000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
assert_eq 12 "$(cpu_count)" 'a quota cannot exceed available host CPUs'
printf '200000 0\n' >"$CPU_CGROUP_ROOT/cpu.max"
assert_eq 12 "$(cpu_count)" 'an invalid period is ignored'
printf 'max 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
mkdir -p "$CPU_CGROUP_ROOT/cpu"
printf '300000\n' >"$CPU_CGROUP_ROOT/cpu/cpu.cfs_quota_us"
printf '100000\n' >"$CPU_CGROUP_ROOT/cpu/cpu.cfs_period_us"
assert_eq 3 "$(cpu_count)" 'v1 quota is the fallback'
printf -- '-1\n' >"$CPU_CGROUP_ROOT/cpu/cpu.cfs_quota_us"
assert_eq 12 "$(cpu_count)" 'v1 negative quota is unlimited'
assert_eq 8 "$(cpu_cap_workers 8)" 'unlimited containers preserve the existing cap'

mkdir -p "$CPU_CGROUP_ROOT/jobs/task"
printf '0::/jobs/task\n' >"$CPU_PROC_CGROUP"
printf '200000 100000\n' >"$CPU_CGROUP_ROOT/jobs/cpu.max"
printf '400000 100000\n' >"$CPU_CGROUP_ROOT/jobs/task/cpu.max"
assert_eq 2 "$(cpu_count)" 'nested cgroups inherit the tighter ancestor quota'
printf 'max 100000\n' >"$CPU_CGROUP_ROOT/jobs/cpu.max"
printf 'max 100000\n' >"$CPU_CGROUP_ROOT/jobs/task/cpu.max"
mkdir -p "$CPU_CGROUP_ROOT/cpu,cpuacct/jobs/task"
printf '2:cpuacct,cpu:/jobs/task\n' >"$CPU_PROC_CGROUP"
printf '200000\n' >"$CPU_CGROUP_ROOT/cpu,cpuacct/jobs/cpu.cfs_quota_us"
printf '100000\n' >"$CPU_CGROUP_ROOT/cpu,cpuacct/jobs/cpu.cfs_period_us"
assert_eq 2 "$(cpu_count)" 'v1 combined controllers resolve nested groups'

run env NG_BUILD_MAX_WORKERS=10 BIOME_THREADS=1 KUBERNETES_CPU_LIMIT=12 \
	bash "$T_ROOT/bin/lib/cpu-count.sh" --run bash -c \
	'printf "%s %s %s %s\n" "$NG_BUILD_MAX_WORKERS" "$BIOME_THREADS" "$KUBERNETES_CPU_LIMIT" "$GOMAXPROCS"; exit 7'
assert_rc 7 'the wrapped tool retains its failure status'
assert_eq '2 1 2 2' "$(cat "$T_OUT")" 'build, lint and PHP pools get quota ceilings'
run env PHP_CLI_SERVER_WORKERS=4 bash "$T_ROOT/bin/lib/cpu-count.sh" --run bash -c 'echo "$PHP_CLI_SERVER_WORKERS"'
assert_eq 2 "$(cat "$T_OUT")" 'PHP server workers are capped at two cores'
run env -u PHP_CLI_SERVER_WORKERS bash "$T_ROOT/bin/lib/cpu-count.sh" --run bash -c 'echo "${PHP_CLI_SERVER_WORKERS-unset}"'
assert_eq unset "$(cat "$T_OUT")" 'a quota does not enable a PHP pool by default'
printf '100000\n' >"$CPU_CGROUP_ROOT/cpu,cpuacct/jobs/cpu.cfs_quota_us"
run env PHP_CLI_SERVER_WORKERS=4 bash "$T_ROOT/bin/lib/cpu-count.sh" --run bash -c 'echo "${PHP_CLI_SERVER_WORKERS-unset}"'
assert_eq unset "$(cat "$T_OUT")" 'one core selects PHP single-process mode without a warning'
printf '200000\n' >"$CPU_CGROUP_ROOT/cpu,cpuacct/jobs/cpu.cfs_quota_us"
printf '#!/bin/bash\nprintf "%%s\\n" "$@"\n' >"$T_DIR/stubs/node"
chmod +x "$T_DIR/stubs/node"
run bash "$T_ROOT/bin/lib/cpu-count.sh" --run node --test 'a file.test.mjs'
assert_eq "$(printf '%s\n' --test --test-concurrency=2 'a file.test.mjs')" "$(cat "$T_OUT")" \
	'Node test files use the quota and retain argument boundaries'
finish
