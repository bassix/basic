#!/bin/bash
# Installation can consume admission resources; bringing the stopped service back must still be attempted.
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
resource_probe_memory() {
	if [ -f "$FAKE_STOPPED.pressure" ]; then
		printf 'normal 1 0\n'
	else
		printf '%s\n' "$TEST_RESOURCE_MEMORY"
	fi
}
