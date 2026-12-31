#!/bin/bash
# BASH_ENV for wrapper tests: real gate logic, deterministic healthy probes, no host resource dependency.
. "$T_ROOT/bin/lib/resource-gate.sh"
resource_probe_cpu() { printf '%s\n' "${TEST_RESOURCE_CPU:-0 16}"; }
resource_probe_memory() { printf '%s\n' "${TEST_RESOURCE_MEMORY:-normal 33554432 0}"; }
resource_probe_disk() { printf '%s\n' "${TEST_RESOURCE_DISK:-104857600}"; }
resource_probe_codex() { printf '%s\n' "${TEST_RESOURCE_CODEX:-0}"; }
RESOURCE_TEST_CLOCK=${RESOURCE_TEST_CLOCK:-0}
resource_gate_sleep() { RESOURCE_TEST_CLOCK=$((RESOURCE_TEST_CLOCK + $1)); }
resource_gate_now() { printf '%s\n' "$RESOURCE_TEST_CLOCK"; }
