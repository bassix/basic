#!/bin/bash
# Job `frontend-quality` (R-14-05, R-12-13): Biome + Prettier, ESLint, Stylelint and the token pipeline
# of the Angular workspace in frontend/, without Docker. Audit mode (`make check-audit`) runs `yarn npm audit`
# on production dependencies. `api:check` follows with the API contract.
# Subject: frontend/package.json; without it the job reports SKIP.
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/../lib/frontend.sh"
. "$(dirname "$0")/affected.sh"

if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	affected_files frontend
	[ "${#files[@]}" -gt 0 ] || exit 0
fi
frontend_ready frontend-quality || exit 0
if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	[ -d "$BASIC_ROOT/frontend/node_modules" ] || die 'frontend/node_modules is missing; install dependencies first'
	yarn_run tokens:build >/dev/null || die 'tokens:build failed'
	rc=0
	for kind in eslint biome styles prettier related; do
		affected_files "$kind"
		[ "${#files[@]}" -gt 0 ] || continue
		paths=()
		for file in "${files[@]}"; do
			case "$file" in
			frontend/*) paths+=("./${file#frontend/}") ;;
			backend/*) paths+=("../$file") ;;
			esac
		done
		case "$kind" in
		eslint) yarn_run eslint --cache --cache-location ../.cache/frontend/eslint/ -- "${paths[@]}" || rc=1 ;;
		biome) yarn_run biome format -- "${paths[@]}" || rc=1 ;;
		styles) yarn_run stylelint --cache --cache-location ../.cache/frontend/stylelint/ -- "${paths[@]}" || rc=1 ;;
		prettier) yarn_run prettier --config .prettierrc --ignore-path .prettierignore --ignore-path ../.prettierignore --check -- "${paths[@]}" || rc=1 ;;
		related) yarn_run jest --findRelatedTests --passWithNoTests --runInBand -- "${paths[@]}" || rc=1 ;;
		esac
	done
	# The colour-literal guard (and the other tool tests) otherwise fail only in CI (`#` plus digits in a comment, about 7 s).
	yarn_run test:tools || rc=1
	exit "$rc"
fi
frontend_install || die "yarn install --immutable failed"

if [ "${CHECK_MODE:-full}" = audit ]; then
	echo "== yarn npm audit (production dependencies)"
	yarn_run npm audit --environment production
	exit $?
fi

rc=0
echo "== tokens"
yarn_run tokens:build >/dev/null && yarn_run tokens:check || rc=1
echo "== format:check"
yarn_run format:check || rc=1
echo "== typecheck:e2e"
yarn_run typecheck:e2e || rc=1
echo "== typecheck:spec"
yarn_run tsc -p tsconfig.spec.json --noEmit || rc=1
echo "== lint"
yarn_run lint || rc=1
echo "== lint:styles"
yarn_run lint:styles || rc=1
exit "$rc"
