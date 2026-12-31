# Version Matrix

This file names the version, license and reason of every tool and dependency the repository relies on (principle 6 in `plan/00-way-of-working.md`, "Latest technology, fixed versions"). A dependency outside this matrix is a Product Owner decision; new rows enter via PR before the dependency is used in code, after checking the version (`composer show -a`, `yarn info`, `brew info`). Last dependency and image refresh: 2026-11-20 (#1591). `make doctor` (`bin/doctor.sh`) checks tools, capabilities and required configuration; PHP and Node requirements are in `.tool-versions`.

## Developer Machine Tools (Step 10)

| Tool | Version | License | Reason | Docs |
|---|---|---|---|---|
| Bash (macOS `/bin/bash`) | 3.2.57 | GPL-2.0-or-later (to be verified) | `bin/*.sh` runtime (scripts must run under Bash 3.2) | <https://www.gnu.org/software/bash/manual/> |
| jq | 1.7.1 | MIT | `bin/*.sh` runtime (hook JSON, Gitea API) | <https://jqlang.github.io/jq/manual/> |
| curl | 8.7.1 | curl | `bin/*.sh` runtime (Gitea API, Ollama API) | <https://curl.se/docs/> |
| git | 2.56.0 | GPL-2.0-only AND GPL-2.0-or-later AND LGPL-2.1-or-later AND BSD-3-Clause AND MIT | `bin/*.sh` runtime, version control, hooks | <https://git-scm.com/doc> |
| GNU Make | 3.81 | GPL-2.0-or-later (to be verified) | entry point `make check`, `make doctor`, `make setup` | <https://www.gnu.org/software/make/manual/> |
| gitleaks | 8.30.1 | MIT | job `secret-scan` | <https://github.com/gitleaks/gitleaks#readme> |
| markdownlint-cli2 | 0.24.0 (markdownlint 0.42.0) | MIT | job `docs-lint` (Markdown) | <https://github.com/DavidAnson/markdownlint-cli2#readme> |
| lychee | 0.24.2 | Apache-2.0 OR MIT | job `docs-lint` (links) | <https://lychee.cli.rs/> |
| tea | 0.16.0 | MIT | Gitea CLI for issues and PRs (default path, R-10-13) | <https://gitea.com/gitea/tea> |
| Codex CLI | 0.164.0 | Apache-2.0 | reviewer (`bin/ai-codex.sh`, roles `review`, `review-pr`) | <https://developers.openai.com/codex/cli> |
| Ollama | 0.40.10 | MIT | pre-review and small tasks (`bin/ai-ollama.sh`) | <https://docs.ollama.com/> |
| Model `gemma4:12b` | Exact figures read at pull time (`ollama show gemma4:12b`) | Apache-2.0 | default helper roles; [unverified reference](ai/local-llm-models.json), read by no tool | <https://ollama.com/library/gemma4> |
| Model `qwen3-coder-next:q4_K_M` | Q4_K_M (ID ca06e9e4087c, 79.7 B parameters) | Apache-2.0 (per `ollama show --license`) | opt-in `review-doc` only (R-10-08) | <https://ollama.com/library/qwen3-coder-next> |
| Model `x/z-image-turbo` | Ollama image model (12 GB) | to be verified (`ollama show` does not support image models) | `bin/ai-images` renderer (#946) | <https://ollama.com/x/z-image-turbo> |
| CrewAI | 1.15 in `.cache/crewai/.venv`, Python 3.13 | MIT | `bin/ai-crew.py` single-agent crew (#946); ignored by Git, telemetry off | <https://docs.crewai.com/> |
| Claude Code | 2.1.310 | proprietary (Anthropic Commercial Terms of Service) | main agent of the implementation | <https://code.claude.com/docs/en/overview> |
| Graphify (`graphifyy`, optional developer tool, #508) | 0.9.102 | Apache-2.0 (PyPI package metadata) | local AST navigation for all agent roles, isolated under `.cache/graphify/`; no runtime dependency | <https://pypi.org/project/graphifyy/0.9.102/> |
| Python (agent and repository tooling) | >=3.10; verified with 3.12.16 and 3.13.18 | PSF-2.0 | required for Codex worktree locking, `make status`, mailbox account registration and their self-tests; Graphify uses an isolated interpreter | <https://docs.python.org/3/license.html> |
| uv (Graphify setup only) | 0.13.5 verified | MIT OR Apache-2.0 | installs the pinned optional tool into the current checkout | <https://docs.astral.sh/uv/> |
| PHP | 8.5.12 (requirement 8.5) | PHP-3.01 AND Zend-2.0 AND others (full list: `brew info --json=v2 php`) | backend development without Docker, extensions per R-10-20 | <https://www.php.net/manual/en/> |
| Composer | 2.10.3 | MIT | PHP dependencies | <https://getcomposer.org/doc/> |
| Node.js | 24 per requirement (Homebrew `node@24`: 24.22.1); installed on this machine: 26.12.1, `make doctor` reports the deviation | MIT | frontend toolchain | <https://nodejs.org/docs/latest-v24.x/api/> |
| Corepack | 0.36.0 on the host; bundled with the pinned Node 24 image | MIT | selects the frontend package manager from `packageManager` | <https://github.com/nodejs/corepack> |
| Yarn | 4.18.0 (`packageManager` in the frontend skeleton) | BSD-2-Clause | immutable installs from `yarn.lock`, `nodeLinker: node-modules` | <https://yarnpkg.com/> |
| Symfony CLI | 5.22.2 | AGPL-3.0 | local server and console in development | <https://symfony.com/doc/current/setup/symfony_server.html> |
| vips | 8.18.7 | LGPL-2.1-or-later | image conversion (formats webp, jpeg, png, svg) | <https://www.libvips.org/API/current/> |
| FFmpeg and ffprobe | 9.0.2 | GPL-3.0-or-later | video conversion (encoders `libx264`, `aac`) | <https://ffmpeg.org/documentation.html> |
| `@lhci/cli` (via `npx`, not in `package.json`) | 0.15.1 | Apache-2.0 | Lighthouse evidence of R-21-31 (performance, accessibility, best practices, SEO against the SSR build); version and license checked with `npm view @lhci/cli@0.15.1 version license` on 2026-10-26 | <https://github.com/GoogleChrome/lighthouse-ci#readme> |

Runtime dependencies of the `bin/` scripts are jq, curl and git; install Python >=3.10 before using Codex locking, `make status` or mailbox account registration. Graphify additionally uses Python in an isolated environment (uv only for Graphify setup). The other entries are tooling dependencies. Licenses come from `brew info --json=v2 <formula>`, the repository of the tool or `ollama show --license`; "to be verified" marks entries a command on this machine could not confirm.

## Backend (Step 11)

Versions as locked in `backend/composer.lock` (Symfony 8.1.15 closes the 68 advisories of 2026-12-16, #2321 (8.1.11 closed the 21 of 2026-11-04, #533); PHPUnit 13.4.6 needs code-coverage 14.5; PHPStan 2.3.5 needs Rector 2.8.4 and PHPDoc Parser 2.4.1). Not yet added: `league/flysystem-bundle`, `enshrined/svg-sanitize`, `roave/security-advisories`, `symfony/maker-bundle` (added when a step needs them).

| Package | Version | License | Reason | Docs |
|---|---|---|---|---|
| symfony/framework-bundle (Symfony skeleton) | 8.1.15 (created from `symfony/skeleton` 8.1.*) | MIT | application framework, kernel, routing | <https://symfony.com/doc/8.1/index.html> |
| api-platform/symfony, api-platform/doctrine-orm | 4.4.13 | MIT | JSON API resources and state providers (4.4 per R-11-01; 5.0 exists and is not used) | <https://api-platform.com/docs/4.4/> |
| doctrine/orm | 3.7.6 | MIT | persistence with XML mapping (ADR-0001) | <https://www.doctrine-project.org/projects/doctrine-orm/en/3.7/> |
| doctrine/doctrine-bundle | 3.3.4 | MIT | Doctrine integration, `DATABASE_URL` | <https://symfony.com/bundles/DoctrineBundle/current/index.html> |
| doctrine/doctrine-migrations-bundle | 4.0.1 | MIT | migrations per engine | <https://symfony.com/bundles/DoctrineMigrationsBundle/current/index.html> |
| symfony/uid | 8.1.14 | MIT | UUID v7 identifiers | <https://symfony.com/doc/8.1/components/uid.html> |
| symfony/validator, symfony/serializer, symfony/property-access, symfony/property-info | 8.1.15 | MIT | required by API Platform | <https://symfony.com/doc/8.1/index.html> |
| symfony/monolog-bundle | 4.1.0 | MIT | logging (health check failure cause stays in the log) | <https://symfony.com/doc/8.1/logging.html> |
| nelmio/cors-bundle | 2.6.1 | MIT | CORS for the SPA origins | <https://symfony.com/bundles/NelmioCorsBundle/current/index.html> |
| symfony/twig-bundle | 8.1.14 | MIT | Twig integration; loader paths `templates/project` before `templates/core` (R-11-07); mail templates from step 31 | <https://symfony.com/doc/8.1/templates.html> |
| symfony/security-bundle | 8.1.15 | MIT | security system; only a stateless placeholder firewall until the Identity step | <https://symfony.com/doc/8.1/security.html> |
| symfony/rate-limiter | 8.1.14 | MIT | rate limits for contact, login and comment endpoints (R-95-39); no limiter defined yet | <https://symfony.com/doc/8.1/rate_limiter.html> |
| symfony/lock | 8.1.14 | MIT | exclusive locks for jobs and uniqueness checks (`LOCK_DSN`, default `flock`); no consumer yet | <https://symfony.com/doc/8.1/lock.html> |
| symfony/html-sanitizer | 8.1.15 | MIT | allowlist sanitizing of user-supplied HTML (comments, rich text); no sanitizer configured yet | <https://symfony.com/doc/8.1/html_sanitizer.html> |
| league/commonmark | 2.12.1 | BSD-3-Clause | Markdown to HTML for legal and news content | <https://commonmark.thephpleague.com/2.x/> |
| symfony/mailer | 8.1.15 | MIT | mail sending through `MAILER_DSN` (smtp4dev in dev and staging); address roles and validation in `MailConfiguration`, `app:mail:check` (R-95-50, R-95-54) | <https://symfony.com/doc/8.1/mailer.html> |
| symfony/messenger | 8.1.15 | MIT | queue of the worker container: transports `async` and `failed`, 3 retries (R-31-01, R-95-51) | <https://symfony.com/doc/8.1/messenger.html> |
| symfony/doctrine-messenger | 8.1.15 | MIT | Doctrine transport `doctrine://default` on the application connection; table `messenger_messages` via `messenger:setup-transports` (R-13-07) | <https://symfony.com/doc/8.1/messenger.html#doctrine-transport> |
| symfony/scheduler | 8.1.15 | MIT | recurring tasks (`ScheduleProvider`, transport `scheduler_default`, stateful and locked); spam cleanup from R-31-05 | <https://symfony.com/doc/8.1/scheduler.html> |
| symfony/http-client, symfony/http-client-contracts | 8.1.15, 3.8.1 | MIT | runtime dependency since the own password change (#305, decision 2026-10-29 in #299): HTTP client of the leaked-password check (Have I Been Pwned range API with k-anonymity, scoped client `leaked_passwords.client`, R-95-31); also used by `ApiTestCase` | <https://symfony.com/doc/8.1/http_client.html> |
| ddeboer/imap | 1.23.0 | MIT | typed IMAP access for Sent filing and bounded contact-reply import; approved in plan33 (2026-10-24); requires the pinned ext-imap in the PHP image | <https://github.com/ddeboer/imap> |
| symfony/mime, symfony/event-dispatcher | 8.1.15, 8.1.5 | MIT | transitive runtime dependencies of Mailer and Messenger (message composition, events) | <https://symfony.com/doc/8.1/components/mime.html> |
| dflydev/dot-access-data, league/config, league/uri, league/uri-interfaces, nette/schema, nette/utils, psr/clock, psr/http-factory, psr/http-message (as locked; nette/* are offered under BSD-3-Clause or GPL, BSD-3-Clause applies) | as locked in `backend/composer.lock` | MIT, BSD-3-Clause | transitive runtime dependencies of league/commonmark | <https://commonmark.thephpleague.com/2.x/> |
| symfony/clock, symfony/security-http, symfony/security-csrf, symfony/twig-bridge, twig/twig | 8.1.x, Twig 3.32.1 | MIT, BSD-3-Clause | transitive runtime dependencies of the Twig, Security and RateLimiter packages | <https://twig.symfony.com/doc/3.x/> |
| phpunit/phpunit (dev) | 13.4.6 | BSD-3-Clause | tests | <https://docs.phpunit.de/en/13.4/> |
| brianium/paratest (dev) | 7.27.5 | MIT | parallel test workers for the full SQLite run (`composer test:parallel`, one SQLite database per worker through `TEST_TOKEN` in `tests/bootstrap.php`); PO decision #1057; transitive: jean85/pretty-package-versions 2.1.1 (MIT) | <https://github.com/paratestphp/paratest#readme> |
| symfony/browser-kit, symfony/css-selector (dev) | 8.1.15, 8.1.14 | MIT | `ApiTestCase` of API Platform (lives in `api-platform/symfony`, no extra package) | <https://api-platform.com/docs/4.4/core/testing/> |
| zenstruck/foundry (dev) | 2.14.1 | MIT | test data factories with a fixed Faker seed (`FOUNDRY_FAKER_SEED`) | <https://symfony.com/bundles/ZenstruckFoundryBundle/current/index.html> |
| dama/doctrine-test-bundle (dev) | 8.7.0 | MIT | rolls back the database transaction after every test | <https://github.com/dmaicher/doctrine-test-bundle#readme> |
| deptrac/deptrac (dev) | 4.7.2 | MIT | Core/Project and context layer rules (`composer deptrac`); successor of the abandoned `qossmic/deptrac` | <https://github.com/deptrac/deptrac#readme> |
| fakerphp/faker, zenstruck/assert, jetbrains/phpstorm-stubs, phpdocumentor/graphviz, phpdocumentor/reflection-common, phpdocumentor/type-resolver, phpstan/phpdoc-parser (dev) | as locked in `backend/composer.lock` | MIT, Apache-2.0 | transitive dependencies of Foundry (Faker, assertions) and Deptrac (stubs, PHPDoc parsing) | <https://fakerphp.github.io/> |
| clue/ndjson-react, composer/pcre, composer/xdebug-handler, ergebnis/agent-detector, evenement/evenement, fidry/cpu-core-counter, react/* (cache, child-process, dns, event-loop, promise, socket, stream), symfony/options-resolver, symfony/process (dev) | as locked in `backend/composer.lock` | MIT | transitive runtime dependencies of PHP-CS-Fixer (parallel workers, option validation, Xdebug handling) | <https://cs.symfony.com/doc/> |
| friendsofphp/php-cs-fixer (dev) | 3.95.27 | MIT | PHP style checks and automatic fixes | <https://cs.symfony.com/doc/> |
| phpstan/extension-installer (dev) | 1.4.3 | MIT | register PHPStan extensions automatically | <https://github.com/phpstan/extension-installer#readme> |
| phpstan/phpstan (dev) | 2.3.5 | MIT | level 8 static analysis | <https://phpstan.org/user-guide/getting-started> |
| phpstan/phpstan-deprecation-rules (dev) | 2.0.5 | MIT | reject deprecated API usage | <https://github.com/phpstan/phpstan-deprecation-rules#readme> |
| phpstan/phpstan-doctrine (dev) | 2.0.29 | MIT | Doctrine metadata and query analysis | <https://github.com/phpstan/phpstan-doctrine#readme> |
| phpstan/phpstan-strict-rules (dev) | 2.1.1 | MIT | strict type and control-flow rules | <https://github.com/phpstan/phpstan-strict-rules#readme> |
| phpstan/phpstan-symfony (dev) | 2.1.1 | MIT | Symfony container and service analysis | <https://github.com/phpstan/phpstan-symfony#readme> |
| rector/rector (dev) | 2.8.4 | MIT | PHP 8.5 and code quality refactoring checks and fixes | <https://getrector.com/documentation> |

## Frontend (Step 12)

Versions are the ones resolved in `frontend/yarn.lock` (ranges in `frontend/package.json`); Yarn 4.18.0 comes from Corepack (`packageManager`), never npm. New packages are added to this table in the same PR; `openapi-typescript` is not used (hand-written API types with a contract test, R-12-10, #299).

| Package | Version | License | Reason | Docs |
|---|---|---|---|---|
| `@playwright/test` (dev) | 1.63.0 (`~1.63.0`) | Apache-2.0 | Chromium browser smoke tests for hydration, language selection and API proxy | <https://playwright.dev/docs/intro> |
| `playwright`, `playwright-core` (dev, transitive) | 1.63.0 | Apache-2.0 | Browser runner and automation required by `@playwright/test` | <https://playwright.dev/docs/browsers> |
| `mcr.microsoft.com/playwright` image (tooling, not a package) | `v1.63.0-noble` (the version of `@playwright/test` in `frontend/yarn.lock`), pinned by the digest `sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27` (multi-architecture manifest: amd64 in CI, arm64 on Apple silicon; Ubuntu 24.04, Node 24.20.0, Chromium 1243) | Apache-2.0 (Playwright), Ubuntu licenses | the one place where style guide screenshots are taken and compared, locally (`make e2e-visual`, Docker) and in the CI job `visual`; never a native browser (#391); update the tag, the digest in `bin/e2e-visual.sh`, `.gitea/workflows/ci.yml` and this row together with `@playwright/test` | <https://playwright.dev/docs/docker> |
| `@axe-core/playwright` (dev) | 4.13.0 (`~4.13.0`) | MPL-2.0 | accessibility scan in the e2e suite (`frontend/e2e/helpers/axe.ts`); dev only, test dependency, not shipped, see [quality deviations](quality-tooling.md#axe-core-mpl-20-as-a-test-dependency-package-specific-exception-93-185) | <https://github.com/dequelabs/axe-core-npm/tree/develop/packages/playwright> |
| `axe-core` (dev, transitive) | 4.13.0 | MPL-2.0 | rule engine of `@axe-core/playwright`; dev only, test dependency, not shipped, see [quality deviations](quality-tooling.md#axe-core-mpl-20-as-a-test-dependency-package-specific-exception-93-185) | <https://www.deque.com/axe/core-documentation/> |
| Yarn (Corepack) | 4.18.0 | BSD-2-Clause | package manager, `nodeLinker: node-modules`, `yarn install --immutable` | <https://yarnpkg.com/> |
| `@angular/*` (core, common, compiler, forms, platform-browser, platform-server, router) | 22.2.7 | MIT | application framework (standalone, OnPush, signals, zoneless) | <https://angular.dev/> |
| `@angular/ssr` | 22.2.8 | MIT | server-side rendering, `AngularNodeAppEngine`, allowed hosts | <https://angular.dev/guide/ssr> |
| `@angular/build`, `@angular/cli`, `@angular/compiler-cli` | 22.2.8 (build/CLI), 22.2.7 (compiler) | MIT | build (`application` builder with SSR), CLI | <https://angular.dev/tools/cli> |
| TypeScript | 6.0.3 | Apache-2.0 | language, `strict` configuration | <https://www.typescriptlang.org/docs/> |
| RxJS, tslib | 7.8.2, 2.8.1 | Apache-2.0, 0BSD | Angular peer dependencies | <https://rxjs.dev/> |
| `@jsverse/transloco` | 8.4.0 | MIT | i18n, seven languages, namespaces `core` and `project` | <https://jsverse.gitbook.io/transloco> |
| Express (`@types/express`) | 5.3.0 (5.0.6) | MIT | SSR server (static files, language redirect, Angular handler) | <https://expressjs.com/> |
| Tailwind CSS, `@tailwindcss/postcss` | 4.3.4 | MIT | utilities exclusively via `@apply` from the generated tokens | <https://tailwindcss.com/docs> |
| Jost (committed subset, not an npm package) | 3.7 (`indestructible-type/Jost` commit `35f141c`, source and output checksums in `docs/fonts.md`) | OFL-1.1 | self-hosted variable text font, the brand typeface (Futura-style geometric sans; Latin and Latin Extended, one WOFF2 file) | <https://github.com/indestructible-type/Jost> |
| `@fontsource-variable/jetbrains-mono` | 5.3.0 | OFL-1.1 | self-hosted variable code font (Latin and Latin Extended) | <https://fontsource.org/fonts/jetbrains-mono> |
| `highlight.js` | 11.11.1 (exact) | BSD-3-Clause | lazy rich-text syntax highlighting during SSR and in the browser; core with ten languages, class-based output (PO approval, issue 1569) | <https://highlightjs.org/> |
| PostCSS | 8.5.32 | MIT | Tailwind plugin host (`.postcssrc.json`) | <https://postcss.org/> |
| Jest, `jest-environment-jsdom` | 30.5.2 | MIT | unit tests (`yarn test`) | <https://jestjs.io/docs/getting-started> |
| `jest-preset-angular` | 17.0.3 | MIT | Angular transform and zoneless test environment for Jest | <https://thymikee.github.io/jest-preset-angular/> |
| ESLint, `@eslint/js` | 9.39.5 | MIT | linting (ESLint 10 from the plan is not yet supported by angular-eslint 22) | <https://eslint.org/docs/latest/> |
| `typescript-eslint` | 8.72.1 | MIT | typed lint rules | <https://typescript-eslint.io/> |
| `angular-eslint` | 22.6.0 | MIT | Angular and template (accessibility) lint rules | <https://github.com/angular-eslint/angular-eslint> |
| `@stylistic/eslint-plugin`, `eslint-plugin-import` | 5.10.0, 2.32.0 | MIT | statement spacing, import order | <https://eslint.style/> |
| Biome | 2.5.15 | MIT OR Apache-2.0 | TypeScript and [frontend Node.js tooling](code-style-mjs.md) formatter (linter off) | <https://biomejs.dev/> |
| Prettier | 3.9.10 | MIT | formatter for HTML, SCSS, JSON | <https://prettier.io/docs/> |
| `@destination/prettier-plugin-twig` | 3.1.0 | MIT | development-only HTML Twig parser for the existing Prettier commands (#1655); native Twig still compiles all templates | <https://github.com/wearedestination/prettier-plugin-twig> |
| Stylelint | 17.16.0 | MIT | SCSS linting, token colors, no `!important`, component `@apply` only | <https://stylelint.io/user-guide/> |
| `stylelint-config-standard` | 40.0.0 | MIT | standard CSS rules | <https://github.com/stylelint/stylelint-config-standard> |
| `stylelint-config-standard-scss` | 17.0.0 | MIT | standard SCSS rules | <https://github.com/stylelint-scss/stylelint-config-standard-scss> |
| `stylelint-scss` | 7.3.0 | MIT | SCSS and Tailwind at-rule validation | <https://github.com/stylelint-scss/stylelint-scss> |
| `@types/jest`, `@types/node` | 30.0.0, 22.20.5 | MIT | type definitions | <https://github.com/DefinitelyTyped/DefinitelyTyped> |
| `ajv` | 8.20.0 | MIT | JSON Schema draft 2020-12 validation of `design/tokens.json` and `design/contrast-pairs.json` (`yarn tokens:check`); version 8.20.0 was already locked in `yarn.lock` by other tooling (ESLint keeps its own ajv 6) | <https://ajv.js.org/> |
| `@angular/material`, `@angular/cdk` | 22.2.7 | MIT | Angular Material 22 for the public app (R-12-04): system variables `--mat-sys-*` come from the generated `--bx-*` tokens, components follow with the packages that use them | <https://material.angular.dev/> |
| `sass` | 1.104.1 | MIT | Dart Sass, already installed through `@angular/build`; now a direct devDependency because the Jest role comparison compiles the generated `material-theme.scss` | <https://sass-lang.com/documentation/> |
| `@material/material-color-utilities` | 0.3.0 | Apache-2.0 | HCT tonal palettes (`TonalPalette`) for the token pipeline and `resolveTokens` (R-93-02, R-93-07); no bundler, the generator is plain Node, so 0.3.x is pinned: 0.4.0 ships extensionless ESM imports that Node cannot load | <https://github.com/material-foundation/material-color-utilities/tree/main/typescript> |
| Material Symbols Rounded, weight 300 (SVG paths copied from `@material-symbols/svg-300`, not installed) | 0.48.1 | Apache-2.0 | icons of the components (R-23-33): eleven paths as inline SVG in `libs/core/components/icon/icons.ts`, no font file, no request; the version was checked with `corepack yarn npm info @material-symbols/svg-300` on 2026-10-26 and is the registry latest; the full font package (`@material-symbols/font-300`) was rejected because its Rounded variable font is 636 KB (woff2, measured) for eleven icons that take 7 KB as paths | <https://marella.github.io/material-symbols/demo/> |

Chromium is a separate browser download: `corepack yarn playwright install chromium` (CI: `--with-deps chromium`), pinned by Playwright 1.63.0. `@axe-core/playwright` is pinned to 4.13.0 because 4.14.0 was younger than 14 days when added (#93); both axe packages are MPL-2.0 and dev-only (see the quality-tooling exception).

## Images (Step 13)

Resolved from Docker Hub with `docker buildx imagetools inspect`; digests refer to multi-platform indexes. All rows were refreshed on 2026-11-20 (#1591: PHP 8.5.13, Node 24.22.3, nginx 1.30.7, PostgreSQL 17.12, Caddy 2.11.9); adminer, smtp4dev, Composer and Playwright did not change. Refresh the tag, digest and this table together.

| Image tag | Resolved version | Index digest |
| --- | --- | --- |
| `php:8.5-fpm-alpine` | 8.5.13 | `sha256:51414d5291758fe27f58a64c7e8a078465d32cc7dcef7bda803f5b36019802e0` |
| `node:24-alpine` | 24.22.3 | `sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5` |
| `caddy:2-alpine` | 2.11.9 (Apache-2.0) | `sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0` |
| `nginx:stable-alpine` | 1.30.7 | `sha256:caf4e1e032a20f9c3c5e28fc7f25ffd768ad8677b4975c54193075997b3a97e3` |
| `composer:2` | 2.10.3 | `sha256:b6dcd72ca98fa19d0e5b8476de179859704891fad06dd9e0b96833d4c430a5fc` |
| `mariadb:11.4.13` | 11.4.13 | `sha256:a8992b5e5404d11e03c54a31d0c1bdea3fd116d283aa6d1a627551f29045309b` |
| `postgres:17` | 17.12 | `sha256:b60e90042aa6b8dbecd58e224b3e36114dbf8ad754465264c2476ad58a86e45c` |
| `rnwood/smtp4dev:3.15.0` | 3.15.0 | `sha256:25c434c1900a9c5b61e17ead0a774d9e81b80554d05cf64719d69e5ea8c66537` |
| `python:3.13-alpine` (supervisor service, #1885; Python standard library only) | 3.13.18 | `sha256:9ef1a599f863231c3d91e941389bfdc4a2d6070557243d54df1a4e57015b960e` |
| `adminer:6.1.2` | 6.1.2 | `sha256:251295c1cd51d3889f1c42ffa4864b24eeab51f0caf395cfe5bf4726c5ec9a2a` |
| `phpmyadmin:5.2.3` | 5.2.3 | `sha256:7d0b1d9826aa1345a4cab1feded7b19b5f8b1d90579b3180fbc1353157e35c7b` |

`PG_IMAGE_TAG=17` remains in `.env.dist`; the PostgreSQL service appends its resolved digest. Refresh the tag, digest and this table together. PECL IMAP is pinned to `1.0.3`; GD is compiled with WebP and AVIF. PHP already provides PDO SQLite, sodium and OPcache.

## PHP runtime backup tools (#739)

PO dependency decision: #739 comment22231. Verified with `apk policy` in the pinned PHP image (Alpine 3.24.4) on 2026-11-20; client majors match MariaDB 11 and PostgreSQL 17. Only these tools are added; no Docker socket or network diagnostic tools.

| Alpine package | Pinned version | License | Purpose |
| --- | --- | --- | --- |
| `mariadb-client` | `11.8.10-r0` | GPL-2.0-only | MariaDB 11 database dump and metadata |
| `postgresql17-client` | `17.12-r0` | PostgreSQL | PostgreSQL 17 dump, metadata and archive validation |
| `bash` | `5.3.9-r1` | GPL-3.0-or-later | Existing shared backup script |
| `jq` | `1.8.2-r0` | MIT | Existing archive manifest and verification |

Package source: [Alpine 3.24 main](https://dl-cdn.alpinelinux.org/alpine/v3.24/main/). Host and runtime use the same archive, verification, media lock and retention code.

## CI images and downloads (issue #25)

CI uses the PostgreSQL 17 digest above. Node 24.22.2 tarballs for PHP job containers are verified against `https://nodejs.org/dist/v24.22.2/SHASUMS256.txt`, as are the Composer 2.10.3 PHAR, the Lychee 0.24.2 static musl archives and the gitleaks 8.30.1 tarballs; architecture-specific hashes live in `.gitea/scripts/setup-{node,docs,gitleaks,jq}.sh`.

| Image tag | Index digest |
|---|---|
| `php:8.5-cli` | `sha256:9236fd373d3bcda0659cf94838a744bd79791419292958963f8c6b34a0071554` |
| `node:24` | `sha256:e7add2a490bb17d97b485b8641bd88455fff7839ade0f5eba493c3508124d413` |
| `mariadb:11.4` | `sha256:250e1609e93c0e6aecf64bfbab2d84d5e89d2481540fe77447ff6c855c3b1873` |
| `zricethezav/gitleaks:v8.30.1` | `sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f` |

| CI download/action | Version | License | Verification / use |
|---|---|---|---|
| CI job image `<registry>/bassix/basic-ci` (`docker/ci/Dockerfile`, #1067) | tag = content hash of the Dockerfile and the `setup-*.sh` scripts it runs (`bin/ci-image.sh ref`); based on the `php:8.5-cli` digest above | PHP-3.01 AND Zend-2.0 AND others (image layers: Debian trixie, MIT/GPL mix) | one prebuilt job image for the PR pipeline: PHP 8.5 with the extensions of `setup-php.sh`, Composer 2.10.3, Node 24.22.2 with Yarn 4.18.0 (Corepack), git, jq 1.7.1, gitleaks 8.30.1, Lychee 0.24.2, markdownlint-cli2 0.24.0, make, python3, openssl, tzdata and the Chromium system libraries of Playwright 1.63.0 (no browsers); built on the runner hosts by the Product Owner (`docs/ci.md`, "Job image") |
| Gate CI image `<registry>/bassix/basic-ci-gate` (`docker/ci/gate/Dockerfile`, #1659) | tag = hash of its recipe, current content-addressed base reference (`bin/ci-image.sh ref`) and Playwright lockfile version (`bin/ci-image.sh gate-ref`) | same base licenses plus Apache-2.0 (Playwright) and Chromium licenses | dormant dedicated image; Playwright 1.63.0 installs matching Chromium and system libraries at `/opt/basic-gate/browsers`; ordinary job images remain unchanged; no CI job uses this image yet |
| markdownlint-cli2 (global npm package in the CI job image) | 0.24.0 | MIT | `docker/ci/Dockerfile`; the stock containers fetch it through `yarn dlx` in `.gitea/scripts/setup-docs.sh`. |
| jq release binary | 1.7.1 | MIT | `.gitea/scripts/setup-jq.sh`; amd64/arm64 SHA-256 verified against the official jq-1.7.1 `sha256sum.txt`; replaces bookworm jq 1.6 for redaction tests. |
| Lychee static musl archives | 0.24.2 | Apache-2.0 OR MIT | `.gitea/scripts/setup-docs.sh`; x86_64/aarch64 downloads SHA-256 verified, compatible with the job image's glibc. |
| `actions/cache` | v4.3.0 | MIT | Pinned to `0057852bfaa89a56745cba8c7296529d2fc39830`, verified with `git ls-remote` against `refs/tags/v4.3.0`; Composer/Yarn archives only. |
| `actions/upload-artifact` | v3.2.1 | MIT | Pinned to `ff15f0306b3f739f7b6fd43fb5d26cd321bd4de5` (version tag `refs/tags/v3.2.1`); E2E blob and HTML reports only, seven-day retention (PO decision #754). |
| `actions/download-artifact` | v3.0.2 | MIT | Pinned to `9bc31d5ccc31df68ecc42ccf4149144866c47d8a` (version tag `refs/tags/v3.0.2`); merge E2E shard blobs on Gitea (v4 artifacts rejected by the GHES check; PO decision #754). |
