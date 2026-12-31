# shellcheck shell=bash
# basic · (#2317) files outside backend/ that backend tests read. Sourced by ci-scope.sh and backend-tests-scope.sh.
# backend_source_modules <path> sets BACKEND_SOURCE_MODULES to the modules of the tests that read the path (the folder below
# backend/tests/{Unit,Integration,Functional}/), or to nothing. A pull request that changes such a file runs the backend jobs and the
# tests of these modules. bin/tests/backend-tests-scope.test.sh reads the paths out of the tests and fails when one is missing here.
# Not listed because they run the full backend suite: fixtures/, content/, docs/api/, docs/permissions.md and
# frontend/libs/project/site.ts.
backend_source_modules() {
	case "$1" in
	bin/build-out-conformance/*) BACKEND_SOURCE_MODULES='Fixtures Shared' ;;
	bin/check/schema-drift*) BACKEND_SOURCE_MODULES=Shared ;;
	design/tokens.email.json) BACKEND_SOURCE_MODULES=Mail ;;
	docker/php/media-entrypoint.sh) BACKEND_SOURCE_MODULES=Media ;;
	docs/build-out-guide.md) BACKEND_SOURCE_MODULES='Fixtures Shared' ;;
	docs/extension-points/*.md) BACKEND_SOURCE_MODULES=Shared ;;
	docs/media.md) BACKEND_SOURCE_MODULES='Blog Content' ;;
	docs/project/api/openapi.json) BACKEND_SOURCE_MODULES='Identity Site' ;;
	docs/project/permissions.md) BACKEND_SOURCE_MODULES=Identity ;;
	frontend/libs/core/contexts/customers/countries.json) BACKEND_SOURCE_MODULES=Customers ;;
	frontend/libs/core/contexts/website/api/admin/settings.ts) BACKEND_SOURCE_MODULES=Site ;;
	frontend/libs/core/i18n/*/admin.json) BACKEND_SOURCE_MODULES=Shared ;;
	frontend/libs/core/i18n/*/styleguide.json) BACKEND_SOURCE_MODULES=Site ;;
	frontend/libs/core/i18n/src/legal-slugs.ts) BACKEND_SOURCE_MODULES='Contact Site' ;;
	frontend/libs/core/testing/contact-phone-whitespace.json) BACKEND_SOURCE_MODULES=Site ;;
	frontend/libs/core/testing/document-link-titles.json) BACKEND_SOURCE_MODULES=Media ;;
	frontend/libs/core/testing/markdown-tables.json) BACKEND_SOURCE_MODULES='Blog Site' ;;
	frontend/libs/core/testing/published-page-canary.json) BACKEND_SOURCE_MODULES=Content ;;
	frontend/tools/tokens/email-rules.cases.json) BACKEND_SOURCE_MODULES=Mail ;;
	*) BACKEND_SOURCE_MODULES='' ;;
	esac
}
