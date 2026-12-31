#!/bin/bash
# The prebuilt CI job image (#1067/#1994, docs/ci.md "Job image"): content-hash tag, registry push and local build fallback.
# Usage: bin/ci-image.sh <command>
#   hash      content hash of the inputs (docker/ci/Dockerfile and the .gitea/scripts/setup-*.sh it runs), 12 hex characters
#   ref       registry reference with that tag, the one ci.yml pins
#   build     build the image locally (CI_IMAGE_PLATFORM, default linux/amd64, the runner architecture; CI_IMAGE_LOCAL=1 builds natively)
#   push      push the current ref and verify anonymous manifest access (Product Owner session or human only)
#   verify    run the smoke test in the built image
#   pin       write the current `ref` into every job image reference of .gitea/workflows/ci.yml
#   build-hosts  build natively and verify the image on every runner host over ssh (CI_IMAGE_HOSTS, see below; never run by CI)
#   gate-hash|gate-ref|gate-build|gate-verify|gate-build-hosts  isolated Chromium image; never pins ordinary jobs
# Environment: CI_IMAGE_HOSTS (space-separated user@host[:port] of the runner hosts, docker daemon reached as DOCKER_HOST=ssh://...),
#   CI_IMAGE_REGISTRY (host name of the registry, no default; hash and pin work without it), CI_IMAGE_NAME (default bassix/basic-ci), CI_IMAGE_ROOT (repository root).
#   GITEA_PACKAGE_USER and GITEA_PACKAGE_TOKEN (write:package only); push reads exported variables, never .env.
set -eu -o pipefail
ROOT=${CI_IMAGE_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}
REGISTRY=${CI_IMAGE_REGISTRY:-}
NAME=${CI_IMAGE_NAME:-bassix/basic-ci}
# The scripts the Dockerfile COPYs and runs; a change to any of them changes the tag.
INPUTS="docker/ci/Dockerfile .gitea/scripts/setup-composer.sh .gitea/scripts/setup-docs.sh .gitea/scripts/setup-gitleaks.sh .gitea/scripts/setup-jq.sh .gitea/scripts/setup-node.sh .gitea/scripts/setup-php.sh"

die() { echo "ci-image: $*" >&2; exit 1; }
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -d' ' -f1; }

hash() {
	local f
	for f in $INPUTS; do
		[ -f "$ROOT/$f" ] || die "input missing: $f"
		printf '%s %s\n' "$f" "$(sha256 <"$ROOT/$f")"
	done | sha256 | cut -c1-12
}

need_registry() { [ -n "$REGISTRY" ] || die 'CI_IMAGE_REGISTRY is empty: export the host name of the registry that holds the job image (docs/ci.md, Job image)'; }
ref() {
	local tag
	need_registry
	tag=$(hash) || return
	printf '%s/%s:%s\n' "$REGISTRY" "$NAME" "$tag"
}

gate_version() {
	local lock="$ROOT/frontend/yarn.lock" version package
	[ -f "$lock" ] || die 'input missing: frontend/yarn.lock'
	version=$(sed -n 's/^ARG PLAYWRIGHT_VERSION=//p' "$ROOT/docker/ci/Dockerfile")
	[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'invalid pinned Playwright version'
	for package in '@playwright/test' playwright playwright-core; do
		[ "$(sed -n "/^\"${package//\//\\/}@/,/^$/s/^  version: //p" "$lock")" = "$version" ] || die "Playwright lockfile mismatch: $package"
	done
	printf '%s\n' "$version"
}

gate_hash() {
	local recipe="$ROOT/docker/ci/gate/Dockerfile" base version
	[ -f "$recipe" ] || die 'input missing: docker/ci/gate/Dockerfile'
	base=$(ref) || return
	version=$(gate_version) || return
	printf '%s\n' "recipe $(sha256 <"$recipe")" "base $base" "playwright $version" | sha256 | cut -c1-12
}

gate_ref() {
	local tag
	need_registry
	tag=$(gate_hash) || return
	printf '%s/%s-gate:%s\n' "$REGISTRY" "$NAME" "$tag"
}

gate_build() {
	command -v docker >/dev/null 2>&1 || die 'docker is required'
	local dir tag base version platform=()
	tag=$(gate_hash)
	base=$(ref)
	version=$(gate_version)
	[ "${CI_IMAGE_LOCAL:-0}" = 1 ] || platform=(--platform "${CI_IMAGE_PLATFORM:-linux/amd64}")
	dir=$(mktemp -d "${TMPDIR:-/tmp}/basic-gate-image.XXXXXX")
	trap 'rm -rf "$dir"' RETURN
	# Only the recipe is staged. Version and content-addressed base travel as bounded build arguments.
	cp "$ROOT/docker/ci/gate/Dockerfile" "$dir/Dockerfile"
	docker build ${platform[@]+"${platform[@]}"} --build-arg "BASE_IMAGE=$base" \
		--build-arg "PLAYWRIGHT_VERSION=$version" --build-arg "INPUTS_HASH=$tag" \
		-t "$(gate_ref)" -f "$dir/Dockerfile" "$dir"
}

gate_verify() {
	command -v docker >/dev/null 2>&1 || die 'docker is required'
	local version image
	version=$(gate_version) || return
	image=$(gate_ref) || return
	docker run --rm -e "EXPECTED_PLAYWRIGHT=$version" "$image" node -e '
		const assert = require("node:assert/strict");
		assert.equal(require("/opt/basic-gate/node_modules/playwright/package.json").version, process.env.EXPECTED_PLAYWRIGHT);
		const { chromium } = require("/opt/basic-gate/node_modules/playwright");
		assert.ok(chromium.executablePath().startsWith("/opt/basic-gate/browsers/"));
		(async () => { const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
			console.log(await browser.version()); await browser.close(); })().catch(() => process.exit(1));'
}

# stage <dir>: the build context holds the Dockerfile and the scripts only, so nothing else can leak into the image
stage() {
	local f
	for f in $INPUTS; do cp "$ROOT/$f" "$1/"; done
}

build() {
	command -v docker >/dev/null 2>&1 || die 'docker is required'
	local dir platform=()
	[ "${CI_IMAGE_LOCAL:-0}" = 1 ] || platform=(--platform "${CI_IMAGE_PLATFORM:-linux/amd64}")
	dir=$(mktemp -d "${TMPDIR:-/tmp}/basic-ci-image.XXXXXX")
	trap 'rm -rf "$dir"' RETURN
	stage "$dir"
	docker build ${platform[@]+"${platform[@]}"} --build-arg "INPUTS_HASH=$(hash)" -t "$(ref)" -f "$dir/Dockerfile" "$dir"
	echo "built $(ref)"
}

# One main-process cleanup owns both configs and the currently running Docker child.
cleanup() {
	local status=${1:-$?}
	trap - EXIT
	# A second interrupt must not stop child reaping, logout or credential removal.
	trap '' HUP INT TERM
	if [ -n "$push_child" ]; then
		kill -TERM "$push_child" 2>/dev/null || true
		wait "$push_child" 2>/dev/null || true
		push_child=''
	fi
	if [ "$push_login" = 1 ]; then
		DOCKER_CONFIG="$push_auth" docker logout "$REGISTRY" >/dev/null 2>&1 &
		push_child=$!
		wait "$push_child" || { [ "$status" -ne 0 ] || status=1; }
	fi
	[ -z "$push_auth" ] || rm -rf "$push_auth"
	[ -z "$push_anonymous" ] || rm -rf "$push_anonymous"
	exit "$status"
}

# Background + wait lets Bash handle a signal immediately, even when Docker is blocked.
push_docker() {
	local config=$1 status=0
	shift
	DOCKER_CONFIG="$config" docker "$@" <&0 &
	push_child=$!
	wait "$push_child" || status=$?
	push_child=''
	return "$status"
}

push() {
	set +x
	[ -n "${GITEA_PACKAGE_USER:-}" ] || die 'GITEA_PACKAGE_USER is required for push; build-hosts remains available'
	[ -n "${GITEA_PACKAGE_TOKEN:-}" ] || die 'GITEA_PACKAGE_TOKEN (write:package for bassix) is required for push; request it from DevOps, or use build-hosts'
	command -v docker >/dev/null 2>&1 || die 'docker is required'
	local image config
	image=$(ref)
	push_auth='' push_anonymous='' push_child='' push_login=0
	# Install cleanup before creating either directory; explicit statuses also cover signals outside wait.
	trap cleanup EXIT
	trap 'cleanup 129' HUP
	trap 'cleanup 130' INT
	trap 'cleanup 143' TERM
	umask 077
	push_auth=$(mktemp -d "${TMPDIR:-/tmp}/basic-ci-push-auth.XXXXXX")
	push_anonymous=$(mktemp -d "${TMPDIR:-/tmp}/basic-ci-push-anonymous.XXXXXX")
	chmod 700 "$push_auth" "$push_anonymous"
	# A nonempty auth map with no credentials prevents Docker from auto-detecting the host's default credential store.
	for config in "$push_auth" "$push_anonymous"; do
		printf '%s\n' '{"auths":{"ci-image-anonymous.invalid":{}}}' >"$config/config.json"
	done
	# Login can persist credentials before returning, so cleanup must log out even after a partial/failed login.
	push_login=1
	# Keep the token out of arguments, diagnostics and tracing; here-string supplies only the child's stdin.
	push_docker "$push_auth" login "$REGISTRY" -u "$GITEA_PACKAGE_USER" --password-stdin \
		<<<"$GITEA_PACKAGE_TOKEN" >/dev/null 2>&1 \
		|| die 'registry login failed; check the package user and write:package token with DevOps'
	push_docker "$push_auth" push "$image" || die 'registry push failed; build-hosts remains available'
	# This fresh config has no credentials or credential helpers: runners must be able to pull without the push token.
	push_docker "$push_anonymous" manifest inspect "$image" >/dev/null 2>&1 \
		|| die 'anonymous manifest verification failed; runners need public package access, or use build-hosts'
	echo "pushed $image; anonymous manifest verified"
}

verify() {
	command -v docker >/dev/null 2>&1 || die 'docker is required'
	docker run --rm "$(ref)" bash -ec '
		php -m | grep -qx imap && php -m | grep -qx gd && php -m | grep -qx pdo_sqlite
		test "$(node --version)" = v24.22.2
		composer --version | grep -q "2.10.3 "
		corepack yarn --version | grep -qx 4.18.0
		for t in git jq gitleaks lychee markdownlint-cli2 make python3 openssl; do command -v "$t" >/dev/null; done
		/opt/basic-ci/setup-php.sh | grep -q "no setup"
		/opt/basic-ci/setup-node.sh | grep -q "no download"
		/opt/basic-ci/setup-docs.sh | grep -q "no download"
		echo "smoke test ok"'
}

build_hosts() {
	local prefix=${1:-} h ref_command
	ref_command="${prefix//-/_}ref"
	[ -n "${CI_IMAGE_HOSTS:-}" ] || die "usage: CI_IMAGE_HOSTS='user@host[:port] ...' bin/ci-image.sh ${prefix}build-hosts"
	for h in $CI_IMAGE_HOSTS; do
		DOCKER_HOST="ssh://$h" CI_IMAGE_LOCAL=1 "$0" "${prefix}build" || die "build failed on $h"
		DOCKER_HOST="ssh://$h" CI_IMAGE_LOCAL=1 "$0" "${prefix}verify" || die "verify failed on $h"
		echo "OK $h $("$ref_command")"
	done
}

pin() {
	local yml="$ROOT/.gitea/workflows/ci.yml" tmp
	tmp=$(mktemp "${TMPDIR:-/tmp}/basic-ci-yml.XXXXXX")
	sed -E "s#basic-ci:[0-9a-f]{12}#basic-ci:$(hash)#g" "$yml" >"$tmp" && cat "$tmp" >"$yml"
	rm -f "$tmp"
	echo "ci.yml pins $NAME:$(hash)"
}

case "${1:-}" in
hash) hash ;;
ref) ref ;;
build) build ;;
push) push ;;
verify) verify ;;
pin) pin ;;
build-hosts) build_hosts ;;
gate-hash) gate_hash ;;
gate-ref) gate_ref ;;
gate-build) gate_build ;;
gate-verify) gate_verify ;;
gate-build-hosts) build_hosts gate- ;;
*) die 'usage: bin/ci-image.sh hash|ref|build|push|verify|pin|build-hosts|gate-hash|gate-ref|gate-build|gate-verify|gate-build-hosts' ;;
esac
