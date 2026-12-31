# 93 · Design System (Reference)

This file states the binding design system structure, token pipeline, styling rules, brand, themes, start page and style guide of the starter; visual judgement is in the `webdesign` skill and `design/principles.md`.

Identifiers `R-21-nn` and `R-22-nn` below keep their numbers because code and tests cite them.

## Six layers

| Layer | Location | Maintained by |
|---|---|---|
| Principles (`design/principles.md`) | `design/` | starter; build-out adds |
| Basics (tokens: color, typography, spacing, radius, elevation, motion, breakpoints, z-levels) | `design/tokens.json` generates `frontend/libs/project/basics-generated/` (schema and generator in `libs/core/basics`) | build-out (values), starter (schema, generator) |
| Components (reusable UI without domain logic) | `frontend/libs/core/components/` | starter; build-out adds under `libs/project/components/` |
| Templates (page scaffolds: shells, hero, sections, tile grid, auth and legal layout) | `frontend/libs/core/templates/` | starter |
| Features (domain units with state and API access) | `frontend/libs/core/features/<name>/` | starter; build-out adds under `libs/project/features/` |
| Applications (`public`, `admin`: routes, providers, startup) | `frontend/apps/{public,admin}/` | starter; build-out supplies `libs/project/pages/routes.ts` |

Dependency direction (ESLint import boundaries): Applications, Features, Templates, Components, Basics; a layer imports only from layers to its right. `libs/project/*` imports from `libs/core/*`, never the reverse. Templates know no features; components know no API. The same layers structure website, admin and HTML e-mails; the style guide of the starter is the design source, and `mcr/` is a separate tool.

## Basics: one source, three outputs

`design/tokens.json` is the only file a build-out changes (besides `principles.md`). `yarn tokens:build` (`frontend/tools/tokens/`, using `@material/material-color-utilities`) writes the generated, gitignored files `base.css` (imports `tokens.css` and `utilities.css`, the `@reference` entry point), `tokens.css` (`--bx-*` light/dark plus `@theme`), `utilities.css` (`@utility text-*`) and `material-theme.scss`, plus an inline palette and typography set for e-mails. `yarn tokens:watch` regenerates on change. Output is deterministic (same input, byte-identical files; `tokens.json` is never modified) and comes with the contrast report `design/tokens.report.md`.

- **R-93-01** `design/tokens.json` contains `color.seed.{primary, secondary, tertiary, neutral, error, success, warning, info}`, `color.brand.{orange, blue}` (exact brand colours), `themes.<id>`, `font.{heading, body, mono}`, `type.scale`, `space.unit` (4 px) and `space.scale`, `radius`, `elevation`, `motion`, `breakpoints`, `z`; schema `design/tokens.schema.json`, checked by `yarn tokens:check`.
- **R-93-02** Tonal palettes 0 to 100 (HCT) come from each seed; roles for light and dark use fixed tones (Material 3 scheme). The generator checks the pairing matrix `design/contrast-pairs.json` (every `on-X` against `X` at 4.5:1; `outline` and focus ring against `surface` and `surface-variant` at 3:1; `primary` against `surface` as large text at 3:1). A failing pair first corrects the `on-` tone, then the surface, in steps of 5 up to 4 steps, then the build aborts; every correction appears in the report.
- **R-93-03** Tailwind reads only the generated variables: `@theme` resets the defaults (`--color-*: initial`, spacing, font, text, radius, shadow) and maps tokens (`--color-primary: var(--bx-primary)`, `--spacing: var(--bx-space-unit)`, `--font-heading: var(--bx-font-heading)`). Only foundation utilities exist; arbitrary values in `@apply` (`[13px]`, `[#fff]`) are forbidden (`bin/tests/no-arbitrary-apply.sh`); no hex outside generated files.
- **R-93-04** Typography composites via `@utility`: `text-display-1`, `text-headline-1` to `text-headline-6`, `text-title`, `text-body-1`, `text-body-2`, `text-label`, mobile variants with suffix `-m`; each sets size, line height, weight, letter spacing and family.
- **R-93-05** Angular Material computes no roles of its own: `material-theme.scss` calls `mat.theme()` for structure and density and sets all system variables via `mat.theme-overrides()` from the generated values (colors, typography, shape), so Material and Tailwind show the same values after runtime changes. A Jest test compares computed `--mat-sys-*` and `--bx-*` per role. Admin density is `-1`.
- **R-93-06** Light/dark and theme are the attributes `data-scheme="light|dark"` and `data-theme="<id>"` on `html` (`color-scheme` follows `data-scheme`); the server renders both from cookies, SSR writes the active theme's variables as `<style>` into `<head>` via the `DOCUMENT` token with a CSP nonce (public: `CSP_NONCE` and `ngCspNonce`; admin: nginx replaces a placeholder in `index.html`).
- **R-93-07** There is one effective token model: `design/tokens.json` plus a runtime override from `/api/site.theme` (theme name, optional seeds and typeface). The single implementation is `resolveTokens(base, overrides)` in `libs/core/basics`; the build calls it with empty overrides, website, admin and style guide at runtime with the site seeds. The admin shows effective values and offers "Reset to project file" and "Export as tokens.json".
- **R-93-08** Layout measures are tokens: `layout.headerHeight`, `layout.contentMaxWidth`, `layout.readingWidth`, `layout.pageColumnWidth` and `layout.pageWideWidth` (content page column and break-out, px), `layout.statementWidth` (ch, at most 60 characters per line), `layout.statementGap` (`space.unit x 8`), `layout.sectionGap` (`x 20`), `layout.sectionGapMobile` (`x 12`), `layout.footerGap` (`x 8`), `layout.footerGapMobile` (`x 5`), `layout.logoHeight`. There are no hero height or hero name size tokens.

## Styling rule: only `@apply`

- **R-93-10** Component stylesheets contain selectors (with nesting and `&`) and inside them only `@apply` lines with utilities from R-93-03 and R-93-04. Only custom property declarations (`--name: value`) are allowed alongside those lines; every ordinary property is refused, including `content`, `grid-template-areas`, `clip-path`, `mask`, `aspect-ratio`, `background-image`, `opacity`, `transition` and `animation`. Custom property values are also restricted as specified in R-93-12; `@keyframes` is refused.

```scss
:host {
  @apply block;

  .icon-text {
    @apply text-success text-body-1 leading-none shrink-0 flex items-center;
    @apply pb-5 pt-4 ml-3 gap-2;
  }

  h6 {
    @apply text-headline-6 text-secondary font-heading font-normal;
  }
}
```

- **R-93-11** Templates carry semantic classes (`icon-text`), no utility classes (ESLint template rule, see `plan/90-reference/97-stack-conventions.md`).
- **R-93-12** `frontend/.stylelintrc.json` applies `property-disallowed-list: ["/^(?!--)/"]` to `apps/*/src/**/*.scss` and `libs/**/*.scss`, allowing only custom properties. Their values must not match `/#|rgb|hsl|\d(px|rem|em|%)/`; token references such as `var(--bx-primary)` are accepted. `at-rule-disallowed-list` also refuses `keyframes` and `-webkit-keyframes`. The starter-owned `apps/*/src/styles.scss` and `libs/core/basics/**/*.scss` are exempt from the property and keyframe bans, but not from the custom-property value rule; a build-out does not edit them. `color-no-hex` and `declaration-no-important` apply to every linted stylesheet; `libs/project/basics-generated/**` is ignored. `scss/at-rule-no-unknown` recognizes the configured Tailwind directives, including `apply`, `reference`, `theme` and `utility`. Separately, `bin/tests/no-arbitrary-apply.sh` rejects every `@apply` statement containing `[` (including multiline statements) in `apps/**/*.scss` and `libs/**/*.scss`, excluding `node_modules` and `basics-generated`. Component files are named `start-page.scss`, not `*.component.scss`.
- **R-93-13** Component stylesheets are `.scss` (Tailwind 4 is not officially designed for Sass; this holds for the pinned versions) and contain `@reference "#basic.css";` (always quoted, after any `@use`). `#basic.css` is a subpath import in `frontend/package.json` (`"imports": { "#basic.css": "./libs/project/basics-generated/base.css" }`); `base.css` is plain CSS that transitively contains `@theme` and all `@utility` definitions. The Material theme is included once per application in `styles.scss`, never per component. Sass mixins are not allowed in components. If this stops working, component stylesheets become `.css` with native nesting and the `@apply` rule stays.
- **R-93-14** Each application's `styles.scss` sets `@layer theme, base, components, utilities;` before all imports. `@apply` inserts declarations unlayered at the calling selector, so component rules win over layered base rules; the style guide explains this.

## Continuous motion (#1958)

- **R-93-30** Motion that keeps running exists only inside the core component `bx-motion` on the public website; the admin area and e-mails have none, and of the starter's own pages only the style guide shows it (R-21-40 stays). A scene is declared by a typed score (`motionScore()`); its moving elements carry `bxMotionPart`. No stylesheet, token or generated file carries continuous motion (R-93-10 and R-93-12 are unchanged).
- **R-93-31** The kinds are closed: `rotate`, `pulse` (wave or ramp), `ticker`, `sequence`, `hop`, `travel`. They produce only `transform` and `opacity` keyframes through the Web Animations API. A cycle lasts 1 to 240 s, a scene has at most 64 parts and 400 nodes including ticker copies, a view at most 96 moving parts. `motionScore()` validates artwork values at module load; scene admission validates measured DOM limits. The runtime is lazy and at most 12 kB.
- **R-93-32** Built in, with no option to switch it off: the server, a browser without JavaScript, `prefers-reduced-motion`, forced colours and print show the authored frame with complete content; the page has one quiet pause sign, carried by a scene whose lower end corner is on the screen below the header, unless the page places it or a scene asks for its own (keyboard, `aria-pressed`, seven languages, target of 44 px); it pauses all scenes in place for the whole visit (#2616); scenes pause off screen and in a hidden tab; a ticker's duplicate is `aria-hidden` and `inert`; a decorative scene holds no text. Stylelint, ESLint, `motion.spec.ts`, `e2e/helpers/motion.ts` and `public-initial-check.mjs` enforce these rules.

## Principles

The seven principles (hierarchy through scale; space before lines, with section spacing `x 20` desktop, `x 12` mobile and lines only as 1 px `outline` borders of header, cards, tables and fields; one statement per section of at most 12 words and 60 characters per line; color as role; motion with purpose, up to 200 ms for state changes, 500 ms for the one-time letter reveal, and continuous motion only inside a `bx-motion` scene (R-93-30 to R-93-32); accessibility AA; light and dark both designed) are spelled out with rule, example and counterexample in `design/principles.md`.

## Brand, themes and surfaces

- **R-21-04** Light and dark are both designed: surface roles, text, lines and states are defined per scheme, with no automatic inversion.
- **R-21-50** The brand typeface Futura is commercial; the starter uses **Jost** (SIL OFL, variable weight, Latin including Polish), self-hosted as a committed subset (`docs/fonts.md`, `docs/versions.md`), for all text roles, and JetBrains Mono for code only. One token (`font.sans`, aliased by `font.heading` and `font.body`) and one `@font-face` block define the family so a build-out swaps it without touching components. Polish diacritics render in Jost (test).
- **R-21-51** Corporate colors: brand orange `#FF7900` and brand blue `#0088CC`, tokens `color.brand.orange` and `color.brand.blue`, shown exactly in the style guide and generated CSS, and the primary and secondary seeds of the default theme. HCT roles may shift tone for contrast; brand tokens never change.
- **R-21-52** The brand package of the project is the only asset source; the repository holds `header/`, `favicon/` and `banner/` (webp and jpg) under `frontend/apps/public/public/assets/brand/` as source material under the binary-file rule; other loose demo images are never copied.
- **R-21-53** `bx-logo` inlines `header/basic-header.svg` (per-instance mask ids), 260 px wide on desktop and smaller on mobile, accessible name "basic", linked to the start page.
- **R-21-54** The logo is corporate identity and never part of a theme: `bx-logo` renders the brand SVG in its original colors (`color.brand.orange`, `color.brand.blue`) in every theme and scheme; there are no `logo.*` theme tokens or `--bx-logo-*` variables. A test compares rendered colors with the SVG source in all four themes and both schemes. Brand orange on the light surface (2.48:1) is exempt as a wordmark and listed as "exempt (brand)" in the contrast report. A customer logo imported as media is shown unchanged as an image.
- **R-21-55** The favicon set and `site.webmanifest` follow the package README and are wired in the public `index.html`.
- **R-21-56** The banners `basic-banner-light-mode` and `basic-banner-dark-mode` (3:1) are the demo hero of the start page and the style guide brand section, rendered with `<picture>` and `prefers-color-scheme` sources; an explicit `data-scheme` choice wins; the logo in the banner is never cropped.
- **R-21-60** A theme is a complete named variant: primary, secondary, tertiary and neutral seeds; surface and background for light and dark; heading color; link color; background texture tint. Every theme passes the contrast report (0 red) in both schemes or the build fails.
- **R-21-61** There are exactly four themes (designers may fine-tune tone, not hue family): Basic (default; brand orange and blue on warm paper and graphite), Indigo, Terracotta (with pastel accents) and Sunset; seeds and surface values are in `design/tokens.json`.
- **R-21-62** `design/tokens.json` holds `themes.<id>` with seeds, `surface.{light,dark}`, `heading.{light,dark}`, `link.{light,dark}` and `texture.tint`. `yarn tokens:build` resolves every theme for both schemes into `html[data-theme="<id>"][data-scheme="light|dark"]`; the report lists every theme and scheme; the default theme is also the base of `:root`.
- **R-21-63** The theme is chosen in the header appearance menu and the full-size switcher in the footer and style guide; the choice persists like dark mode (cookie), the server renders it without flash, invalid values fall back to the site default, and the state is `data-theme` and `data-scheme` on `<html>`.
- **R-21-64** The site default theme comes from `Settings.theme.default` (admin or setup wizard), by default from a `libs/project` constant.
- **R-21-70** The page background carries a subtle static structure (soft radial glows in the theme hues at most 6 %, SVG grain at most 3 %, optional faint grid at most 2 %), pure CSS and SVG, no image over 20 KB, tint from `texture.tint`.
- **R-21-71** Cards and the sticky header use a glass surface (translucent fill, `backdrop-filter: blur()`, hairline, soft shadow) with a solid fallback where unsupported and under `prefers-reduced-transparency`; contrast pairs are evaluated on the fallback.
- **R-21-72** Texture and glass are expressed through tokens and utilities, not raw declarations in component stylesheets.

## Start page and shell

- **R-21-20** The header (`layout.headerHeight`) is sticky with a glass surface and a 1 px bottom line: logo, navigation beside it by default, then a language menu (seven languages by native name with `hreflang` and `aria-current`), an appearance menu (scheme System, Light, Dark, where System follows `prefers-color-scheme` and clears the cookie, plus the four themes) and the account entry. Menus follow the menu-button pattern (`aria-haspopup`, `aria-expanded`, arrow keys, Escape returns focus) and together take at most 120 px. Below 1024 px the bar shows logo, account entry and menu button, and a full-screen overlay holds navigation, language links and the full-size switchers. From 1024 px the menu button also replaces the navigation when the tools leave less room than its shortest form needs (#2683).
- **R-21-21** Three stacked statements without minimum height: headline `text-display-1` of at most 12 words, text of at most 60 characters per line, abstract SVG composition from token colors, alternating left/right.
- **R-21-22** Tiles (3 columns, two tiles share the row, 1 on mobile): `surface-variant`, 1 px `outline` border, no shadow, hover sets the border to `primary`.
- **R-21-23** The footer has the operator block (R-21-26), legal links and one compact row: copyright, language text links and the compact appearance menu opening upwards.
- **R-21-24** Content max 1200 px, reading text max 72 characters, icons Material Symbols Rounded 300.
- **R-21-25** The sticky bar applies on all public pages; every anchor target has `scroll-margin-top` equal to `layout.headerHeight`.
- **R-21-26** The footer operator block shows the complete public contact card without a click (company, responsible person, address, website, `mailto:`, `tel:`, optional `https://wa.me/<number>` link with an inline SVG icon named "WhatsApp"); e-mail and numbers arrive encoded and are decoded after hydration, empty fields are omitted, and the legal notice renders the same values.
- **R-21-40** The start page opens with the brand banner as demo hero (R-21-56) via `<picture>` (`width="2400" height="800"`, `fetchpriority="high"`, no lazy loading), full content width with the large radius token, `space.unit x 6` below the header and the section gap below; never cropped, no hero height, no color areas, no drift animation. A build-out replaces or omits it.
- **R-21-41** Below the banner is the welcome section with the page `h1` "Hello, {{name}}" on one line (`font-heading` 700, `text-display-1`); the name comes from `/api/greeting` (at most 12 characters), longer names shrink via container query and never wrap; letters appear staggered over 500 ms, then no motion.
- **R-21-42** A subline of at most 60 characters, a primary button "View style guide", a tertiary link "Open admin" and an "another name" icon button; distances are multiples of `space.unit`.
- **R-21-43** Vertical rhythm: statements and tile grid use `layout.sectionGap` (`x 20`) on desktop and `layout.sectionGapMobile` (`x 12`) below the `md` breakpoint (768 px); the footer uses `layout.footerGap` and `layout.footerGapMobile`; statement text and illustration are `layout.statementGap` apart.
- **R-21-44** There is no scroll hint; `prefers-reduced-motion` turns off all motion.
- **R-93-26** The public header is a template with options a build-out sets once in `libs/project/site.ts` (`SITE_HEADER` via `provideHeaderOptions`), never per page: `align` (`start` default or `center`), `navigation` (`false` for the focused sign-in header), `account` (`false` leaves the entry out) and `logo` (`full`, `wordmark` or `mark`, at `layout.logoHeight`). The core route group of the task pages chooses the focused variant (`navigation: false`, `account: false`), never an editor or a page (#1847, 2026-11-26, approved design spec). The style guide section `/:lang/styleguide/templates#site-header` switches every option live; the screenshot test holds a reference per variant.

## Style guide

The style guide (`/:lang/styleguide`, `noindex`) is an acceptance tool, a guide for build-outs and a regression test for themes and customer colors.

- **R-93-20** The six layers structure all three UIs: website, admin and HTML e-mails. `design/` (principles, tokens) and the style guide built from it are the source of truth.
- **R-93-21** One token source generates CSS custom properties, the Material theme for website and admin, and an inline palette and typography set for e-mails. The website uses a "display" scale (larger type, more whitespace), the admin the dense scale, both from the same token file.
- **R-93-22** The style guide has one lazily loaded page per layer and component group plus an overview: `/styleguide`, `/principles` (`design/principles.md`, `design/ui-checklist.md`), `/basics`, `/components` (generated by `frontend/tools/component-library.mjs`, run by `yarn tokens:build` and verified by `yarn tokens:check`; pages `/actions`, `/navigation`, `/feedback`, `/overlays`, `/data`), `/forms`, `/templates`, `/features` and `/applications`. A section keeps its id on its page and `/:lang/styleguide#<id>` leads there.
- **R-93-23** The catalogue documented and built in light and dark with states and keyboard and screen-reader behavior covers inputs and form controls, buttons, links, card, table with sort/filter/pagination, list, badge, alert, toast, dialog, drawer, tabs, menus, breadcrumbs, pagination, tooltip, skeleton, spinner, progress, empty state, avatar, chip, hero, section header, footer, language switcher, European date/time and number display, code/log block, timeline, KPI tile, media (`bx-picture`, `bx-video`, `bx-file-link`; `alt` is mandatory and shown as error example), continuous motion (`bx-motion`, every kind running and still) and admin variants (invitation states `pending|expired|revoked|delivery failed|active|deactivated`, profile choice, blocked action with justification, 403 page; always text, not only color). Each section has a heading, a "When to use" line, an example and collapsible code; "Add your own component" explains folder, prefix, SCSS rule, spec and style guide entry.
- **R-93-24** Mapping: Basics and Components in the shared UI library, Templates in the app shells, Features as bounded-context feature libraries (Contact, Identity, News, Media, Communication, Insights, Site) that may import ui and shells but never each other's internals, Applications as the two apps plus e-mail templates.
- **R-93-25** Work order: Principles and Basics with contrast report, then the components catalogue (built once), then the templates, then features use only catalogue components; a new component enters the style guide in its own small PR before a feature uses it.
- **R-22-02** to **R-22-08** The style guide shows typography (`h1` to `h6`, lead, `blockquote`, `code`, `kbd`, `mark`, all link states), lists, rich text exactly as the Markdown pipeline renders it via `bx-rich-text`, tables (simple, zebra, responsive), forms (all input types and states, Material outline variant, the contact form with honeypot note), buttons (primary, secondary, tertiary, danger, sizes, icon, loading, disabled, group) and status elements (note boxes, badges, chips, progress, skeleton, spinner, empty state, problem-JSON error, 429 notice).
- **R-22-11** and **R-22-12** The starter components (`bx-contact-link`, `bx-logo` in all themes and schemes, news teaser card, comment with status, comment form), the templates (hero with a short and a 12-character name, content section left/right, tile grid, legal layout, auth layout) and the admin variants are shown.
- **R-22-14** Section headers carry the scheme toggle and theme switcher; there is no color picker and no presets.
- **R-22-20** The headings of the parts Basics, Components and Templates share one top spacing from the spacing scale (`layout.sectionGap`), verified by a test of computed spacing.
- **R-22-21** In-page links use the current path plus fragment, built by one shared helper; bare `href="#..."` is forbidden because it resolves against `<base href="/">`; a lint or unit check rejects it, and an end-to-end smoke test checks that each sidebar section link is that page's path plus the id of one of its sections.
- **R-22-22** A themes section shows all four themes side by side (seed and surface swatches, heading and text sample, buttons, a card, the logo), each panel with its own `data-theme`, in light and dark; the visitor switches live with the theme switcher.
- **R-22-23** On `lg` and above a sticky left sidebar (16 rem, `top` = header height, own scroll, 1 px right line) lists the pages and the current page's sections, marks the section in view with `aria-current="location"` (scroll spy via `IntersectionObserver`) and the current page with `aria-current="page"`; the content column sits right of it within `layout.contentMaxWidth`. Below `lg` it becomes a slim sticky bar under the header with a translated "Contents" button (`aria-expanded`, `aria-controls`) opening the same list as a panel, closing on Escape and on selection and returning focus.
- **R-22-24** All section anchors have `scroll-margin-top` equal to the header height, and below `lg` header plus Contents bar; after a jump the heading is fully visible at 1440 px and 390 px.

## Defaults of the starter

Default theme Basic; three further themes ship with the starter. Typeface Jost Variable (committed subset, `docs/fonts.md`), JetBrains Mono for code only; base size 16 px, ratio 1.25, `space.unit` 4 px; radius 4/8/16; breakpoints 640/768/1024/1280/1536. Numbers, dates and times follow European conventions in every language (24-hour clock, decimal comma where the locale uses it); English formats with `en-GB`, never `en-US`.

## Acceptance

- **AK-21-01** The start page and style guide pass a review against the checklist of the `webdesign` skill; screenshots at 390, 768, 1440 and 2560 px and Lighthouse (performance at least 90, accessibility 100, axe without violations) are in the issue.
- **AK-21-02** The contrast report shows every pairing from `contrast-pairs.json` with value and result, none red, for all four themes in both schemes.
- **AK-21-03** Running `yarn tokens:build` twice leaves `git diff` empty.
- **AK-21-05** The built CSS contains no Inter; headings, body and UI render in Jost and code in JetBrains Mono (computed `font-family` test); the brand tokens are exact; the header logo keeps its original colors in every theme and scheme.
- **AK-22-01** All style guide sections are visible in light and dark with axe clean and AA contrast for all role pairings and themes.
- **AK-22-03** End-to-end tests show equal part heading spacing (R-22-20), path-keeping in-page links (R-22-21), the sidebar marking the section in view at 1440 px and opening, jumping and closing on Escape and selection at 390 px (R-22-23), and four themes switching `data-theme` (R-22-22).
