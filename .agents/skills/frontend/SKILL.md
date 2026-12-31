---
name: frontend
description: Frontend rules for basic - TypeScript 6, Angular 22 (signals, standalone, SSR), Angular Material 22, Tailwind 4 only via @apply, Transloco in seven languages, Jest, Playwright, with the enforcing file and check command per rule, and the order of work for UI (approved design spec for new screens, reuse lookup, admin page modes). Use when writing or reviewing anything under frontend/ (components, routes, admin screens, services, SCSS, specs, e2e, translations) or when a frontend check is red. Which pattern a screen uses is decided in webdesign and design-spec; not for backend or Docker.
---

# frontend

Layers and token pipeline: `plan/90-reference/93-design-system.md`. Versions: `docs/versions.md` (Angular 22 differs from older knowledge; read its docs when unsure). Tool settings: `docs/quality-tooling.md`. If a rule and its enforcing file disagree, the file wins. Run yarn in `frontend/` as `corepack yarn <script>` after `corepack yarn install --immutable` (in your own worktree, never borrowed `node_modules`). Find a symbol with `bin/graphify.sh query "<Symbol>"` (skill `graphify`), literal text with `rg`.

## Workspace

`apps/{public,admin}`, `libs/core/{basics,components,templates,features,pages-default,api,i18n,testing}`, `libs/project/{pages,blocks,i18n,e2e}` plus `site.ts` and `shell.ts`. Aliases `@basic/<name>` and `@project/<name>` live in `tsconfig.json` `paths` and must be mirrored in `jest.config.mjs` `moduleNameMapper`. Selector prefix `bx`. One component = `name.ts`, `name.html`, `name.scss`, `name.spec.ts`, no `.component` suffix. Each production component owns a matching `name/` directory containing its resources and spec. Private helpers stay with their owner; shared contracts stay at the feature boundary. The `basic/component-layout` ESLint rule enforces new components globally; only the exact existing component names in `tools/eslint/component-layout-legacy.json` are grandfathered until their area is migrated. Moving a legacy file removes its entry, checked by the tool test.

Modules live in `libs/core/contexts/<id>/` with a descriptor; sidebar, palette, admin routes and settings links are generated from the descriptors and shared code never names a module: [module pattern](../../../plan/90-reference/92-architecture.md#module-pattern-2393).

## Rules (enforcing file)

- Core libs never import project libs; public and admin apps never import each other (`eslint.config.mjs`, `no-restricted-imports`).
- No hand-written `/api` strings outside `libs/core/api`; use the typed client (`eslint.config.mjs`, `no-restricted-syntax`).
- No browser globals (`window`, `document`, `localStorage`, `navigator`, `location`) in `apps/public/src` and `libs`; use `inject(DOCUMENT)`, `isPlatformBrowser`, `afterNextRender` (`eslint.config.mjs`, `no-restricted-globals`).
- Components are standalone, OnPush, `inject()`, selector `bx-kebab-case` (angular-eslint rules in `eslint.config.mjs`).
- TypeScript: explicit return types and member accessibility, no `any`, no `!`, `===` only, `interface` over object `type`, lines up to 120; compiler `strict`, `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `strictTemplates` (`eslint.config.mjs`, `tsconfig.json`).
- Templates: `@if`/`@for` (with `track`)/`@switch`/`@defer`, no `*ngIf`, no inline `style`, and no Tailwind utilities in `class` (`basic/no-tailwind`); use semantic classes styled in SCSS.
- Specs assert a concrete value, no `toBeTruthy()`/`toBeFalsy()` (`eslint.config.mjs`).
- Component SCSS contains only `@reference "#basic.css";` and nested selectors with `@apply`; no CSS declarations, hex colours or `!important` (`.stylelintrc.json`). No arbitrary values (`p-[13px]`) in `@apply`; add a token instead (`bin/tests/no-arbitrary-apply.sh`, run by `lint:styles`).
- TypeScript is formatted by Biome, HTML/SCSS/JSON/Markdown by Prettier (`biome.json`, `.prettierrc`).
- Colours, spacing and type come from `design/tokens.json` through `tokens:build` into `libs/project/basics-generated/` (ignored by Git, never edited by hand; `tokens:check`).
- Every user-visible text is a Transloco key, non-empty in all seven languages (`libs/core/components/component-texts.spec.ts`).

## UI work

Decision #1355; the patterns themselves are the table "Admin UI system" in the skill `webdesign`.

1. A new screen is built only from the approved design spec linked in the issue (skill `design-spec`); a state or width the spec does not cover is a `Question:` to the designer, never an invented layout. A change inside an existing screen reuses its accepted patterns.
2. Reuse lookup first (skill `webdesign`, "Reuse before invent"): `ls libs/core/components libs/core/templates`, `bin/graphify.sh query "<Component>"`, `rg -l "<bx-<name>" libs/core/features`. A new pattern needs the designer's reason in the PR.
3. An admin page registers with `data: adminPage({ title, layout, permission, module })` in `apps/admin/src/app/app.routes.ts`; `layout` is `workspace`, `form` or `reading` (`AdminLayoutMode` in `libs/core/templates/admin-layout/admin-layout.ts`). The page component sets no page width or gutter (`e2e/native/layout-admin.spec.ts`, `corepack yarn e2e:layout`); hint text follows the hint row of the pattern table. The sidebar is not route data: its homes and entries are module descriptors (`STARTER_ADMIN_MODULES` in `libs/core/features/admin-layout/admin-modules.ts`; build-out modules are adapted from `PROJECT_ADMIN_MODULES`), so a new screen with a menu entry adds its entry to the descriptor of its module, with the same permission and module as its route (`apps/admin/src/app/app.routes.spec.ts` fails on drift).
4. Feature templates use the wrapper where one exists (`bx-button`, `bx-table`, `bx-select`, `bx-input`, `bx-checkbox`, `bx-search-field`, `bx-badge`, `bx-pagination`); a raw `<table>`, `<select>` or text `<input>` in a feature needs a reason in the PR.
5. A new or changed component gets its style guide entry under `libs/core/pages-default/styleguide/` in the same PR; the library table of the Components page lists it by itself (`tools/component-library.mjs`, kept current by `tokens:build`).
6. The PR names the spec and the reference page.

## Commands

In `frontend/`: `corepack yarn check` (format:check, typecheck:e2e, lint, lint:styles, test), `format`, `lint`, `lint:styles`, `tokens:build`/`tokens:check`, `test`, `test:tools`, `build` (`build:public`, `build:admin`), `ssr:smoke`, `e2e`, `e2e:smoke`, `e2e:layout`. Single files: `corepack yarn eslint <path>`, `corepack yarn jest <path>`, `corepack yarn stylelint "<glob>"`.

From the root: `make check-fast` (changed files only), `make check` (jobs `frontend-quality` and `frontend-test`, no Docker), `make check-all` (adds e2e and visual), `make dev-native` (`http://localhost:10242/en`, admin on port 10253 under `/admin/`), `make e2e`. Jest and `make check-fast` do not catch strict template and DOM typing errors; the production build does (`corepack yarn build`, part of `make check`), so a TypeScript or template change is never pushed on `check-fast` alone.

What we test: our own logic, API contracts, security behaviour and critical flows. Not Angular Material behaviour, and no exhaustive combinatorial render tests of demo or style guide pages without a stated reason. Translation completeness is the static key check's job.

Common reds: `basic/no-tailwind` means move the utility into the component SCSS `@apply`; `prefer-control-flow` means `@if`/`@for`; a Stylelint "Disallowed property" means move it into `@apply`; `scss/at-rule-no-unknown` on `@variant` means write the variant as a prefix inside `@apply` (`md:grid-cols-2`); "Disallowed hex color" means use a token utility or extend `design/tokens.json`; "generated tokens are stale" means `corepack yarn tokens:build`; a Biome or Prettier diff means `corepack yarn format`; `component-texts.spec.ts` failing means a key is missing in one of the seven `libs/core/i18n/<locale>/core.json`; "Cannot find module '@basic/x'" means the alias is missing in `tsconfig.json` or `jest.config.mjs`; a colour-literal failure of `tools/tokens/build.test.mjs` on a comment means a `#` followed by hex-like digits (write "issue 1252", not the number with `#`); `make e2e` without a stack needs `make dev-native ARGS="--detach"` first (Playwright starts no server; `corepack yarn playwright install chromium` if missing).

## Angular 22

- Signals (`signal`, `computed`, `linkedSignal`, `input()`, `output()`, `model()`), data via `httpResource()`/`resource()`; Signal Forms in the admin, template forms only where Signal Forms break SSR (document it).
- Routing: `loadComponent`/`loadChildren`, functional guards; a build-out adds routes in `libs/project/pages/routes.ts` and `apps/public/src/app/app.routes.server.ts` (all `RenderMode.Server`, unknown paths 404). Admin navigation and actions follow `permissions[]` from `/api/me`; 403 shows a notice and loads no data.
- SSR: relative `/api`, rewritten to `SSR_API_BASE_URL`; 404 via `RESPONSE_INIT`; CSP nonce via `CSP_NONCE`. `bodyHtml` only through `bx-rich-text`. The inline CSS must declare `@layer theme, base, components, utilities;` first (`tools/layer-order.mjs`, run by `test:tools`).

## SCSS and Material

```scss
@reference "#basic.css";

:host {
  @apply block;

  .card {
    @apply flex flex-col gap-4 rounded-lg bg-surface-variant p-6;
  }
}
```

Utilities come from the tokens (`bg-primary`, `text-body-1`, `font-heading`, `gap-4`); Tailwind defaults are removed. Material computes no colours: the generated `material-theme.scss` maps every `--mat-sys-*` variable to a `--bx-*` token; never override Material variables directly. Prefer the `libs/core/components` wrappers (`bx-button`, ...) over raw Material.

## i18n

Seven languages, English default (`SUPPORTED_LOCALES` in `libs/core/i18n/src/locales.ts`). Namespace `core` (`libs/core/i18n/<locale>/{core,admin,mail,styleguide}.json`; the admin loads its catalogues through `AdminTranslationLoader`) and `project` (`libs/project/i18n/<locale>/pages.json`, overrides core); locale is the URL prefix `/:lang`; dates and numbers through the `Intl` helpers in `libs/core/i18n/src/formatting.ts`. Add a key to all seven files in the same change; no English copies in other languages. Check changed UI and copy in all seven languages, never only German and English; use the formal register in running text and the language's standard concise verb form on buttons.

## Tests

Jest (`jest.config.mjs`), specs next to the code, helpers in `libs/core/testing` (`provideCoreTexts()`). Playwright specs in `e2e/public/` (website) and `e2e/native/` (admin on the real API) run against a running stack (`E2E_BASE_URL`, default `http://localhost:10242`); console errors fail the test (`e2e/playwright.config.ts`, `e2e/README.md`). E2E is not part of `make check`. Layout is measured at 390, 1024, 1440 and 3840 px by `e2e/public/layout.spec.ts` and `e2e/native/layout-admin.spec.ts` (`corepack yarn e2e:layout`, `docs/ci.md#layout-measurement`); never weaken an assertion for a failing page.

Reflow tests apply 200 percent text sizing before the first paint through a stylesheet injected before navigation, with long real-world values in all seven languages. Measure CLS on a production build with layout-shift sources recorded, waiting for hydration and fonts to be ready rather than using fixed waits.
