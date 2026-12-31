#!/bin/bash
# Test of the prebuilt CI job image (#1067, docs/ci.md "Job image"): the versions in docker/ci/Dockerfile and the setup scripts
# agree with docs/versions.md and the lockfiles, ci.yml pins exactly the tag `bin/ci-image.sh ref` computes (a changed input
# without a new tag fails here), the tag follows the inputs, and the setup scripts skip all work when the tools are there.
# Coverage exception (#1997): no reusable offline Actions expression evaluator exists in the repository.
# Image selection assertions check source only; evaluated selection with configured or unset variables is not covered.
. "$(dirname "$0")/lib.sh"
DOCKERFILE="$T_ROOT/docker/ci/Dockerfile"
CI_YML="$T_ROOT/.gitea/workflows/ci.yml"
VERSIONS="$T_ROOT/docs/versions.md"
SCRIPTS="$T_ROOT/.gitea/scripts"

arg() { sed -n "s/^ARG $1=//p" "$DOCKERFILE"; }
has_row() { grep -qF -- "$1" "$VERSIONS"; }

# --- versions: Dockerfile, scripts, lockfiles and docs/versions.md say the same
php_digest=$(sed -n 's/^FROM php:8.5-cli@\(sha256:[0-9a-f]\{64\}\).*/\1/p' "$DOCKERFILE")
has_row "| \`php:8.5-cli\` | \`$php_digest\` |" && pass 'base image digest is the php:8.5-cli row of docs/versions.md' || fail 'base image digest is the php:8.5-cli row of docs/versions.md' "'$php_digest'"
grep -qF "php:8.5-cli@$php_digest" "$CI_YML" && pass 'ci.yml falls back to the same php:8.5-cli digest' || fail 'ci.yml falls back to the same php:8.5-cli digest'

yarn=$(arg YARN_VERSION)
assert_eq "yarn@$yarn" "$(sed -n 's/.*"packageManager": "\(yarn@[0-9.]*\).*/\1/p' "$T_ROOT/frontend/package.json")" 'Yarn in the Dockerfile is the packageManager of frontend/package.json'
has_row "| Yarn (Corepack) | $yarn |" && pass 'Yarn is in docs/versions.md' || fail 'Yarn is in docs/versions.md' "$yarn"

pw=$(arg PLAYWRIGHT_VERSION)
lock_pw=$(sed -n '/^"@playwright\/test@/,/^$/s/^  version: //p' "$T_ROOT/frontend/yarn.lock" | head -n 1)
assert_eq "$lock_pw" "$pw" 'Playwright in the Dockerfile is the version of frontend/yarn.lock'

mdl=$(arg MARKDOWNLINT_CLI2_VERSION)
grep -qF "markdownlint-cli2@$mdl " "$SCRIPTS/setup-docs.sh" && pass 'markdownlint-cli2 in the Dockerfile is the one of setup-docs.sh' || fail 'markdownlint-cli2 in the Dockerfile is the one of setup-docs.sh' "$mdl"
has_row "| markdownlint-cli2 (global npm package in the CI job image) | $mdl |" && pass 'markdownlint-cli2 is in docs/versions.md' || fail 'markdownlint-cli2 is in docs/versions.md' "$mdl"

node=$(sed -n 's/.*node-v\([0-9.]*\)-linux.*/\1/p' "$SCRIPTS/setup-node.sh" | head -n 1)
grep -qF "Node $node tarballs" "$VERSIONS" && pass "Node $node of setup-node.sh is in docs/versions.md" || fail "Node $node of setup-node.sh is in docs/versions.md"
grep -qF "v$node" "$SCRIPTS/setup-node.sh" && [ "$(grep -c "= v$node" "$SCRIPTS/setup-node.sh")" -ge 1 ] && pass 'setup-node.sh skip check names the same Node' || fail 'setup-node.sh skip check names the same Node'

composer=$(sed -n 's#.*/download/\([0-9.]*\)/composer.phar.*#\1#p' "$SCRIPTS/setup-composer.sh")
has_row "| Composer | $composer |" && pass "Composer $composer of setup-composer.sh is in docs/versions.md" || fail "Composer $composer of setup-composer.sh is in docs/versions.md"
grep -qF "Composer version $composer " "$SCRIPTS/setup-composer.sh" && pass 'setup-composer.sh skip check names the same Composer' || fail 'setup-composer.sh skip check names the same Composer'

# --- the pin in ci.yml: every job that uses the image names exactly the computed reference
unset CI_IMAGE_REGISTRY CI_IMAGE_NAME
run "$T_ROOT/bin/ci-image.sh" ref
assert_rc 1 'without a registry there is no image reference (#1997)'
assert_contains "$T_ERR" 'CI_IMAGE_REGISTRY is empty' 'the missing setting is named'
run "$T_ROOT/bin/ci-image.sh" hash
assert_rc 0 'the content hash needs no registry'
export CI_IMAGE_REGISTRY=registry.example.invalid
ref=$("$T_ROOT/bin/ci-image.sh" ref)
assert_eq "registry.example.invalid/bassix/basic-ci:$(cat "$T_OUT")" "$ref" 'the reference holds registry, name and content hash'
assert_eq 12 "$(printf '%s' "${ref##*:}" | wc -c | tr -d ' ')" 'tag is a 12-character content hash'
used=$(grep -c "vars.CI_JOB_IMAGE == 'true' &&.*&&$" "$CI_YML")
assert_eq "$(grep -c "vars.CI_JOB_IMAGE == 'true'" "$CI_YML")" "$(grep -c "vars.CI_JOB_IMAGE == 'true' && vars.CI_IMAGE_REGISTRY &&" "$CI_YML")" 'without a registry every job runs on its stock image'
pinned=$(grep -Fc "format('{0}/bassix/basic-ci:${ref##*:}', vars.CI_IMAGE_REGISTRY)" "$CI_YML")
[ "$used" -ge 1 ] && pass "ci.yml uses the job image in $used jobs" || fail 'ci.yml uses the job image in at least one job'
assert_eq "$used" "$pinned" "every job image reference in ci.yml is $ref (run bin/ci-image.sh ref after changing docker/ci or a setup script)"
other=$(grep -oE 'basic-ci:[0-9a-f]{12}' "$CI_YML" | grep -vcxF "basic-ci:${ref##*:}" || true)
assert_eq 0 "$other" 'no job pins a different job image tag'

# --- the tag follows the inputs (checked on a copy of them)
copy="$T_DIR/root"
mkdir -p "$copy/docker/ci" "$copy/.gitea/scripts"
cp "$DOCKERFILE" "$copy/docker/ci/"
cp "$SCRIPTS"/setup-*.sh "$copy/.gitea/scripts/"
base=$(CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" hash)
assert_eq "${ref##*:}" "$base" 'the tag of an identical copy of the inputs is the same'
printf '# changed\n' >>"$copy/.gitea/scripts/setup-jq.sh"
changed=$(CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" hash)
[ "$changed" != "$base" ] && pass 'a changed setup script changes the tag' || fail 'a changed setup script changes the tag'
cp "$SCRIPTS/setup-jq.sh" "$copy/.gitea/scripts/"
printf '# changed\n' >>"$copy/docker/ci/Dockerfile"
[ "$(CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" hash)" != "$base" ] && pass 'a changed Dockerfile changes the tag' || fail 'a changed Dockerfile changes the tag'
rm -f "$copy/docker/ci/Dockerfile"
run env CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" hash
assert_rc 1 'a missing input stops the hash'

# --- the build on the runner hosts: without CI_IMAGE_HOSTS it refuses; the old `publish` alias stays unsupported
run env -u CI_IMAGE_HOSTS "$T_ROOT/bin/ci-image.sh" build-hosts
assert_rc 1 'build-hosts without CI_IMAGE_HOSTS fails'
assert_contains "$T_ERR" 'CI_IMAGE_HOSTS' 'build-hosts names CI_IMAGE_HOSTS in its usage line'
run "$T_ROOT/bin/ci-image.sh" publish
assert_rc 1 'publish no longer exists'
assert_contains "$T_ERR" 'usage' 'an unknown command prints the usage line'

# --- the setup scripts do nothing when the tools are there (stubs stand in for the image; a curl or apt call fails the case)
stubs="$T_DIR/stubs"
mkdir -p "$stubs"
for tool in curl apt-get pecl docker-php-ext-install docker-php-ext-configure; do
	printf '#!/bin/sh\necho "UNEXPECTED %s $*" >&2\nexit 99\n' "$tool" >"$stubs/$tool"
done
printf '#!/bin/sh\necho v%s\n' "$node" >"$stubs/node"
printf '#!/bin/sh\necho 1\n' >"$stubs/corepack"
printf '#!/bin/sh\necho "Composer version %s 2026-01-01 00:00:00"\n' "$composer" >"$stubs/composer"
printf '#!/bin/sh\necho "git version 2"\n' >"$stubs/git"
# php: lists every module, reports the four GD formats, prints a version for -r
cat >"$stubs/php" <<'PHP'
#!/bin/sh
case "$1" in
-m) printf '%s\n' intl pdo_mysql pdo_pgsql pdo_sqlite sodium zip gd bcmath exif pcntl imap ;;
-r) exit 0 ;;
esac
PHP
chmod +x "$stubs"/*

# --- registry publication: credentials only on stdin, isolated config, anonymous manifest, logout on all exits
export STUB_PUSH_LOG="$T_DIR/push.log"
cat >"$stubs/docker" <<'DOCKER'
#!/bin/bash
set -eu
# The stub records only arguments and config paths, never the password read from stdin.
[ "$1" != build ] || exit 0
config=$DOCKER_CONFIG
printf '%s\n' "--config $config $*" >>"$STUB_PUSH_LOG"
python3 -c 'import os, stat, sys; sys.exit(stat.S_IMODE(os.stat(sys.argv[1]).st_mode) != 0o700)' "$config" || exit 90
case "$1" in
login)
	[ "$*" = "login registry.example.invalid -u bassix --password-stdin" ] || exit 91
	IFS= read -r password
	[ "$password" = "$GITEA_PACKAGE_TOKEN" ] || exit 92
	[ "$(cat "$config/config.json")" = '{"auths":{"ci-image-anonymous.invalid":{}}}' ] || exit 93
	printf '{"auths":{"registry.example.invalid":{"auth":"%s"}}}\n' "$password" >"$config/config.json"
	# Even an unexpected credential-bearing Docker login diagnostic must not escape.
	printf '%s\n' "$password" >&2
	;;
push)
	[ -f "$config/config.json" ] || exit 94
	;;
manifest)
	[ "$2" = inspect ] || exit 95
	[ "$(cat "$config/config.json")" = '{"auths":{"ci-image-anonymous.invalid":{}}}' ] || exit 96
	;;
logout)
	[ "$2" = registry.example.invalid ] || exit 97
	;;
*) exit 98 ;;
esac
if [ "${STUB_PUSH_BLOCK:-}" = "$1" ]; then
	# No sleep subprocess to orphan: this is the Docker child's PID until the parent terminates it.
	exec python3 -c '
import json, os, signal, sys
with open(os.environ["STUB_PUSH_READY"], "w") as ready:
    json.dump({"pid": os.getpid(), "parent": os.getppid()}, ready)
signal.pause()
with open(os.environ["STUB_PUSH_LOG"], "a") as log:
    log.write("UNEXPECTED resumed after signal\\n")
'
fi
[ "${STUB_PUSH_FAIL:-}" != "$1" ] || exit 42
DOCKER
chmod +x "$stubs/docker"
# An existing caller config must never provide credentials to the anonymous verification or be changed by logout.
mkdir "$T_DIR/caller-docker"
printf '{"credsStore":"must-not-be-used"}\n' >"$T_DIR/caller-docker/config.json"
cp "$T_DIR/caller-docker/config.json" "$T_DIR/caller.before"
for failure in none login push manifest logout; do
	: >"$STUB_PUSH_LOG"
	run env PATH="$stubs:$PATH" TMPDIR="$T_DIR" DOCKER_CONFIG="$T_DIR/caller-docker" STUB_PUSH_FAIL="$failure" \
		GITEA_PACKAGE_USER=bassix GITEA_PACKAGE_TOKEN=synthetic-package-canary bash -x "$T_ROOT/bin/ci-image.sh" push
	if [ "$failure" = none ]; then
		assert_rc 0 'push logs in, publishes and verifies anonymous access'
		assert_contains "$T_OUT" 'anonymous manifest verified' 'successful push reports anonymous verification'
	else
		[ "$T_RC" -ne 0 ] && pass "$failure failure is nonzero" || fail "$failure failure is nonzero"
	fi
	# Do not include even the synthetic password in an assertion diagnostic.
	if grep -qF synthetic-package-canary "$T_OUT" "$T_ERR" "$STUB_PUSH_LOG"; then
		fail "$failure: credentials escaped to output, tracing or arguments"
	else pass "$failure: no credentials in output, tracing or arguments"; fi
	assert_contains "$STUB_PUSH_LOG" 'logout registry.example.invalid' "$failure: logout attempted"
	auth=$(awk 'NR == 1 {print $2}' "$STUB_PUSH_LOG")
	[ -z "$(find "$T_DIR" -type d -name 'basic-ci-push-*' -print)" ] \
		&& pass "$failure: temporary configs removed" || fail "$failure: temporary configs remain"
	cmp -s "$T_DIR/caller.before" "$T_DIR/caller-docker/config.json" \
		&& pass "$failure: caller config unchanged" || fail "$failure: caller config changed"
	case "$failure" in
	none|logout)
		assert_contains "$STUB_PUSH_LOG" "--config $auth push $ref" 'push uses the pinned content-hash ref'
		anonymous=$(awk '$3 == "manifest" {print $2}' "$STUB_PUSH_LOG")
		[ "$auth" != "$anonymous" ] && pass 'manifest uses a separate anonymous config' || fail 'manifest reused credentials'
		assert_contains "$STUB_PUSH_LOG" "--config $anonymous manifest inspect $ref" 'manifest verifies the pinned content-hash ref'
		assert_eq 'login push manifest logout' "$(awk '{printf "%s%s", separator, $3; separator=" "}' "$STUB_PUSH_LOG")" 'registry steps run in order'
		;;
	login) assert_eq 2 "$(wc -l <"$STUB_PUSH_LOG" | tr -d ' ')" 'failed login never pushes or verifies' ;;
	push) assert_eq 3 "$(wc -l <"$STUB_PUSH_LOG" | tr -d ' ')" 'failed push never verifies' ;;
	esac
done
# Python starts the public script without Bash background jobs' inherited SIGINT-ignore disposition.
# It signals Popen.pid only after Docker has persisted config and blocked, then checks the actual side effects.
cat >"$T_DIR/interrupt.py" <<'PYTHON'
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

script, signal_name, step = sys.argv[1:]
ready = Path(os.environ["STUB_PUSH_READY"])
ready.unlink(missing_ok=True)
process = subprocess.Popen([script, "push"])
child = None
configs = set()
failed = False

def check(condition, message):
    global failed
    print(("PASS " if condition else "FAIL ") + message, flush=True)
    failed |= not condition

def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False

try:
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            state = json.loads(ready.read_text())
            child = state["pid"]
            break
        except (FileNotFoundError, json.JSONDecodeError):
            time.sleep(0.01)
    if child is None:
        raise RuntimeError("stub did not reach blocked stage")
    check(state["parent"] == process.pid, "Docker is a direct child of the public script")
    before = Path(os.environ["STUB_PUSH_LOG"]).read_text().splitlines()
    number = getattr(signal, "SIG" + signal_name)
    os.kill(process.pid, number)
    status = process.wait(timeout=3)
    after = Path(os.environ["STUB_PUSH_LOG"]).read_text().splitlines()
    configs.update(line.split()[1] for line in after if line.startswith("--config "))
    # Both dirs exist before login; include the anonymous config even before its first Docker use.
    configs.update(str(path) for path in Path(os.environ["TMPDIR"]).glob("basic-ci-push-*"))
    check(status == 128 + number, "script exits with the signal status")
    check(not alive(child), "blocked Docker child is gone")
    check(all(not Path(config).exists() for config in configs), "both temporary configs are removed")
    commands = [line.split()[2] for line in after if line.startswith("--config ")]
    expected = {"login": ["login"], "push": ["login", "push"],
                "manifest": ["login", "push", "manifest"]}[step] + ["logout"]
    check(commands == expected, "logout runs exactly once after login starts")
    check(after[len(before):] == [after[-1]] and " logout " in after[-1],
          "no push or verification occurs after the signal")
except (RuntimeError, subprocess.TimeoutExpired):
    check(False, "public script did not terminate promptly")
finally:
    if process.poll() is None:
        process.kill()
        process.wait()
    if child is not None and alive(child):
        os.kill(child, signal.SIGTERM)
    # A deliberately trap-disabled script must not leave the test's synthetic credentials behind.
    configs.update(str(path) for path in Path(os.environ["TMPDIR"]).glob("basic-ci-push-*"))
    for config in configs:
        shutil.rmtree(config, ignore_errors=True)
sys.exit(1 if failed else 0)
PYTHON
for signal in HUP INT TERM; do
	for step in login push manifest; do
		: >"$STUB_PUSH_LOG"
		run env PATH="$stubs:$PATH" TMPDIR="$T_DIR" DOCKER_CONFIG="$T_DIR/caller-docker" \
			STUB_PUSH_BLOCK="$step" STUB_PUSH_READY="$T_DIR/ready.json" \
			GITEA_PACKAGE_USER=bassix GITEA_PACKAGE_TOKEN=synthetic-package-canary \
			python3 "$T_DIR/interrupt.py" "$T_ROOT/bin/ci-image.sh" "$signal" "$step"
		assert_rc 0 "$signal to script PID during $step reaps Docker, removes configs, logs out and stops publication"
		if grep -qF synthetic-package-canary "$T_OUT" "$T_ERR" "$STUB_PUSH_LOG"; then
			fail "$signal during $step: credentials escaped to output or arguments"
		else pass "$signal during $step: no credentials in output or arguments"; fi
		cmp -s "$T_DIR/caller.before" "$T_DIR/caller-docker/config.json" \
			&& pass "$signal during $step: caller config unchanged" || fail "$signal during $step: caller config changed"
	done
done
# Negative control: the same runtime assertions must reject a scratch script with its cleanup traps removed.
sed '/^[[:space:]]*trap .*cleanup/d' "$T_ROOT/bin/ci-image.sh" >"$T_DIR/no-traps.sh"
chmod +x "$T_DIR/no-traps.sh"
: >"$STUB_PUSH_LOG"
run env PATH="$stubs:$PATH" TMPDIR="$T_DIR" CI_IMAGE_ROOT="$T_ROOT" \
	STUB_PUSH_BLOCK=push STUB_PUSH_READY="$T_DIR/ready.json" \
	GITEA_PACKAGE_USER=bassix GITEA_PACKAGE_TOKEN=synthetic-package-canary \
	python3 "$T_DIR/interrupt.py" "$T_DIR/no-traps.sh" TERM push
assert_rc 1 'trap-disabled negative control is rejected'
assert_contains "$T_OUT" 'FAIL blocked Docker child is gone' 'negative control detects the surviving Docker child'
assert_contains "$T_OUT" 'FAIL both temporary configs are removed' 'negative control detects retained credentials'
rm "$T_DIR/no-traps.sh" "$T_DIR/interrupt.py" "$T_DIR/ready.json"
for missing in GITEA_PACKAGE_USER GITEA_PACKAGE_TOKEN; do
	: >"$STUB_PUSH_LOG"
	run env PATH="$stubs:$PATH" GITEA_PACKAGE_USER=bassix GITEA_PACKAGE_TOKEN=synthetic-package-canary \
		env -u "$missing" "$T_ROOT/bin/ci-image.sh" push
	assert_rc 1 "missing $missing refuses push"
	assert_contains "$T_ERR" "$missing" 'missing credential is named without its value'
	assert_contains "$T_ERR" 'build-hosts' 'missing credentials explain the local fallback'
	assert_eq 0 "$(wc -c <"$STUB_PUSH_LOG" | tr -d ' ')" 'missing credentials never contact Docker'
done
run env -u GITEA_PACKAGE_TOKEN -u GITEA_PACKAGE_USER PATH="$stubs:$PATH" "$T_ROOT/bin/ci-image.sh" build
assert_rc 0 'local build remains usable without package credentials'
rm "$stubs/docker"

run env PATH="$stubs:/usr/bin:/bin" bash "$SCRIPTS/setup-node.sh"
assert_rc 0 'setup-node.sh with Node present succeeds'
assert_contains "$T_OUT" 'no download' 'setup-node.sh does not download Node'
run env PATH="$stubs:/usr/bin:/bin" bash "$SCRIPTS/setup-composer.sh"
assert_rc 0 'setup-composer.sh with Composer present succeeds'
assert_contains "$T_OUT" 'no download' 'setup-composer.sh does not download Composer'
run env PATH="$stubs:/usr/bin:/bin" bash "$SCRIPTS/setup-php.sh"
assert_rc 0 'setup-php.sh with every extension present succeeds without apt, compilation or PECL'
assert_contains "$T_OUT" 'no setup' 'setup-php.sh takes the fast path'

# --- isolated Gate image: no ordinary pin changes and no application build context
mkdir -p "$copy/docker/ci/gate" "$copy/frontend"
cp "$DOCKERFILE" "$copy/docker/ci/"
cp "$T_ROOT/docker/ci/gate/Dockerfile" "$copy/docker/ci/gate/"
cp "$T_ROOT/frontend/yarn.lock" "$copy/frontend/"
gate=$(CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" gate-hash)
assert_eq "$gate" "$("$T_ROOT/bin/ci-image.sh" gate-hash)" 'identical Gate inputs have a stable hash'
assert_eq "${ref%:*}-gate:$gate" "$("$T_ROOT/bin/ci-image.sh" gate-ref)" 'Gate has its own image reference'
for input in docker/ci/gate/Dockerfile .gitea/scripts/setup-jq.sh; do
	printf '# changed\n' >>"$copy/$input"
	[ "$(CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" gate-hash)" != "$gate" ] && pass "Gate hash follows $input" || fail "Gate hash follows $input"
	cp "$T_ROOT/$input" "$copy/$input"
done
run env CI_IMAGE_ROOT="$copy" CI_IMAGE_REGISTRY=example.invalid "$T_ROOT/bin/ci-image.sh" gate-hash
assert_rc 0 'Gate accepts a bounded base registry reference'
[ "$(cat "$T_OUT")" != "$gate" ] && pass 'Gate hash follows the base reference' || fail 'Gate hash follows the base reference'
# A coordinated future Playwright upgrade must change the Gate tag as well.
sed 's/1\.63\.0/9.99.0/g' "$DOCKERFILE" >"$copy/docker/ci/Dockerfile"
sed 's/1\.63\.0/9.99.0/g' "$T_ROOT/frontend/yarn.lock" >"$copy/frontend/yarn.lock"
[ "$(CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" gate-hash)" != "$gate" ] && pass 'Gate hash follows the Playwright pin' || fail 'Gate hash follows the Playwright pin'
cp "$DOCKERFILE" "$copy/docker/ci/"
run env CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" gate-hash
assert_rc 1 'Gate rejects a lockfile that disagrees with the base Playwright pin'
for input in docker/ci/gate/Dockerfile frontend/yarn.lock docker/ci/Dockerfile .gitea/scripts/setup-jq.sh; do
	cp "$T_ROOT/frontend/yarn.lock" "$copy/frontend/"
	mv "$copy/$input" "$copy/$input.saved"
	run env CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" gate-hash
	assert_rc 1 "Gate refuses missing $input"
	run env CI_IMAGE_ROOT="$copy" "$T_ROOT/bin/ci-image.sh" gate-ref
	assert_rc 1 "Gate reference refuses missing $input"
	mv "$copy/$input.saved" "$copy/$input"
done

export STUB_GATE_LOG="$T_DIR/gate-build"
cat >"$stubs/docker" <<'DOCKER'
#!/bin/bash
printf '%s %s\n' "${DOCKER_HOST:-local}" "$*" >>"$STUB_GATE_LOG"
if [ "$1" = build ]; then
	for context; do :; done
	printf '%s\n' "$context" >"$STUB_GATE_LOG.context"
	find "$context" -type f -exec basename {} \; >"$STUB_GATE_LOG.files"
	cmp "$context/Dockerfile" "$CI_IMAGE_ROOT/docker/ci/gate/Dockerfile" || exit 1
fi
DOCKER
chmod +x "$stubs/docker"
printf 'private application sentinel\n' >"$copy/private-marker"
run env CI_IMAGE_ROOT="$copy" PATH="$stubs:$PATH" "$T_ROOT/bin/ci-image.sh" gate-build
assert_rc 0 'Gate build runs with stubbed Docker'
assert_eq Dockerfile "$(cat "$STUB_GATE_LOG.files")" 'Gate context contains only its recipe'
[ ! -d "$(cat "$STUB_GATE_LOG.context")" ] && pass 'Gate build removes its staged context' || fail 'Gate build removes its staged context'
assert_contains "$STUB_GATE_LOG" "BASE_IMAGE=$ref" 'Gate builds on the current content-addressed base'
assert_contains "$STUB_GATE_LOG" "PLAYWRIGHT_VERSION=$pw" 'Gate build uses the pinned browser version'
run env CI_IMAGE_ROOT="$copy" PATH="$stubs:$PATH" "$T_ROOT/bin/ci-image.sh" gate-verify
assert_rc 0 'Gate verify runs with stubbed Docker'
assert_contains "$STUB_GATE_LOG" "EXPECTED_PLAYWRIGHT=$pw" 'Gate verification checks the pinned Playwright version'
run env CI_IMAGE_ROOT="$copy" PATH="$stubs:$PATH" CI_IMAGE_HOSTS=fixture.invalid "$T_ROOT/bin/ci-image.sh" gate-build-hosts
assert_rc 0 'Gate host commands build and verify through stubbed Docker'
assert_contains "$STUB_GATE_LOG" 'ssh://fixture.invalid build' 'Gate host build targets the requested daemon'
assert_contains "$STUB_GATE_LOG" 'ssh://fixture.invalid run' 'Gate host verification targets the requested daemon'
assert_contains "$T_ROOT/docker/ci/gate/Dockerfile" 'install --with-deps chromium' 'Gate installs Chromium and its libraries'
assert_contains "$T_ROOT/docker/ci/gate/Dockerfile" 'PLAYWRIGHT_BROWSERS_PATH=/opt/basic-gate/browsers' 'Gate browser path is fixed'
assert_eq "$base" "$("$T_ROOT/bin/ci-image.sh" hash)" 'ordinary image hash remains unchanged'
finish
