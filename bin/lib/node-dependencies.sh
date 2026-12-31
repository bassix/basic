#!/bin/bash
# Runs in the development image at /app. Record only a successful install and token build.
# Yarn's node-modules state binds the record to the mounted installation, not merely to the source checkout.
set -eu
record=node_modules/.basic-dependencies.sha256
dependency_inputs=(package.json yarn.lock .yarnrc.yml)

case "${1:-}" in
probe)
	if ! temporary_probe=$(mktemp "${TMPDIR:-/tmp}/basic-installer-temp.XXXXXX"); then
		printf 'Installer temporary directory is not writable: %s\n' "${TMPDIR:-/tmp}" >&2
		exit 1
	fi
	trap 'rm -f "$temporary_probe" "${modules_probe:-}"' EXIT
	if ! modules_probe=$(mktemp node_modules/.basic-installer-modules.XXXXXX); then
		printf 'Installer node_modules is not writable\n' >&2
		exit 1
	fi
	yarn --version || {
		rc=$?
		printf 'Installer yarn --version failed\n' >&2
		exit "$rc"
	}
	;;
check)
	if [ -f "$record" ] && sha256sum -c "$record" >/dev/null 2>&1; then
		printf 'current\n'
	else
		printf 'stale\n'
	fi
	;;
install)
	# A failed or interrupted repair must never leave the old success record valid.
	rm -f "$record"
	sources=$(sha256sum "${dependency_inputs[@]}")
	printf 'Installing dependencies (yarn install --immutable)\n'
	yarn install --immutable
	printf 'Building tokens (yarn tokens:build)\n'
	yarn tokens:build
	if [ "$sources" != "$(sha256sum "${dependency_inputs[@]}")" ]; then
		printf 'Dependency inputs changed during install; repeat the refresh\n' >&2
		exit 1
	fi
	trap 'rm -f "$record.tmp"' EXIT
	printf '%s\n' "$sources" >"$record.tmp"
	sha256sum node_modules/.yarn-state.yml >>"$record.tmp"
	mv "$record.tmp" "$record"
	;;
*)
	printf 'Usage: node-dependencies.sh probe|check|install\n' >&2
	exit 2
	;;
esac
