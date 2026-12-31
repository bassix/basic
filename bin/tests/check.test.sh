#!/bin/bash
# Tests for bin/check/run.sh and the job scripts (R-10-15, R-10-16, R-10-19, AK-10-06).
. "$(dirname "$0")/lib.sh"

RUN="$T_ROOT/bin/check/run.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_CEILING_DIRECTORIES="$T_DIR"

# Keep tool availability and fixture diagnostics independent of the host installation.
TEST_TOOLS="$T_DIR/check-tools"
CHECK_TOOL_LOG="$T_DIR/check-tools.log"
export CHECK_TOOL_LOG
mkdir -p "$TEST_TOOLS"
for tool in markdownlint-cli2 lychee gitleaks; do
	cp "$T_ROOT/bin/tests/fixtures/check-tool.py" "$TEST_TOOLS/$tool"
	chmod +x "$TEST_TOOLS/$tool"
done
printf '#!/bin/bash\nprintf "shellcheck<%%s>\\n" "$@" >>"$CHECK_TOOL_LOG"\n' >"$TEST_TOOLS/shellcheck"
chmod +x "$TEST_TOOLS/shellcheck"
export PATH="$TEST_TOOLS:$PATH"

# --- empty repository image: real job scripts, every subject missing ---------------------------------------------
mkdir -p "$T_DIR/empty"
BASIC_ROOT="$T_DIR/empty" run "$RUN" --all
assert_rc 0 "empty image: exit 0"
for job in secret-scan scripts ai-log docs-lint; do
	assert_contains "$T_OUT" "SKIP $job:" "empty image: SKIP $job"
done
assert_contains "$T_OUT" "SKIP backend-quality: backend/composer.json is missing" "backend job skips without a backend"
assert_contains "$T_OUT" "SKIP backend-test: backend/composer.json is missing" "backend test job skips without a backend"
assert_contains "$T_OUT" "SKIP frontend-test: no frontend/package.json" "frontend job script skips without a frontend"
assert_contains "$T_OUT" "SKIP e2e: no Compose stack" "existing stack job skips when its subject is absent"
assert_contains "$T_OUT" "Green: –" "empty image: nothing green"
assert_contains "$T_OUT" "Red: –" "empty image: nothing red"
assert_contains "$T_OUT" "Skipped: secret-scan scripts ai-log docs-lint backend-quality" "summary lists skipped ones"

# --- complete image with job stubs: green, red, skipped, modes ---------------------------------------------
STUBS="$T_DIR/jobs"
mkdir -p "$STUBS"
for job in secret-scan scripts ai-log docs-lint backend-quality frontend-quality backend-test frontend-test license-check e2e visual; do
	printf '#!/bin/bash\necho "%s runs in mode $CHECK_MODE"\n' "$job" >"$STUBS/$job.sh"
done
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 CHECK_DIR="$STUBS" run "$RUN" --all
assert_rc 1 "overload stops the check chain before a heavy job"
assert_not_contains "$T_OUT" "runs in mode" "no check job runs after failed resource admission"
assert_contains "$T_ERR" "resource gate timed out" "the check chain exposes the admission failure"
printf '#!/bin/bash\necho "Lint error"\nexit 1\n' >"$STUBS/frontend-quality.sh"
printf '#!/bin/bash\necho "SKIP e2e: no compose files"\nexit 0\n' >"$STUBS/e2e.sh"
CHECK_DIR="$STUBS" run "$RUN" --all
assert_rc 1 "red job: exit 1"
assert_contains "$T_OUT" "Red: frontend-quality" "red job in the summary"
assert_contains "$T_OUT" "Skipped: e2e" "SKIP of an existing script counts as skipped"
assert_contains "$T_OUT" "Green: secret-scan scripts ai-log docs-lint backend-quality backend-test frontend-test license-check visual" \
	"green jobs in the summary"
assert_contains "$T_OUT" "backend-test runs in mode full" "mode full passed to the jobs"
CHECK_DIR="$STUBS" run "$RUN" --audit
assert_contains "$T_OUT" "license-check runs in mode audit" "--audit with license check"
assert_not_contains "$T_OUT" "backend-test runs" "--audit without tests"
printf '#!/bin/bash\necho "frontend-quality runs in mode $CHECK_MODE"\n' >"$STUBS/frontend-quality.sh"
CHECK_DIR="$STUBS" run "$RUN" --all
assert_rc 0 "without red job: exit 0"
rm -f "$STUBS/scripts.sh"
CHECK_DIR="$STUBS" BASIC_ROOT="$T_DIR/empty" run "$RUN" --all
assert_rc 1 "missing mandatory script (step 10): exit 1"
assert_contains "$T_OUT" "RED scripts: mandatory script bin/check/scripts.sh is missing" "missing mandatory script reported red"
printf '#!/bin/bash\necho "scripts runs in mode $CHECK_MODE"\n' >"$STUBS/scripts.sh"
rm -f "$STUBS/backend-quality.sh"
mkdir -p "$T_DIR/with-backend/backend"
printf '{}\n' >"$T_DIR/with-backend/backend/composer.json"
CHECK_DIR="$STUBS" BASIC_ROOT="$T_DIR/with-backend" run "$RUN" --all
assert_rc 1 "backend present, job script missing: exit 1"
assert_contains "$T_OUT" "RED backend-quality: subject present" "missing script for existing subject is red"
CHECK_DIR="$STUBS" BASIC_ROOT="$T_DIR/empty" run "$RUN" --all
assert_rc 0 "backend missing, job script missing: SKIP"
assert_contains "$T_OUT" "SKIP backend-quality: script arises in step 11" "missing script without subject as SKIP"
# Only a compose file, no docker/ and no e2e.sh: mandatory check red (pre-review for round 6, R-10-19)
rm -f "$STUBS/e2e.sh"
mkdir -p "$T_DIR/with-compose"
printf 'services: {}\n' >"$T_DIR/with-compose/docker-compose.yml"
CHECK_DIR="$STUBS" BASIC_ROOT="$T_DIR/with-compose" run "$RUN" --all
assert_rc 1 "only docker-compose.yml, e2e.sh missing: exit 1"
assert_contains "$T_OUT" "RED e2e: subject present" "a single compose file counts as subject"
run "$RUN" --unknown
assert_rc 2 "unknown option: exit 2"

# --- Affected-file selection: divergent develop, committed and local changes (#627) ---------------------------
SEL="$T_DIR/selected"
git init -q -b feature "$SEL"
git -C "$SEL" config user.name test
git -C "$SEL" config user.email test@example.invalid
mkdir -p "$SEL/docs" "$SEL/bin/tests" "$SEL/bin/lib"
for file in committed staged unstaged renamed deleted upstream; do
	printf '# Base\n' >"$SEL/docs/$file.md"
done
printf '#!/bin/bash\ntrue\n' >"$SEL/bin/demo.sh"
git -C "$SEL" add -A
git -C "$SEL" commit -qm base
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN" --fast
assert_rc 1 "Git repository without origin/develop fails closed"
git -C "$SEL" update-ref refs/remotes/origin/main HEAD
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN" --fast
assert_rc 0 "a clone of the public repository has only main and is compared with it (#1997)"
assert_contains "$T_ERR" 'compared with origin/main' "the other base is announced"
git -C "$SEL" update-ref -d refs/remotes/origin/main
git -C "$SEL" update-ref refs/remotes/origin/develop HEAD
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN" --fast
assert_rc 0 "clean selection needs no tools"
assert_eq 5 "$(grep -c '^SKIP ' "$T_OUT")" "clean selection prints one SKIP per area"
assert_not_contains "$T_OUT" '== ' "clean selection starts no jobs"
for job in secret-scan backend-quality e2e; do
	printf '#!/bin/bash\necho "%s runs in mode $CHECK_MODE"\n' "$job" >"$STUBS/$job.sh"
done
mkdir -p "$SEL/frontend" "$SEL/backend"
printf 'fixture\n' >"$SEL/frontend/only.ts"
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN" --fast
assert_rc 0 "frontend-only selection succeeds"
assert_contains "$T_OUT" 'frontend-quality runs in mode fast' "frontend-only selects frontend quality"
assert_not_contains "$T_OUT" 'backend-quality runs' "frontend-only starts no backend job"
rm "$SEL/frontend/only.ts"
printf '<?php\n' >"$SEL/backend/only.php"
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN" --fast
assert_rc 0 "backend-only selection succeeds"
assert_contains "$T_OUT" 'backend-quality runs in mode fast' "backend-only selects PHP quality"
assert_not_contains "$T_OUT" 'frontend-quality runs' "backend-only starts no frontend job"
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN"
assert_contains "$T_OUT" 'backend-test runs in mode full' "local check runs full tests of touched backend"
rm "$SEL/backend/only.php"
git -C "$SEL" checkout -qb upstream
printf '# Upstream only\n' >"$SEL/docs/upstream.md"
git -C "$SEL" commit -qam upstream
git -C "$SEL" update-ref refs/remotes/origin/develop HEAD
git -C "$SEL" checkout -q feature
printf '# Committed\n' >"$SEL/docs/committed.md"
git -C "$SEL" commit -qam feature
printf '# Staged\n' >"$SEL/docs/staged.md"
git -C "$SEL" add docs/staged.md
# A staged change remains selected even if the working copy restores the original content.
printf '# Base\n' >"$SEL/docs/staged.md"
printf '# Unstaged\n' >"$SEL/docs/unstaged.md"
git -C "$SEL" mv docs/renamed.md 'docs/renamed with spaces.md'
rm "$SEL/docs/deleted.md"
odd=$'docs/untracked\nwith newline.md'
printf '# Untracked\n' >"$SEL/$odd"
printf '# Ignored\n' >"$SEL/docs/ignored.md"
printf 'docs/ignored.md\n' >"$SEL/.gitignore"
cat >>"$STUBS/secret-scan.sh" <<'SH'
while IFS= read -r -d '' path; do printf '<%s>\n' "$path"; done <"$CHECK_FILES"
SH
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN" --fast
assert_rc 0 "fast selection succeeds without touching upstream-only files"
for file in committed staged unstaged deleted renamed 'renamed with spaces'; do
	assert_contains "$T_OUT" "<docs/$file.md>" "selects $file"
done
assert_contains "$T_OUT" "<$odd>" "untracked newline path survives NUL selection"
assert_not_contains "$T_OUT" '<docs/upstream.md>' "merge-base excludes upstream-only changes"
assert_not_contains "$T_OUT" '<docs/ignored.md>' "ignored files stay excluded"
assert_contains "$T_OUT" 'docs-lint runs in mode fast' "fast selects touched docs"
assert_not_contains "$T_OUT" 'scripts runs' "fast skips untouched shell"
assert_not_contains "$T_OUT" 'backend-test runs' "fast does not run full backend tests"
assert_not_contains "$T_OUT" 'license-check runs' "fast excludes licenses"
assert_not_contains "$T_OUT" 'e2e runs' "fast excludes e2e"
assert_eq 1 "$(grep -c '^SKIP backend:' "$T_OUT")" "untouched backend prints exactly one SKIP"
BASIC_ROOT="$SEL" CHECK_DIR="$STUBS" run "$RUN"
assert_rc 0 "full local mode selects touched areas"
assert_eq 1 "$(grep -c '^SKIP frontend:' "$T_OUT")" "full local frontend skips exactly once for both jobs"
assert_contains "$T_OUT" 'docs-lint runs in mode full' "local check uses full docs job"
assert_not_contains "$T_OUT" 'license-check runs' "local check excludes licenses"
BASIC_ROOT="$T_DIR/empty" CHECK_DIR="$STUBS" run "$RUN" --fast
assert_rc 1 "missing merge-base fails closed"
assert_contains "$T_ERR" 'RED selection: cannot compute merge-base' "missing merge-base is visible"

# --- Shell test mapping, no fast self-tests, and the bin/lib rule --------------------------------------------
LIST="$T_DIR/paths"
cat >"$SEL/bin/tests/run.sh" <<'SH'
#!/bin/bash
if [ "$#" = 0 ]; then echo TEST-ALL; else printf 'TEST %s\n' "$@"; fi
SH
printf '#!/bin/bash\ntrue\n' >"$SEL/bin/tests/demo.test.sh"
printf '#!/bin/bash\ntrue\n' >"$SEL/bin/tests/other.test.sh"
chmod +x "$SEL/bin/demo.sh" "$SEL/bin/tests/"*.sh
printf 'bin/demo.sh\0bin/demo.sh\0' >"$LIST"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=full run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 0 "changed shell syntax and mapped tests pass"
assert_eq 1 "$(grep -c '^TEST demo$' "$T_OUT")" "bin/X.sh maps to its self-test exactly once"
assert_not_contains "$T_OUT" 'TEST other' "unrelated self-test does not run"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 0 "fast shell checks pass"
assert_not_contains "$T_OUT" 'TEST ' "fast runs no self-tests"
if ! command -v shellcheck >/dev/null 2>&1; then
	assert_contains "$T_OUT" 'NOTE scripts: shellcheck is unavailable' "missing optional shellcheck is visible"
fi
printf 'if (\n' >"$SEL/bin/demo.sh"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 1 "broken changed shell fails fast"
printf '#!/bin/bash\ntrue\n' >"$SEL/bin/demo.sh"
printf 'bin/lib/helper.py\0' >"$LIST"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=full run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 0 "bin/lib change needs no shell file"
assert_contains "$T_OUT" TEST-ALL "any bin/lib change runs all self-tests"
printf 'bin/tests/other.test.sh\0' >"$LIST"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=full run bash "$T_ROOT/bin/check/scripts.sh"
assert_contains "$T_OUT" 'TEST other' "changed self-test selects itself"
for suite in backup backup-retention; do
	printf '#!/bin/bash\ntrue\n' >"$SEL/bin/tests/$suite.test.sh"
	chmod +x "$SEL/bin/tests/$suite.test.sh"
done
printf 'bin/backup.sh\0' >"$LIST"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=full run bash "$T_ROOT/bin/check/scripts.sh"
assert_eq 1 "$(grep -c '^TEST backup-retention$' "$T_OUT")" "backup alone selects retention once"
printf 'bin/tests/backup-retention.test.sh\0' >>"$LIST"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=full run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 0 "backup and its retention test change together"
assert_eq 1 "$(grep -c '^TEST backup$' "$T_OUT")" "backup still runs once"
assert_eq 1 "$(grep -c '^TEST backup-retention$' "$T_OUT")" "direct and indirect retention selections run once"
# CI selection (#1056): CI_SCRIPT_TESTS names the self-tests of a PR to develop; the syntax check stays complete.
BASIC_ROOT="$SEL" CHECK_FILES='' CI_SCRIPT_TESTS='demo other' run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 0 "CI selection runs"
assert_contains "$T_OUT" 'Syntax checked:' "CI selection still checks the syntax of every script"
assert_eq 1 "$(grep -c '^TEST demo$' "$T_OUT")" "CI selection passes the first name"
assert_eq 1 "$(grep -c '^TEST other$' "$T_OUT")" "CI selection passes the second name"
BASIC_ROOT="$SEL" CHECK_FILES='' CI_SCRIPT_TESTS=all run bash "$T_ROOT/bin/check/scripts.sh"
assert_contains "$T_OUT" TEST-ALL "CI_SCRIPT_TESTS=all runs every self-test"
BASIC_ROOT="$SEL" CHECK_FILES='' CI_SCRIPT_TESTS='' run bash "$T_ROOT/bin/check/scripts.sh"
assert_contains "$T_OUT" TEST-ALL "an empty CI_SCRIPT_TESTS runs every self-test"
BASIC_ROOT="$SEL" CHECK_FILES='' CI_SCRIPT_TESTS='../evil; id' run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 1 "a CI selection with path or shell characters is refused"
# The real runner must preserve a self-test name containing whitespace.
mkdir -p "$T_DIR/runner/tests" "$T_DIR/runner/lib"
cp "$T_ROOT/bin/tests/run.sh" "$T_DIR/runner/tests/run.sh"
cp "$T_ROOT/bin/lib/cpu-count.sh" "$T_DIR/runner/lib/"
printf '#!/bin/bash\necho spaced-test\n' >"$T_DIR/runner/tests/name with spaces.test.sh"
run bash "$T_DIR/runner/tests/run.sh" 'name with spaces'
assert_rc 0 "test runner preserves whitespace in mapped names"
assert_contains "$T_OUT" spaced-test "mapped test with spaces actually runs"

# --- Fast PHP/frontend jobs: exact file arguments, caches, tool failures; no installs or full suites -----------
TOOLS="$T_DIR/fast-tools"
mkdir -p "$TOOLS" "$SEL/backend/src" "$SEL/backend/vendor" "$SEL/frontend/node_modules"
printf '{}\n' >"$SEL/backend/composer.json"
printf '{}\n' >"$SEL/frontend/package.json"
: >"$SEL/backend/vendor/autoload.php"
FAST_TOOL_LOG="$T_DIR/fast-tools.log"
PHP_LOG_DIR="$T_DIR/php-logs"
mkdir -p "$PHP_LOG_DIR"
export FAST_TOOL_LOG PHP_LOG_DIR
cat >"$TOOLS/php" <<'SH'
#!/bin/bash
printf '<%s>' "${0##*/}" "$PWD" "$@" >>"$FAST_TOOL_LOG"
printf '\n' >>"$FAST_TOOL_LOG"
if [ "${0##*/}" = php ]; then
	[ "$1" != -d ] || shift 2 # the memory limit, held by backend-quality.test.sh
	# One log per PHP tool keeps argument boundaries observable even with newlines in paths.
	printf '<%s>' "$PWD" "$@" >"$PHP_LOG_DIR/${1##*/}"
fi
printf '<%s>\n' "$@"
for arg in "$@"; do [ "$arg" != "${FAIL_TOOL:-}" ] || exit 1; done
SH
YARN_LOG="$T_DIR/yarn.log"
export YARN_LOG
cat >"$TOOLS/corepack" <<'SH'
#!/bin/bash
printf '<%s>' "$PWD" "$@" >>"$YARN_LOG"
printf '\n' >>"$YARN_LOG"
printf '<%s>\n' "$@"
for arg in "$@"; do [ "$arg" != "${FAIL_TOOL:-}" ] || exit 1; done
SH
chmod +x "$TOOLS/php" "$TOOLS/corepack"
cp "$TOOLS/php" "$TOOLS/shellcheck"
# backend-quality requires Composer even when fast mode invokes the PHP tools directly.
cp "$TOOLS/php" "$TOOLS/composer"
printf 'bin/demo.sh\0' >"$LIST"
PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 0 "optional shellcheck runs when available"
assert_contains "$T_OUT" "<$SEL/bin/demo.sh>" "shellcheck receives only the changed shell path"
FAIL_TOOL="$SEL/bin/demo.sh" PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/scripts.sh"
assert_rc 1 "shellcheck findings fail fast"
php_file=$'backend/src/changed\nwith spaces.php'
printf '<?php\n' >"$SEL/$php_file"
printf '<?php\n' >"$SEL/backend/src/second.php"
printf '%s\0backend/src/second.php\0backend/src/deleted.php\0' "$php_file" >"$LIST"
PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 0 "fast PHP job invokes installed tools"
backend_workspace=$(cd "$SEL/backend" && pwd)
assert_eq "<$backend_workspace><vendor/bin/php-cs-fixer><fix><--dry-run><--diff><--allow-unsupported-php-version=yes><--using-cache=yes><--config=.php-cs-fixer.dist.php><--path-mode=intersection><--><./${php_file#backend/}><./src/second.php>" \
	"$(cat "$PHP_LOG_DIR/php-cs-fixer")" "several PHP paths pass the config explicitly and survive as single arguments"
assert_contains "$PHP_LOG_DIR/php-cs-fixer" '<--using-cache=yes>' "PHP-CS-Fixer keeps its cache"
assert_eq "<$backend_workspace><vendor/bin/phpstan><analyse><--memory-limit=1G><--><./${php_file#backend/}><./src/second.php>" \
	"$(cat "$PHP_LOG_DIR/phpstan")" "changed PHP runs PHPStan with its project configuration"
assert_not_contains "$T_OUT" 'deleted.php' "deleted PHP is not passed to tools"
printf 'backend/src/deleted.php\0' >"$LIST"
BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 0 "deleted-only PHP needs no tool invocation"
printf '%s\0' "$php_file" >"$LIST"
for tool in vendor/bin/php-cs-fixer vendor/bin/phpstan; do
	FAIL_TOOL="$tool" PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/backend-quality.sh"
	assert_rc 1 "fast propagates $tool failures"
done
mkdir -p "$SEL/backend/templates/core/mail"
twig_file='backend/templates/core/mail/note en.html.twig'
printf '{{ value }}\n' >"$SEL/$twig_file"
printf '%s\0' "$twig_file" >"$LIST"
: >"$FAST_TOOL_LOG"
PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 0 'Twig-only changes run the existing syntax compiler'
assert_eq "<$backend_workspace><bin/console><lint:twig><--><./${twig_file#backend/}>" \
	"$(cat "$PHP_LOG_DIR/console")" 'Twig paths preserve argument boundaries'
assert_not_contains "$FAST_TOOL_LOG" 'phpstan' 'Twig-only changes do not run PHP static analysis'
FAIL_TOOL=lint:twig PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 1 'Twig syntax failures fail the fast check'
: >"$YARN_LOG"
PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/frontend-quality.sh"
assert_rc 0 'Twig-only HTML changes reach the existing Prettier check'
frontend_workspace=$(cd "$SEL/frontend" && pwd)
assert_contains "$YARN_LOG" "<$frontend_workspace><yarn><prettier><--config><.prettierrc><--ignore-path><.prettierignore><--ignore-path><../.prettierignore><--check><--><../$twig_file>" \
	'Twig formatting uses the frontend configuration and a correct backend-relative path'
assert_not_contains "$YARN_LOG" '<jest>' 'Twig is not sent to related Angular tests'
: >"$YARN_LOG"
for ext in ts scss html; do printf 'fixture\n' >"$SEL/frontend/changed file.$ext"; done
printf '%s\0' 'frontend/changed file.ts' 'frontend/changed file.scss' 'frontend/changed file.html' 'frontend/deleted.ts' >"$LIST"
PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/frontend-quality.sh"
assert_rc 0 "fast frontend job invokes file-scoped tools"
frontend_workspace=$(cd "$SEL/frontend" && pwd)
assert_eq "<$frontend_workspace><yarn><tokens:build>" "$(sed -n '1p' "$YARN_LOG")" \
	"fast builds tokens before frontend tools in the workspace"
assert_eq "<$frontend_workspace><yarn><eslint><--cache><--cache-location><../.cache/frontend/eslint/><--><./changed file.ts><./changed file.html>" \
	"$(sed -n '2p' "$YARN_LOG")" "ESLint uses workspace config and shared cache without overrides"
assert_eq "<$frontend_workspace><yarn><jest><--findRelatedTests><--passWithNoTests><--runInBand><--><./changed file.ts><./changed file.scss><./changed file.html>" \
	"$(tail -n 2 "$YARN_LOG" | head -n 1)" "related Jest uses workspace jest.config.mjs like yarn test"
assert_eq "<$frontend_workspace><yarn><test:tools>" "$(tail -n 1 "$YARN_LOG")" \
	"fast runs the tool tests (colour guard) after the file-scoped tools (#1260)"
assert_not_contains "$T_OUT" '<tokens:build>' "successful token generation stays quiet"
for tool in eslint biome stylelint prettier jest; do
	assert_contains "$T_OUT" "<$tool>" "fast frontend keeps $tool"
done
assert_contains "$T_OUT" '<./changed file.ts>' "frontend path survives as one argument"
assert_contains "$T_OUT" '<--findRelatedTests>' "Jest selects related tests"
assert_contains "$T_OUT" '<--cache>' "frontend lint caches stay enabled"
assert_not_contains "$T_OUT" 'deleted.ts' "deleted frontend file is not passed to tools"
assert_not_contains "$T_OUT" '<install>' "fast does not install dependencies"
assert_not_contains "$T_OUT" '<build>' "fast does not build the frontend"
for tool in tokens:build eslint biome stylelint prettier jest; do
	FAIL_TOOL="$tool" PATH="$TOOLS:$PATH" BASIC_ROOT="$SEL" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/frontend-quality.sh"
	assert_rc 1 "fast propagates $tool failures"
	if [ "$tool" = tokens:build ]; then
		assert_not_contains "$T_OUT" '<eslint>' "failed tokens stop ESLint before incomplete type information"
		assert_not_contains "$T_OUT" '<jest>' "failed tokens stop related tests"
	fi
done

# --- Backend jobs: an existing backend without dependencies is red, never green or skipped -----------------------
BE="$T_DIR/backend-repo"
mkdir -p "$BE/backend"
printf '{}\n' >"$BE/backend/composer.json"
for job in backend-quality backend-test license-check; do
	BASIC_ROOT="$BE" run bash "$T_ROOT/bin/check/$job.sh"
	assert_rc 1 "$job: backend without vendor/ is red"
	assert_contains "$T_ERR" "composer install" "$job: names the installation step"
done
mkdir -p "$BE/backend/vendor" "$T_DIR/composer-stub"
: >"$BE/backend/vendor/autoload.php"
cat >"$T_DIR/composer-stub/composer" <<'SH'
#!/bin/bash
printf 'composer<%s>\n' "$@" >>"$CHECK_TOOL_LOG"
printf '%s' "$LICENSES_JSON"
SH
chmod +x "$T_DIR/composer-stub/composer"
mkdir -p "$BE/frontend" "$BE/docs"
printf '{"packages":[{"name":"a/ok"}],"packages-dev":[{"name":"b/dual"}]}\n' >"$BE/backend/composer.lock"
: >"$BE/frontend/yarn.lock"
printf '%s\n' '| Composer | a/ok | MIT | A |' '| Composer | b/dual | GPL-3.0-only OR BSD-3-Clause | B |' >"$BE/docs/third-party-dependencies.md"
LICENSES_JSON='{"dependencies":{"a/ok":{"version":"1.0","license":["MIT"]},"b/dual":{"version":"2.0","license":["GPL-3.0-only","BSD-3-Clause"]}}}' \
	PATH="$T_DIR/composer-stub:$PATH" BASIC_ROOT="$BE" run bash "$T_ROOT/bin/check/license-check.sh"
assert_rc 0 "license-check: allowed licences (one of a dual licence is enough) green"
check_inventory() {
	LICENSES_JSON='{"dependencies":{"a/ok":{"version":"1","license":["MIT"]}}}' \
		PATH="$T_DIR/composer-stub:$PATH" BASIC_ROOT="$BE" run bash "$T_ROOT/bin/check/license-check.sh"
}
printf '%s\n' '  resolution: "@tool/linux@npm:1.0.0"' '  resolution: "@tool/linux@npm:2.0.0"' >"$BE/frontend/yarn.lock"
check_inventory
assert_rc 1 "license-check: missing optional platform package fails"
assert_contains "$T_ERR" "missing npm @tool/linux" "license-check names the missing scoped package"
inventory="$BE/docs/third-party-dependencies.md"
printf '%s\n' '| npm | @tool/linux | MIT | Tool contributors |' >>"$inventory"
check_inventory
assert_rc 0 "license-check: one attribution covers both locked versions"
printf '%s\n' '| npm | @tool/linux | MIT | Tool contributors |' >>"$inventory"
check_inventory
assert_rc 1 "license-check: duplicate rows fail"
printf '%s\n' '| Composer | a/ok | MIT | A |' '| npm | @tool/linux | MIT | Tool contributors |' >"$inventory"
check_inventory
assert_rc 1 "license-check: missing development dependency fails"
assert_contains "$T_ERR" "missing Composer b/dual" "license-check names the missing Composer package"
printf '%s\n' '| Composer | b/dual | MIT | |' >>"$inventory"
check_inventory
assert_rc 1 "license-check: missing attribution fails"
printf '%s\n' '| Composer | a/ok | MIT | A |' '| npm | @tool/linux | MIT | @tool/linux contributors |' >"$inventory"
printf '%s\n' '| Composer | b/dual | MIT | B |' >>"$inventory"
check_inventory
assert_rc 1 "license-check: a package name with a generic contributor suffix fails"
printf '%s\n' '| Composer | a/ok | MIT | A |' '| npm | @tool/linux | MIT | Tool contributors |' >"$inventory"
printf '%s\n' '| Composer | b/dual | GPL-3.0-only OR BSD-3-Clause | B |' >>"$inventory"
LICENSES_JSON='{"dependencies":{"a/ok":{"version":"1.0","license":["MIT"]},"c/gpl":{"version":"3.1","license":["GPL-3.0-only"]},"d/none":{"version":"1","license":[]}}}' \
	PATH="$T_DIR/composer-stub:$PATH" BASIC_ROOT="$BE" run bash "$T_ROOT/bin/check/license-check.sh"
assert_rc 1 "license-check: licence outside the allowlist red"
assert_contains "$T_OUT" "c/gpl 3.1: GPL-3.0-only" "license-check names the offending package"
assert_contains "$T_OUT" "d/none 1: no licence" "license-check treats a missing licence as a finding"
LICENSES_JSON='{"dependencies":{"e/null":{"version":"1","license":null}}}' \
	PATH="$T_DIR/composer-stub:$PATH" BASIC_ROOT="$BE" run bash "$T_ROOT/bin/check/license-check.sh"
assert_rc 1 "license-check: a null licence list fails closed"
assert_contains "$T_ERR" "unexpected report" "license-check names the malformed report"
LICENSES_JSON='not json' PATH="$T_DIR/composer-stub:$PATH" BASIC_ROOT="$BE" run bash "$T_ROOT/bin/check/license-check.sh"
assert_rc 1 "license-check: unparsable report fails closed"

# --- Job ai-log against a temp repository ----------------------------------------------------------------------------
REPO="$T_DIR/repo"
git init -q --bare "$T_DIR/origin.git"
git init -q -b main "$REPO"
git -C "$REPO" config user.name test
git -C "$REPO" config user.email test@example.invalid
mkdir -p "$REPO/ai-log"
printf '# p\n' >"$REPO/ai-log/20261024-185645-adam-claude-code.md"
printf '# r\n' >"$REPO/ai-log/README.md"
git -C "$REPO" add -A
git -C "$REPO" commit -q -m init
git -C "$REPO" remote add origin "$T_DIR/origin.git"
git -C "$REPO" push -q origin main
git -C "$REPO" fetch -q origin
AILOG="$T_ROOT/bin/check/ai-log.sh"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 0 "name pattern fine, footer retired: green"
assert_contains "$T_OUT" "footer check retired" "retirement message"
printf '# wrong\n' >"$REPO/ai-log/note.md"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 1 "file without name pattern: red"
assert_contains "$T_OUT" "note.md" "file without name pattern named"
rm -f "$REPO/ai-log/note.md"
printf '# ok\n' >"$REPO/ai-log/20261024-185645-adam-claude-code-2.md"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 0 "collision suffix -2 allowed"
mkdir -p "$REPO/ai-log/2026/10/24" "$REPO/ai-log/.receipt-staging"
cp "$REPO/ai-log/20261024-185645-adam-claude-code.md" "$REPO/ai-log/2026/10/24/"
printf '# new\n' >"$REPO/ai-log/2026/10/24/20261024-190000-adam-claude-code.md"
printf '{}\n' >"$REPO/ai-log/ollama-crew.jsonl"
printf 'x\n' >"$REPO/ai-log/.receipt-staging/next"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 0 "day folders beside the older layout: green"
assert_contains "$T_OUT" "3 files fine" "a name in both places counts once"
printf '# x\n' >"$REPO/ai-log/2026/10/24/20261025-190000-adam-claude-code.md"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 1 "a file in the folder of another day: red"
assert_contains "$T_OUT" "2026/10/24/20261025-190000-adam-claude-code.md" "the misplaced file is named"
rm -f "$REPO/ai-log/2026/10/24/20261025-190000-adam-claude-code.md"
printf '# x\n' >"$REPO/ai-log/20261223-120000-notes.md"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 1 "a dated name without sender and recipient: red"
assert_contains "$T_OUT" "20261223-120000-notes.md" "the foreign file is named"
mv "$REPO/ai-log" "$T_DIR/volume" && ln -s "$T_DIR/volume" "$REPO/ai-log"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 1 "a linked log folder is searched: red for the foreign file"
assert_contains "$T_OUT" "20261223-120000-notes.md" "linked log folder: the foreign file is named"
rm -f "$REPO/ai-log/20261223-120000-notes.md"
BASIC_ROOT="$REPO" run bash "$AILOG"
assert_rc 0 "linked log folder with both layouts: green"
assert_contains "$T_OUT" "3 files fine" "linked log folder: both layouts are counted"
rm "$REPO/ai-log" && mv "$T_DIR/volume" "$REPO/ai-log"

# --- Job docs-lint against a temp repository -------------------------------------------------------------------------
if command -v markdownlint-cli2 >/dev/null 2>&1 && command -v lychee >/dev/null 2>&1; then
	DOCS="$T_DIR/docs-repo"
	mkdir -p "$DOCS/docs"
	cp "$T_ROOT/.markdownlint-cli2.jsonc" "$DOCS/"
	printf '# Title\n\nText with [target page](target.md).\n' >"$DOCS/docs/a.md"
	printf '# Target\n' >"$DOCS/docs/target.md"
	BASIC_ROOT="$DOCS" run bash "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 0 "docs-lint: clean document green"
	printf '# Title\n\n\n\nText with [target page](missing.md).\n' >"$DOCS/docs/a.md"
	BASIC_ROOT="$DOCS" run bash "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 1 "docs-lint: lint error and dead link red"
	assert_contains "$T_ERR" "MD012" "markdownlint reports double blank lines"
	printf '# Title\n\nText with [target page](missing.md).\n' >"$DOCS/docs/a.md"
	BASIC_ROOT="$DOCS" run bash "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 1 "docs-lint: a dead relative link alone is red"
	assert_contains "$T_OUT" "missing.md" "lychee names the dead link"
	printf '# Title\n\nEvidence [file](/Users/someone/project/file.php:12).\n' >"$DOCS/docs/a.md"
	BASIC_ROOT="$DOCS" run bash "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 0 "docs-lint: absolute machine paths are not repository links"
	printf '# Broken\n\n\n\n' >"$DOCS/docs/unrelated.md"
	selected='docs/selected [literal] file.md'
	printf '# Selected\n' >"$DOCS/$selected"
	printf '%s\0docs/deleted.md\0' "$selected" >"$LIST"
	CHECK_TOOL_LOG="$T_DIR/docs-tools.log" BASIC_ROOT="$DOCS" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 0 "fast docs ignores unrelated errors and preserves literal filenames"
	assert_not_contains "$T_OUT" 'unrelated.md' "configured globs are disabled for fast docs"
	assert_contains "$T_DIR/docs-tools.log" "<:./$selected>" "markdownlint receives the literal selected filename"
	assert_contains "$T_DIR/docs-tools.log" '<./docs/selected [[]literal[]] file.md>' "lychee receives escaped glob metacharacters"
	assert_not_contains "$T_DIR/docs-tools.log" 'deleted.md' "deleted Markdown is not passed to tools"
	printf '# Selected\n\n\n\n' >"$DOCS/$selected"
	BASIC_ROOT="$DOCS" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 1 "broken selected Markdown makes fast docs red"
	printf '# Selected\n\n[Broken](missing.md)\n' >"$DOCS/$selected"
	BASIC_ROOT="$DOCS" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 1 "broken selected local link makes fast docs red"
else
	fail "docs-lint tests" "markdownlint-cli2 or lychee is missing (make doctor)"
fi

# --- Job secret-scan against a temp repository -----------------------------------------------------------------------
if command -v gitleaks >/dev/null 2>&1; then
	SEC="$T_DIR/secret-repo"
	git init -q "$SEC"
	git -C "$SEC" config user.name test
	git -C "$SEC" config user.email test@example.invalid
	printf 'ok\n' >"$SEC/a.txt"
	git -C "$SEC" add a.txt
	git -C "$SEC" commit -q -m init
	BASIC_ROOT="$SEC" run bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 0 "secret-scan: clean repository green"
	key="ghp_$(printf 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8')"
	printf 'token = "%s"\n' "$key" >"$SEC/new.txt"
	BASIC_ROOT="$SEC" run bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 1 "secret-scan: token in untracked file red"
	assert_not_contains "$T_OUT" "$key" "secret-scan prints the finding masked"
	printf '*.txt\n' >"$SEC/.gitignore"
	rm -f "$SEC/new.txt"
	printf 'token = "%s"\n' "$key" >"$SEC/.env.txt"
	BASIC_ROOT="$SEC" run bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 0 "secret-scan: ignored files (like .env) are left out"
	printf 'token = "%s"\n' "$key" >"$SEC/unrelated.md"
	printf 'clean\n' >"$SEC/selected.md"
	printf 'selected.md\0' >"$LIST"
	BASIC_ROOT="$SEC" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 0 "selected secret scan ignores unrelated untracked files"
	printf 'token = "%s"\n' "$key" >"$SEC/selected.md"
	BASIC_ROOT="$SEC" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 1 "selected untracked secret fails fast"
	assert_not_contains "$T_OUT" "$key" "selected secret stays masked"
	git -C "$SEC" add selected.md
	printf 'clean\n' >"$SEC/selected.md"
	BASIC_ROOT="$SEC" CHECK_FILES="$LIST" CHECK_MODE=fast run bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 1 "secret in index is caught even when working copy is clean"
else
	fail "secret-scan tests" "gitleaks is missing (make doctor)"
fi

finish
