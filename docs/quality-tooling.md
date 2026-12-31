# Quality tooling

This document records the configuration, thresholds and deliberate choices of the quality tools of `backend/` and `frontend/`, and the licence exception for axe-core. The complete PHP-CS-Fixer rule set and PHPStan level 8 are in force, without a baseline or ignored errors.

## Backend

| File | Purpose and deliberate choices |
| --- | --- |
| `backend/.php-cs-fixer.dist.php` | PER-CS2x0 + Symfony + `strict_param`, risky rules allowed; English comments; `config/bundles.php` excluded (Flex rewrites it unaligned); cache under `var/` |
| `backend/phpstan.dist.neon` | Level 8, `phpVersion: 80500`; strict, Doctrine, Symfony and deprecation extensions; covers `src` and `tests`; caches in `var/cache/phpstan` |
| `backend/tests/object-manager.php` | PHPStan `objectManagerLoader`: boots the kernel in the test environment (`.env.test` selects SQLite), so no database server is needed |
| `backend/phpunit.dist.xml` | Defect ordering, strict flags and deprecation triggers on, `failOnEmptyTestSuite`, `failOnSkipped`, `failOnIncomplete`, `memory_limit: 512M` (develop pipelines 5310 and 5318 ended the serial Functional suite at 374 MB on MariaDB and 369 MB on PostgreSQL for 1,855 tests; issue 1968 adds 73 tests, reaching 1,928, and exhausts the previous limit through ordinary retained class/container growth), `KERNEL_CLASS`; suites Unit, Integration, Functional, Architecture; Foundry and DAMA extensions with a fixed `FOUNDRY_FAKER_SEED`; cache `var/phpunit`; no coverage report by default (no pcov/Xdebug needed) |
| `backend/rector.php` | `withPhpSets()` reads PHP 8.5 from Composer; kernel skipped; cache in `var/cache/rector` |
| `backend/deptrac.yaml` | `deptrac/deptrac` ^4.7 (the `qossmic/deptrac` package is abandoned); layers matched by class-name regex per context and architecture layer plus `Project`; Presentation uses only Application, Shared is the shared kernel; Core layers never list `Project`, `Project` lists every Core layer |
| `backend/composer.json` | Dev packages and scripts |

- Composer scripts: `lint` runs PHP-CS-Fixer, PHPStan, YAML/container/mapping validation, Deptrac (`--no-progress`) and Rector; `fix` runs both real fixers; `check` stacks `@lint` and `@test`. `composer analyse` warms the test container (and sets `APP_DEBUG=1`) before PHPStan, because Symfony analysis reads `var/cache/test/App_KernelTestDebugContainer.xml`.
- The check wrappers set `DB=sqlite` and delegate to Composer. `test:compat` runs the Integration and Functional suites with `TEST_REQUIRE_SERVER_DATABASE=1`; `tests/bootstrap.php` then refuses SQLite and takes the engine from `DB=mariadb|postgres` and `DATABASE_URL`. PHPUnit runs the selected engine's migrations before DAMA transaction rollback; creating the database is the caller's job.
- `CoreIndependenceTest` (no `App\Project` reference in `src/Core`) is a fast guard next to Deptrac, not a replacement.
- Monolog in `test` uses the in-memory `TestHandler`. The redaction processor treats exception messages as sensitive: Throwables in context become a summary (class, code, file basename, line), their messages are removed from the record message, other objects are reduced to their class name.
- The Problem-JSON listener answers requests under `/api` that API Platform did not handle (priority -100) with `type: about:blank`, the HTTP status text as `title` and a fixed generic `detail`; exception texts, traces and paths never appear in any environment. It precedes API Platform's error listener, including in debug mode.
- API Platform metadata paths are restricted to the existing presentation directories; a new context must register its presentation path. Automatic ETags are off; `Shared/Presentation/Api/EtagListener` adds the validator (xxh3 of the body) and answers 304 only for operations declaring `cacheHeaders: ['etag' => true]` (it also restores the `no-cache` directive API Platform skips).
- Security packages (RateLimiter, Lock, HtmlSanitizer, CommonMark) rely on framework defaults; `LOCK_DSN=flock` is the default. Twig `paths` list `templates/project` before `templates/core`.
- `HealthTest` asserts that the engine selected with `DB` equals the Doctrine platform, so it runs under `test:compat`.

## Frontend

Add a tool test as `frontend/tools/<name>.test.mjs` or in a subdirectory. `test:tools` discovers these files automatically. Names starting with `ssr-` belong to the separate SSR tests.

Scripts run in `frontend/` through Corepack (Yarn 4.18.0 from `packageManager`): `corepack yarn lint`, `lint:styles`, `format:check`, `check` (formatting, ESLint, Stylelint, Jest). `make frontend-lint`, `frontend-format`, `frontend-test` and `frontend-check` delegate through `bin/frontend.sh`; `make check` also runs the production build and SSR smoke test.

- Jest 30 with `jest-preset-angular`, one workspace project, no Spectator, no coverage ratchet.
- ESLint stays on 9.39.5 (angular-eslint 22 does not support 10). Biome formats TypeScript and the [frontend's linted Node.js tools and configuration](code-style-mjs.md) with its linter disabled. Prettier formats HTML, SCSS, JSON and Markdown. Angular templates under `libs/` and application `app/` folders explicitly select the Angular parser; plain HTML entry documents keep their HTML parser. The existing `format:check` enforces this distinction. Typed recommended/stylistic rules, explicit returns, member access and import order are enforced; no `typedef`, statement-padding or competing stylistic rules.
- Angular selectors use the prefix `bx`; files and classes omit `.component` and type suffixes.
- Import boundaries cover Core → Project and Public ↔ Admin for static and dynamic `import()`. Hand-written `/api` literals are rejected outside `libs/core/api-client/**` (specs exempt). Browser globals are banned in shared SSR code (server entries and specs exempt).
- Admin API mutations pass through `adminMutation` in `admin-save-failure.ts`. Draft writes capture the shared recovery before feature error handlers run; bulk, upload and command workflows explicitly retain their existing outcome UI. `frontend/tools/admin-mutation-guard.test.mjs` follows typed API implementations, abstract contracts and request adapters across every admin feature, rejects unwrapped writes and rejects the outcome policy for ordinary Save calls. It runs in `test:tools`; checking for a helper name elsewhere in a file is insufficient.
- A compact in-repository rule (`frontend/eslint.config.mjs`) rejects Tailwind utilities with a Tailwind value in static `class` attributes; semantic names such as `text-lead` pass. It is a heuristic and dynamic bindings are not covered.
- Stylelint (`frontend/.stylelintrc.json`): generated `libs/project/basics-generated/**` is ignored, SCSS recognizes Tailwind at-rules, and all declarations (custom properties included) are banned in component SCSS (`apps/*/src/**/*.scss`, `libs/**/*.scss`) except `libs/core/basics/**` and the global stylesheets. `bin/tests/no-arbitrary-apply.sh` (R-93-03) runs in `yarn lint:styles`: bracket values and parenthesis literals in `@apply` are errors. Parentheses may reference a token custom property, including typed references (`text-(length:--bx-type-headline-1-size)`) and local layout properties derived from tokens. Hex colours are blocked by Stylelint `color-no-hex` and a scan in `tools/tokens/build.test.mjs`.

### Token pipeline

- `resolveTokens` and the contrast correction live in `frontend/libs/core/basics/` as TypeScript with erasable syntax and `.ts` import extensions, so Node (type stripping, >= 24) runs the generator on the files Jest tests and the app bundles. A nested `package.json` (`"type": "module"`) marks the folder ESM; `allowImportingTsExtensions` is set in `tsconfig.spec.json` and `apps/public/tsconfig.app.json` (with `noEmit`).
- `@material/material-color-utilities` is pinned to 0.3.x: 0.4.0 ships extensionless ESM imports Node cannot resolve.
- Generator, writers and report are `.mjs` modules in `frontend/tools/tokens/`; the Tailwind contract test runs under `node:test` in `yarn test:tools`.
- `tokens.css` carries all 909 palette variables (9 palettes, tones 0 to 100), about 9.8 kB gzip; reduce to the tones used by roles if the budget requires it.

### Material theme and light/dark

- `tokens:build` writes the gitignored `material-theme.scss`. `mat.theme()` is called for density only (no `color`/`typography`), and `mat.theme-overrides()` maps every colour, type, elevation and corner variable to a `--bx-*` variable. The four state-layer opacities keep Material's values; `--mat-sys-neutral10` and `--mat-sys-neutral-variant20` point at palette variables. A Jest test compiles a reference `mat.theme()` and fails when Material adds a variable the generated file lacks.
- Material's fifteen type roles map to the eleven display styles; elevation levels 0 to 5 to the four shadow tokens; corner steps to the radii `none`, `sm`, `md`, `lg`, `full`. The twelve fixed roles (`primary-fixed` family) and `surface-tint` are tokens in `design/tokens.json`, identical in light and dark, covered by six contrast pairs.
- `styles.scss` loads the generated file with `meta.load-css()` (a `@use` would move the layer order behind Material).
- The server writes the theme into `<style id="bx-theme">`: the active theme only and the scheme from the `bx_scheme` cookie (both schemes for `system` or no cookie). `<html>` carries `data-theme` (cookie `bx_theme`) and `data-scheme` (effective scheme); these are the single source for styles and tests, there is no class `dark`. Pages send `Vary: Cookie`. The scheme toggle and theme radio group need JavaScript; without it the visitor sees the stored or default appearance.

## axe-core (MPL-2.0) as a test dependency: package-specific exception (#93, #185)

`@axe-core/playwright` and its engine `axe-core` are MPL-2.0, outside the production allowlist of R-14-18. By Product Owner decision (#185) both are adopted permanently as unmodified `devDependencies` of `frontend/`, used only in the Playwright suite (`frontend/e2e/helpers/axe.ts`, `frontend/e2e/public/a11y.spec.ts`).

- **Exactly these two packages**, unmodified, for automated tests. Any other MPL-2.0 or copyleft package needs its own reviewed decision. No axe code is copied into the repository.
- **The production gate is unchanged.** `frontend/tools/license-lib.mjs` (`ALLOWED`, `collect`) walks only `dependencies`; `ALLOWED` and the production `EXCEPTIONS` have no entry for axe; `yarn npm audit` runs with `--environment production`.
- **What is checked is delivery, not declaration.** axe must not be in a browser bundle, an SSR bundle or a final production image; the e2e directory belongs to no Angular build target.
- Keyboard and screen-reader checks stay manual in QA; axe runs in the CI `e2e` jobs and fails them on the defined violations.

### Checks that guard the exception

1. **Dev-dependency licence check** (part of `corepack yarn license:check`, so `make check` and CI `license-check`). A second walk from `devDependencies` follows `dependencies` and `optionalDependencies` as installed (`collect(root, { dev: true })`). A package fails when its licence is not allowlisted and no `DEV_EXCEPTIONS` entry in `license-lib.mjs` matches both its exact name and exact licence expression (no wildcards; each entry carries a reason). Reviewed set: `@axe-core/playwright` and `axe-core` (MPL-2.0), `lightningcss` and its platform binaries (MPL-2.0), `caniuse-lite` (CC-BY-4.0), `argparse` (Python-2.0), the BlueOak-1.0.0 glob family and the MIT-0 `@csstools` packages. A new entry is a pull request; a copyleft entry needs a Product Owner decision. Output line: `dev licenses: N packages checked`. Production `rejected()` ignores `DEV_EXCEPTIONS`: axe in `dependencies` fails the production gate (`tools/license-check.test.mjs`).
2. **Delivery check** (`frontend/tools/delivery-check.mjs`, `corepack yarn delivery:check`). It reads every file of `dist/public` and fails, naming file and marker but not content, on `axe-core`, `@axe-core/`, `Deque Systems`, `axe.min.js` or the axe API (`axe.run(`, `axe.configure(`, `axe.runPartial`); a missing or empty directory fails. It runs in `bin/check/frontend-test.sh` after the production build and in the build stage of `docker/node/Dockerfile` after `yarn build:public`. The last step of the `prod` stage of `docker/php/Dockerfile` greps the whole final `/var/www/html` tree for `axe-core` and `Deque Systems` and fails the build on a hit or an unreadable tree. The nginx image assembles only from these two trees. The check has no dependencies and runs in `node:24-alpine`; markers are proven against the real `axe.min.js` and `tools/delivery-check.test.mjs`.
3. **e2e gate.** `bin/check/e2e.sh` runs the whole Playwright suite with `E2E_REQUIRE_STACK=1`; journey W8 in `a11y.spec.ts` is neither excluded nor skipped, and a failed axe expectation fails the job.

### Distribution

If test images or archives with installed packages are ever distributed outside the organisation, keep the licence notices and the reference to the corresponding source of the MPL-2.0 files (Mozilla MPL 2.0 FAQ, questions 5 to 11). Our own code that calls axe need not be disclosed.

### Scan and results

The scan uses the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` and `best-practice`. The style guide is clean in both themes. Two kinds of `incomplete` results remain and do not fail the test: `color-contrast` on overlapping elements (token table cells, forced hover and active buttons) and `aria-valid-attr-value` for menu buttons whose `aria-controls` target is not in the DOM while closed. Contrast of token pairs is guarded by `design/contrast-pairs.json` and the token build.

## Workbench runner

The `ollama` agent runs Claude Code as the harness against Ollama's local Anthropic-compatible endpoint: `claude -p --model qwen3-coder-next:q4_K_M --permission-mode acceptEdits` with `ANTHROPIC_BASE_URL=http://localhost:11434`, because `codex exec --oss` offered the model no shell or edit tools. The endpoint is fixed to localhost and not configurable, `OLLAMA_HOST` is not passed to agents, and no key is involved (`ANTHROPIC_AUTH_TOKEN` is the placeholder `ollama`, `ANTHROPIC_API_KEY` empty); exposing the endpoint to the LAN needs a separate decision.

- Log entries of a local model in the form `name:tag` count as Ollama even when Claude Code or Codex hooks wrote them (`agentOf`), so local tokens never raise Claude or Codex usage.
- The task store keeps the prompt of a task (the one exception to "no prompt texts in storage"); output is stored redacted.
- Agents run with the rights of the service user. Claude Code (also for Ollama) refuses reads and shell commands outside the worktree; the Codex CLI restricts writes and network but not reads, so a Codex task could read the main working copy's `.env`. Codex is an explicit choice and the guardrails show this per agent.

Component ownership is checked by the existing local ESLint plugin (`frontend/tools/eslint/component-layout.mjs`): a matching directory per production component, co-located template/styles, one component per file. Specs may define inline fixture components. The explicit legacy-name map preserves unmigrated areas without exempting new components in those folders; its entries are removed when their source moves. Public-shell is the first migrated area. Public `@basic/templates` exports remain stable.

HTML Twig is formatted by the same Prettier installation with the development-only `@destination/prettier-plugin-twig` parser. The existing `make frontend-format` and format check include `backend/templates/**/*.html.twig`; Angular and Twig have separate parser settings. Twig uses strict whitespace sensitivity, double-quoted HTML attributes and no embedded-language rewrite, preserving line-sensitive mail content through native trim controls. Both frontend and root ignore files are passed explicitly.

Plaintext `.txt.twig` alternatives retain their meaningful line breaks. One named HTML exception, `backend/templates/core/mail/_partials/contact-reply.html.twig`, generates nested blockquote openings/closings in separate runtime loops and cannot be statically balanced by the HTML formatter. Its existing generation is preserved. All Twig templates, including these formatting exclusions, are compiled by `lint:twig` in backend quality checks; rendering/escaping tests remain mandatory. These exclusions do not disable any earlier check. Twig-only changes select the relevant backend checks and HTML Twig also selects the existing frontend formatting check.

Tailwind property registrations (S1, #1977) are centralized by
`frontend/tools/postcss-global-properties.cjs` after the Tailwind PostCSS plugin.
The two `apps/{public,admin}/src/styles.scss` entries receive the shared registry. The plugin derives
the complete `--tw-*` registry and the legacy fallback layer from the pinned Tailwind compiler,
emits them once there, and removes matching registrations from component CSS. Component
declarations and custom project properties remain local. A registration missing from the
shared registry or with a different definition fails compilation. Visual references stay unchanged.
The brand build also puts the complete compiler-derived registry in a nonced style at the start of both document
heads, before Angular's critical-CSS pass. The linked stylesheet alone is insufficient: Beasties can omit registrations
needed by inline component rules while that stylesheet still has `media="print"`.
`yarn ssr:properties` (also run after `build:public`) checks the built renderer's start, legal-notice, post and contact
HTML in memory, failing on any inline Tailwind variable read before its inline registration. No listener is required.
With the pinned compiler, the 127 registrations cost 9,041 raw bytes or 990 gzip bytes as a standalone HTML style
(nonce placeholder included); the guard also reports each rendered page's incremental gzip cost.

## Memory of a container build

PHP allows 128 MiB on the command line of many hosts. A first start builds the container without a cache and then runs every migration; `MigrationMemoryTest` does the same in `dev` and `prod`, prints both peaks and the room that is left, and turns red at 112 MiB in use or at 120 MiB that PHP has taken from the system. The limit counts the second figure (`memory_get_peak_usage(true)`), which is up to 18 MiB above the first. In `test` the chain runs with the cache the tests share and the first of the two bounds.

Peak of a first start in our PHP image on 2026-12-31 (#3066), in MiB:

| | `dev` | `prod` |
|---|---|---|
| Before | 127 | 111 |
| Now | 109 | 103 |

What takes it, in use:

- About 70 are the classes PHP has loaded, 31 of them our own 1,500 files. So it grows with every class, about 20 KiB each; the number of services hardly counts.
- The dump for `debug:container`, only with `APP_DEBUG=1`, lifts the peak while compiling from 78 to 105. It is off in `dev`.
- The hash over all service folders (`GlobResource`) takes 14 for a moment on Linux. `Kernel::buildContainer()` takes it at the beginning, before the container is there.
- Writing the container files reaches 96. They name every class file, so 120 characters more in the path of the project cost about 1.

`debug:container`, `debug:autowiring` and `lint:container` work in `dev` without the dump: they build the container themselves in a few seconds. An editor that reads `var/cache/dev/App_KernelDevDebugContainer.xml` needs it; switch it on in `backend/config/project/services.yaml`, under `when@dev`, with the parameter `debug.container.dump: '%kernel.build_dir%/%kernel.container_class%.xml'`, and give PHP more than 128 MiB. `test` keeps the dump, because PHPStan reads it: a first `cache:warmup --env=test` needs about 145 MiB.
