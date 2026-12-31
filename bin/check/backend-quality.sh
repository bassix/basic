#!/bin/bash
# Job `backend-quality` (plan/10-foundation/11-backend-init.md R-11-12): runs the Composer `lint` stages
# in backend/, natively on SQLite and without Docker, admitting each stage separately.
# CHECK_MODE=audit runs only composer audit against the lockfile, without requiring vendor/.
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/resource-gate.sh"
. "$(dirname "$0")/../lib/cpu-count.sh"
. "$(dirname "$0")/affected.sh"
cpu_export_limits

[ -f "$BASIC_ROOT/backend/composer.json" ] || {
	echo "SKIP backend-quality: backend/composer.json is missing"
	exit 0
}
if [ "${CHECK_MODE:-full}" = audit ]; then
	require_cmd composer
	cd "$BASIC_ROOT/backend" || exit 1
	composer audit --locked --no-interaction
	exit $?
fi
if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	affected_files php
	php_paths=(${files[@]+"${files[@]}"})
	affected_files twig
	twig_paths=(${files[@]+"${files[@]}"})
	[ "${#php_paths[@]}" -gt 0 ] || [ "${#twig_paths[@]}" -gt 0 ] || exit 0
fi
[ -f "$BASIC_ROOT/backend/vendor/autoload.php" ] || die "backend/vendor is missing, backend-quality cannot run (cd backend && composer install)"
require_cmd php composer
cd "$BASIC_ROOT/backend" || exit 1
if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	rc=0
	if [ "${#php_paths[@]}" -gt 0 ]; then
		resource_gate "Breaking migrations" || exit 1
		DB=sqlite backend_php ../bin/check/breaking-migrations.php || rc=1
		paths=("${php_paths[@]/#backend\//./}")
		# Several paths need the config explicitly; intersection keeps the finder's excludes (#650).
		resource_gate "PHP format check" || exit 1
		# This check cannot rewrite files; keep mutating formatter runs on supported PHP.
		backend_php vendor/bin/php-cs-fixer fix --dry-run --diff --allow-unsupported-php-version=yes --using-cache=yes --config=.php-cs-fixer.dist.php --path-mode=intersection -- "${paths[@]}" || rc=1
		resource_gate "PHPStan" || exit 1
		APP_DEBUG=1 DB=sqlite php vendor/bin/phpstan analyse --memory-limit=1G -- "${paths[@]}" || rc=1
	fi
	if [ "${#twig_paths[@]}" -gt 0 ]; then
		paths=("${twig_paths[@]/#backend\//./}")
		resource_gate "Twig syntax" || exit 1
		DB=sqlite backend_php bin/console lint:twig -- "${paths[@]}" || rc=1
	fi
	exit "$rc"
fi
# Keep the order and arguments of composer.json's lint chain; Composer retains each tool's configuration.
backend_lint_step() {
	resource_gate "Backend $*" || return 1
	if [ "$1" = php ]; then
		shift
		DB=sqlite backend_php "$@"
	else
		DB=sqlite "$@"
	fi
}
backend_lint_step php ../bin/check/breaking-migrations.php || exit $?
backend_lint_step composer cs:check || exit $?
# In the aggregate lint process, analyse's @putenv also applies to the following stages.
export APP_DEBUG=1
backend_lint_step composer analyse || exit $?
backend_lint_step composer deptrac || exit $?
backend_lint_step php bin/console lint:yaml config --parse-tags || exit $?
backend_lint_step php bin/console lint:twig templates || exit $?
backend_lint_step php bin/console lint:container || exit $?
backend_lint_step php bin/console doctrine:schema:validate --skip-sync || exit $?
backend_lint_step composer rector:check
