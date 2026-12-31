# Design tokens and translations

## Optional project roles and depth

The following additions are opt in. Without them, `tokens.css` and `base.css` preserve the starter baseline bytes.
`utilities.css` additionally emits unconditional `type-*` consumer aliases that fall back to the existing type roles;
its baseline bytes are preserved only after those alias declarations are removed. Core consumers use these aliases
with unchanged default rendering, which is distinct from byte-identical CSS output.
`frontend/tools/tokens/project-tokens.test.mjs` checks that precise baseline exception and compiles the utilities through Tailwind.
No text glow or text shadow token is provided: use colour and elevation for an LED or ticker treatment.

- **Fixed project colours.** Define `text-variant`, `card` and `line` in each declared `themes.<id>` as
  `{ "light": "#333333", "dark": "#dddddd" }`, then declare the matching role in both schemes, for example
  `"text-variant": { "fixed": "text-variant" }`. Like `heading` and `link`, these fixed colours are never moved by
  contrast correction. Choose surface colours for `card` and an edge colour for `line`, rather than the example text colour.
  The generated pairs cover secondary text on the page, containers and glass, body text/headings/links on cards,
  and line/focus contrast on their grounds. The existing colour table shows their values and pairings in both schemes.
- **Diagrams.** `diagram-line`, `diagram-accent`, `diagram-step` and `on-diagram-step` in `roles.light` and `roles.dark`
  colour the diagrams of the starter presentation: lines and outlines, decisions and your own part, and the numbered
  steps with their digits. The lines are checked at 3:1 on `surface`, the digits at 4.5:1 on their step. A token file
  without these roles gets the starter's defaults, derived from your `primary` and `secondary` seeds.
- **Dark bands.** Optional `on-band-dark-accent`, `on-band-dark-line` and `band-deeper` in `roles.light` and `roles.dark`
  take ordinary role definitions. The accent is checked at 4.5:1 on both ends of the band and on the deeper band;
  lines are checked at 3:1. Body, secondary and link text are also checked on the deeper band. A translucent fill is
  `"on-band-dark-fill": { "alpha": 0.06 }`: it mixes `on-band-dark` over `band-dark`. The variable
  `--bx-on-band-dark-fill` is translucent; `--bx-on-band-dark-fill-solid` is its opaque composite, used for contrast.
  Text on this fill is checked at 4.5:1 and its border at 3:1 over `band-dark`, the gradient endpoint,
  every five-percent Oklab gradient step, and `band-deeper` when declared, in both schemes. The solid fallback
  represents only the composite over `band-dark`; the translucent CSS fill follows its actual band background.
- **Heading accents.** `headingAccent` has `roles` (one role, or an ordered list of gradient stops) and `backgrounds`
  (every ground on which the accent is used). `@apply heading-accent` colours a span inside a heading. With several
  roles it clips an sRGB gradient to the text; unsupported clipping keeps the first checked colour, and forced colours
  restore system text. Every stop must reach 4.5:1 on every declared ground in both schemes, including the weakest stop.
  Category roles such as `cat-1` are accepted. Tailwind interpolation modifiers such as `bg-linear-to-r/oklch`
  and `/increasing` remain available without arbitrary values; declare contrast pairs for each text/stop combination
  when using a separate gradient. The generated `heading-accent` utility uses its own checked sRGB interpolation.
- **Extra category grounds.** Add ordinary pairs in `design/contrast-pairs.json` for a category used as text on
  `band-dark`, `surface` or `primary-container`, or for text on a category fill on these grounds. Category colours
  remain fixed; an impossible pair stops the build. The generated `on-cat-N`/`cat-N` pairs remain mandatory.
- **Elevation and blur.** `elevation` optionally accepts levels `0`, `1`, `2`, `3` with the same `y`, `blur`, `spread`
  and `opacity` fields as `none`, `low`, `medium`, `high`. They emit `shadow-0` through `shadow-3` when declared.
  An optional `blur` object maps names to px, for example `{ "sm": 4, "md": 8, "lg": 16, "xl": 32, "xxl": 64 }`;
  it emits `blur-sm`, `backdrop-blur-sm` and their siblings. The existing elevation section lists these scales.
  Set `effects.coloredShadows: true` to make `shadow-low shadow-primary` use the role colour; without it existing
  shadows keep their original bytes. `effects.dropShadows: true` provides `drop-shadow-low` and all other declared
  elevation names, composable with `drop-shadow-primary`. Filter shadows use offset, blur and opacity; CSS filter
  shadows have no spread parameter. Neither effect changes text outlines.
- **Band texture.** `texture.bandDark` has `glow: { primary, secondary }` opacities and `grid: { opacity, size }`.
  `@apply bg-band-texture` paints static glows in `on-band-dark-link` and `on-band-dark-accent`, plus an `on-band-dark`
  grid, over `band-dark` or its gradient to `band-dark-end`. Each band opacity is capped at 0.5; the page texture retains
  its 0.06/0.03/0.02 caps. The checker evaluates all seven non-empty layer overlaps on both band endpoints and checks
  body, secondary, link and accent text on each composite. Stronger effects that fail AA stop the build.
- **Band glass.** `glass.bandDark: { "alpha": 0.06, "blur": "lg" }` refers to a declared blur token and requires
  `on-band-dark-line` in both schemes. `glass-band-dark` uses a hairline, the blur and a translucent `on-band-dark`
  fill. Without backdrop filtering, or with reduced transparency, it uses the opaque `band-glass` composite;
  `glass-band-dark-solid` forces that fallback. Body, secondary, link and accent contrast is checked on this solid fill
  under R-21-71. Apply it on the declared dark band. The existing texture/glass section shows the options and code.
- **Type definitions.** Optional display styles `reading`, `reading-quote`, `band-heading` and `mark` emit the usual
  `text-<role>` and `text-<role>-m` utilities and appear in the existing type scale. Reading roles use the body family,
  `band-heading` the heading family and `mark` the mono family. Every display style can set its own unitless
  `lineHeight`; without it, `line: "heading" | "body"` still selects the original global line height. `stepMobile`
  sets its phone size. A page head with `head.lead: "regular"` now honours the lead's phone step below `md`.

Example: an accent over a band, with optional depth and a static texture (add the band roles in both schemes first):

```json
{
  "headingAccent": {
    "roles": ["on-band-dark-link", "on-band-dark-accent"],
    "backgrounds": ["band-dark", "band-dark-end"]
  },
  "blur": { "sm": 4, "lg": 16 },
  "effects": { "coloredShadows": true, "dropShadows": true },
  "texture": {
    "bandDark": { "glow": { "primary": 0.1, "secondary": 0.08 }, "grid": { "opacity": 0.03, "size": 24 } }
  },
  "glass": { "bandDark": { "alpha": 0.06, "blur": "lg" } }
}
```

Merge these excerpts into the corresponding existing objects, retaining the required page texture and glass keys.

The closing band also accepts `pageFrame.closing.tone: 'dark-gradient'`. It uses the same 120-degree gradient and
checked `band-dark` / `band-dark-end` endpoints as the page head, with `on-band-dark` text. The existing content-page
options in the style guide show this variant. Without a closing tone, the primary-container band stays unchanged.

An optional top-level `categorical` array in `design/tokens.json` declares up to eight category colours in order:

```json
{
  "categorical": [
    { "name": "blue", "light": "#0062ff", "dark": "#78a9ff" },
    { "name": "violet", "light": "#8a3ffc", "dark": "#be95ff" }
  ]
}
```

Names are unique lower-case identifiers. Each entry supplies both schemes and keeps its hue across all themes.
The first entry emits `bg-cat-1`, `fill-cat-1`, `stroke-cat-1`, `border-cat-1`, `text-cat-1` and `text-on-cat-1`
(CSS variables `--bx-cat-1` and `--bx-on-cat-1`), then `cat-2`
and so on. The pipeline chooses black or white text by the higher WCAG contrast and generates a required 4.5:1
pair for every entry in both schemes of every theme. The default `"use": "ground"` means a hue carrying a label
in its on-colour: its ratio against `surface` is information in the token report, never a build failure.
Pastel grounds at 1.3:1 to 2:1 on light surfaces stay valid; `on-cat-n` text still requires 4.5:1.
WCAG 1.4.11 requires non-text contrast for graphics needed to understand the content. Declare those standalone
graphics with `"use": "graphic"` on an entry to require 3:1 against `surface` in every theme and scheme.
To set a group default, use `"categorical": { "use": "graphic", "colors": [ ... ] }` instead of the array;
an entry's `use` overrides the group, whose default is also `ground`.
Declare every additional surface used by a standalone graphic in
`design/contrast-pairs.json`, for example
`{ "foreground": "cat-1", "background": "surface-variant", "kind": "non-text", "minRatio": 3 }`.
Explicit matrix pairs are always strict, including for grounds. These pairs run in both schemes of every theme;
category hues remain fixed and a failure aborts the build.
`text-cat-n` is a colour utility, not a guarantee of normal-text contrast: declare a 4.5:1 pair when using it for text.
The report shows the group, names, effective use and all ratios; the style guide's colour table shows the names
and required pairs. These colours mark categories, never status or actions. Without the group,
all generated output stays byte-identical; the starter declares no category colours and uses none.

Build-outs record their own changelog entries in `docs/project/changelog.md` (see
[Release of a project](../build-out-guide.md#release-of-a-project)); starter fragments stay protected by `starter-check`.

`design/tokens.json` is the build-out's design source, initialized from `design/tokens.default.json` (schema `design/tokens.schema.json`); change a value (for example `themes.basic.seeds.primary`) and run `yarn tokens:build` in `frontend/`. The builder validates schema, references and contrast pairs and derives both schemes; generated files go to the ignored `frontend/libs/project/basics-generated/`. It also writes tracked `design/tokens.report.md` and `design/tokens.email.json` (build-out paths: commit them with the source; `bin/starter-update.sh` regenerates them). Default tokens, schema and builder stay starter-owned. Guards: `frontend/tools/tokens/check.test.mjs`, `build.test.mjs`.

The optional roles `chart-1` and `chart-2` colour the two series of `bx-trend-chart` (#2615). Without them the starter's
values apply: the secondary and the primary palette, tone 50 in the light and 60 in the dark scheme. Both need 3:1 on
`admin-card`. If the two brand colours of a project look alike, give one of the roles another palette or tone.

The optional roles `diagram-line`, `diagram-accent`, `diagram-step` and `on-diagram-step` colour the diagrams of the
starter (#2609, #2716). Without them the starter's values apply as well, from the secondary and the primary palette of the
project. Lines and accents need 3:1 on `surface`, the number of a step 4.5:1 on its fill. `yarn tokens:build` names in
one line every optional role your file leaves out.

Optional `project.colors.<name>` adds a fixed colour with required light/dark values, optional
`on` text colour (4.5:1), and `use: ground|graphic` (informational or 3:1 against `surface`).
See [project colours and working dark variants](../build-out-guide.md#project-colours-and-dark-in-component-scss)
for the schema shape, generated utilities and the pseudo-element selector restriction.

## Brand: fonts, logo, favicons, banner, icons

Optional `typography.smoothing` in `design/tokens.json` accepts `"auto"` (default) or `"antialiased"`.
The latter applies `-webkit-font-smoothing: antialiased` and `-moz-osx-font-smoothing: grayscale` once on
the document root through the shared generated stylesheet, in both website and admin. It therefore also
covers project components. Omission and explicit `"auto"` produce byte-identical output. Rendering support
depends on the browser and operating system. The style guide's Basics → Typography section shows the active value.

The legal index and rich-text link lists explicitly wrapped in `<nav>` suppress automatic hyphenation;
navigation values use `overflow-wrap: break-word` as an oversized-word fallback. Links in prose lists retain inherited hyphenation.
Table label cells use the same fallback with `hyphens: none`: words retain their intrinsic minimum width,
so wide tables scroll inside their own box. In a constrained column an oversized word may break without hyphens.
Label links follow the same rule.
Running text keeps its existing hyphenation rules.

A build-out rebrands completely without a starter file. Colours and font families are values of `design/tokens.json`; everything else lies in `frontend/libs/project/brand/` (a build-out path under `frontend/libs/project/**`), all of it optional. `yarn tokens:build` validates the directory (`frontend/tools/brand/build.mjs`) and writes the result to the ignored `libs/project/basics-generated/`; the starter supplies default assets, Jost, an inline logo and icons.

The brand set includes `assets/brand/mail/logo.png`: an opaque PNG on a white plate, 96 px high and at most 576 px wide. Its artwork is 64 px high with 16 px white padding. A build-out can supply `frontend/libs/project/brand/assets/mail/logo.png`. That file always takes precedence. Without it, the brand build keeps the starter PNG only if `brand.json` declares no logo. For an SVG `logo.full.light`, it generates the PNG with `vips` and `vipsheader`. Install vips or provide the PNG if either command is missing. A PNG or WebP `logo.full.light` requires a separate mail PNG. The brand build writes no output if generation fails or the selected PNG is missing, has the wrong dimensions or contains an alpha channel or transparency.

Mail displays it at 48 px high. The backend parameter `app.mail_logo_version` (default `1`, overridden in `config/project/services.yaml`) versions the fallback URL when the asset changes; a valid snapshotted HTTPS logo URL takes precedence. `yarn tokens:build` reads the PNG size of the effective mail logo (the file the brand build wrote: the build-out's `assets/mail/logo.png`, the one generated from `logo.full.light`, or the starter's when no logo is declared) and writes `logoWidth` (width at 48 px height, for classic Outlook) into `design/tokens.email.json`, so the width follows the build-out's logo after `tokens:build`; without the token the `width` attribute is omitted.

```text
frontend/libs/project/brand/
  brand.json                 fonts, logo and extra icons
  fonts/lexend/Lexend-latin-wght.woff2, OFL.txt      self-hosted variable fonts and their licence
  assets/favicon/*           replaces /assets/brand/favicon/* (the whole set: favicon.svg, favicon.ico, favicon-16/32/48/64/180/192/512.png, site.webmanifest)
  assets/banner/*            replaces /assets/brand/banner/* (the four basic-banner-{light,dark}-mode.{jpg,webp}, 2400 x 800)
  assets/header/logo.svg     any further file below /assets/brand/ (svg, png, ico, jpg, webp, webmanifest)
```

```jsonc
// brand.json
{
  "fonts": [
    {
      "family": "Lexend Variable",
      "dir": "lexend",
      "preload": true,
      "files": [{ "file": "Lexend-latin-wght.woff2", "weight": "100 900" }],
      "fallback": { "family": "Lexend Fallback", "local": ["Arial"], "sizeAdjust": "104%", "ascentOverride": "94%", "descentOverride": "25%", "lineGapOverride": "0%" },
    },
    { "family": "Inter Variable", "dir": "inter", "preload": true, "files": [{ "file": "Inter-latin-wght.woff2", "weight": "100 900" }] },
  ],
  "logo": { "full": { "light": "header/logo.svg", "dark": "header/logo-dark.svg", "width": 600, "height": 140 } },
  "icons": { "flag": "M480-200 L200-760 H760 Z" },
}
```

```jsonc
// design/tokens.json (excerpt): the families are the names above
"font": { "sans": { "family": "Inter Variable", "fallbacks": ["Inter Fallback", "system-ui", "sans-serif"], "source": "Inter (OFL 1.1)" },
          "heading": { "family": "Lexend Variable", "fallbacks": ["Lexend Fallback", "system-ui", "sans-serif"], "source": "Lexend (OFL 1.1)" }, ... }
```

```jsonc
// design/tokens.json (excerpt): one brand with light and dark, a labelled brand slot and an accent font
"color": { "brand": { "orange": "#5aabea", "blue": "#1d6fb8" },
           "brandLabels": { "orange": "Brand light blue", "blue": "Brand deep blue" }, "seed": { /* ... */ } },
"themes": { "basic": { "name": "Acme", "seeds": { /* ... */ }, "surface": { /* ... */ }, "heading": { /* ... */ },
                       "link": { /* ... */ }, "texture": { "tint": "#1d6fb8" } } },   // no indigo, terracotta or sunset
"font": { /* sans, heading, body, mono ... */
          "accent": { "family": "Caveat Variable", "fallbacks": ["cursive"], "source": "Caveat (OFL 1.1)" } }
// brand.json declares { "family": "Caveat Variable", "dir": "caveat", "files": [...] } as above; in a stylesheet: @apply font-accent;
```

- **Colours.** `color.seed` and the `themes` are the build-out's; `yarn tokens:build` derives both schemes and fails when a contrast pair (WCAG AA) cannot be reached. `color.brand` (`orange`, `blue`: the names are slots) holds the colours of the starter's inline logo; a build-out with its own logo image may leave them, a changed value must reach 3:1 on the backgrounds (brand orange alone may be exempt on light). `color.brandLabels` (optional, `orange` and `blue`) names the two slots in the style guide's Brand colours (for example "Brand light blue"); without it the style guide keeps its translated "Brand orange" and "Brand blue". `design/tokens.email.json` (mail colours, font stack, width, radius) follows the tokens; the mail templates read it at render time (`mail.colors.*`, `mail.fontFamily`, `mail.width`, `mail.radius`), so commit it after `yarn tokens:build`.
- **Themes.** `themes` in `design/tokens.json` declares the themes the project ships. `basic` is required (the default, the base of `:root`, and the brand of a build-out); `indigo`, `terracotta` and `sunset` are optional, and a build-out that wants one brand deletes the three entries. Only declared themes are built: tokens.css, the style guide, the report, the swatches and the init script of both `index.html` files contain nothing else, the public theme switcher offers only them, and with a single theme the switcher and the theme group of the appearance menu disappear (the light/dark choice remains). Every declared theme passes every contrast pair; there is no weaker check for a project theme. A stored `bx_theme` cookie that names a theme that is not declared is ignored and the default applies. `themes.basic.name` is the brand's name in the token file; the theme names that visitors read come from the texts `theme.switcher.<id>` and `styleguide.presets.<id>`.
- **Fonts.** Every family named in `design/tokens.json` must be a starter family (Jost, JetBrains Mono), a CSS generic family (`system-ui`) or declared in `brand.json` with an existing WOFF2 file and a licence file beside it; no family name is forbidden. A variable font needs the table `STAT`, otherwise Safari, iPhone and iPad draw all its weights thin; `yarn tokens:build` stops at such a file ([how to repair it](../fonts.md#a-variable-font-needs-stat)). Declared fonts are served at `/fonts/brand/<dir>/<file>` (website and admin), preloaded when `"preload": true`, and replace the Jost preload and face when no token uses Jost. `fallback` is the size-adjusted local face against layout shift. A family that no token uses is declared the same way; the accent font below is the token slot for a third family.
- **Accent font.** `font.accent` (optional, the shape of `font.sans`) is a third family for a script or display face. Its family is declared in `brand.json` like the others and becomes the variable `--bx-font-accent` and the Tailwind utility `font-accent` (`@apply font-accent;` in a component stylesheet, next to `font-heading` and `font-mono`). Without `font.accent`, `--bx-font-accent` and `font-accent` use the heading face.
- **Rhythm.** `layout.sectionGap`, `sectionGapMobile`, `statementGap`, `footerGap` and `footerGapMobile` are project-adjustable rhythm tokens in `design/tokens.json`. Their values are multiples of `space.unit` and must be steps in `space.scale`; a build-out may change them, including adding a step such as 17 to the scale and setting `layout.sectionGap` to 17. `py-section`, `py-section-mobile`, `gap-statement`, `py-footer` and `py-footer-mobile` follow these values.
- **Surface bands, sizes, frame (#1163, #1165).** Everything below is optional in `design/tokens.json`; without a key the starter look stays exactly as before (`build.test.mjs` pins the defaults). Roles: `band-muted` and `band-dark` are section surfaces with `on-band-muted`, `on-band-dark`, `on-band-dark-variant` (lead text, breadcrumbs) and `on-band-dark-link` (eyebrow, links); set them in `roles.light` and `roles.dark` like any role (for example `"band-dark": { "palette": "primary", "tone": 10 }`); a token file that does not list them gets the starter definitions. Every text and link pair on a band is in `contrast-pairs.json` (4.5:1) and corrected like the others. `<bx-page-head tone="dark" ...>` puts a content page head on the dark band (an `eyebrow` attribute projects a line above the heading; the breadcrumbs follow); `<bx-hero-section>` takes `eyebrow` and `badge` slots and a `[checklist]` input (`{ label, icon? }`, default icon `check_circle`). Sizes: `button.sm|md|lg` with `minHeight` and `paddingX` in px (defaults 32/12, 40/16, 48/24; an icon-only button is a square of the minimum height), for example `"button": { "md": { "minHeight": 44, "paddingX": 20 } }`. Shadow colour: `themes.<id>.shadow` `{ "light", "dark" }` replaces the black `shadow` role (all elevations and glass cards follow), for example navy at the opacity of the elevation. Page frame: `layout.frame` `{ "width": 1600, "elevation": "medium" }` turns the public shell into a centred 100 rem box with that shadow around the content column (`contentMaxWidth`); absent, nothing changes. Type: a style in `type.scale.display.styles` takes fractional `step` values (`0.7`) and an optional `stepMobile` (the step below md; without it the mobile rule drops steps); `layout.sectionGapMd` (a step of `space.scale`) is the section padding from md to lg, `sectionGap` applies from lg. Utilities for build-outs (#1310, #1253): `text-lead` (and `text-lead-m`) is the regular-weight lead, step 0.5 in the body face with weight 400 and the body line height; a `lead` style in `type.scale.display.styles` of the token file overrides these values. `weight-regular`, `weight-medium`, `weight-semibold` and `weight-bold` set the font weight (400, 500, 600, 700); Tailwind's `font-bold` stays refused.
- **Logo.** With `logo`, `bx-logo` (header, footer, admin) shows the image instead of the inline mark: `light` and an optional `dark` file below `assets/` (it follows the chosen scheme, or `prefers-color-scheme` with the choice "system", on the server as well), the size in px for the aspect ratio, the label as alt text. `wordmark` and `mark` are optional variants; missing ones fall back to `full`. The admin build contains the logo files and the two favicons only.
- **Favicons, manifest, mail logo.** The website and admin indexes retain their favicon URLs; the mail header uses the separate `/assets/brand/mail/logo.png`. Replace each set completely: a half set fails the build.
- **Banner.** `bx-brand-banner` reads the four `basic-banner-*` files; replace all four at 2400 x 800.
- **Icons.** `icons` adds Material Symbols Rounded paths (weight 300, viewBox `0 -960 960 960`, the `d` attribute of `@material-symbols/svg-300`) usable as `<bx-icon name="flag" />`; a starter icon of the same name wins.
- **Guards.** `tools/brand/build.test.mjs` rejects an unlicensed or non-WOFF2 font, an undeclared family, a missing or half set, a symbolic link, an SVG with a script or an event handler, and unsafe names; `tools/tokens/check.test.mjs` and `libs/core/basics/resolve.spec.ts` pass a second brand (navy `#0b2239`, blue `#1d6fb8`, Lexend and Inter) and pin the starter values on `design/tokens.default.json` only. The Jest specs of the starter read `libs/core/testing/no-brand.json`, so a build-out's `brand.json` cannot turn them red; a build-out tests its own logo with `BRAND_CONFIG`. The specs that name Indigo, Terracotta or Sunset skip themselves when `design/tokens.json` declares fewer themes (`libs/core/testing/starter-themes.ts`); `single-theme.spec.ts`, `build.test.mjs` and `resolve.spec.ts` cover the one-theme build-out.
- **Not covered.** The page `<title>` fallback and the web manifest names are the build-out's files (`assets/favicon/site.webmanifest`).

The public loader deep-merges Core texts with `frontend/libs/project/i18n/<locale>/pages.json`; Project values win. Keep identical, filled keys for every language the site offers (see [Site languages](site-languages.md)); files of languages that are switched off are neither required nor loaded. An offered language without the file takes each text from the first of these that has it: Core in that language, Project in the default language. A Core text you replaced in the default language only stays the Core text there. Guards: `translation-loader.spec.ts`, `frontend/libs/project/i18n/pages.spec.ts`, `tools/project-texts.test.mjs`. This does not cover the admin's separate catalogue.

The contact module keeps the texts of its two pages (`contact.page.*`, `contact.summary.*`) itself. A contact page of the
project loads them with `resolve: { contactTexts: resolveContactTexts }` on its route; a component on another page adds
`CONTACT_TEXTS` to its `providers`. Both come from `@basic/contexts/contact`, and values in `pages.json` still win.
Guard: `apps/public/src/app/project-contact-page.spec.ts`.

## Core type consumers and surface containers (#1977)

The optional styles in `type.scale.display.styles` are connected to core consumers:
`reading` styles the body of `bx-rich-text` (fallback `body-1`), including its own
`stepMobile` below `md`; `reading-quote` styles its blockquotes (fallback: the existing
plain or editorial quote). List markers and editorial buttons retain their existing colour
roles; button and step-marker sizes follow `reading` when declared.
`band-heading` styles the closing-band heading of `bx-contact-cta` (fallback `headline-3`,
including its phone step). `mark` styles breadcrumbs, listing-card dates, chips and footer
column headings. Without `mark`, each consumer retains its existing body, label, title,
compact or muted style. None of these optional styles is added to the starter token values.

`bx-contact-link` accepts `linkStyle="default" | "plain"` (default: `default`). The default
keeps its underline at rest; `plain` removes it at rest and underlines on hover and focus,
with the same visible keyboard focus ring. Use `plain` only for standalone contact ways
in a band or footer, each with an icon on its own line, where context identifies the links
(WCAG 1.4.1). Keep `default` for links in running text. The input controls decoration;
colours still follow `--bx-link`, `--bx-secondary` and `--bx-focus-ring` through the surface
contract below. The footer's separate `linkStyle: 'muted'` option also changes its headings
and quiet colour. Both contact styles are shown at `/en/styleguide/components/data#contact`.

```html
<ul data-surface="band-dark">
  <li>
    <bx-icon name="mail" />
    <bx-contact-link kind="email" linkStyle="plain" />
  </li>
</ul>
```

A project page can put `data-surface="band-dark"` on any container. It paints the dark
band and scopes surface, text, heading, link, control, border and focus roles to the on-band
roles. Buttons, contact links (including visited/active states), ordinary links and chips
(including selected/removable states) inherit these aliases. Optional `on-band-dark-fill`
and `on-band-dark-line` are used for container fills and borders; their fallbacks are
`band-dark-end` and `on-band-dark-variant`. Danger buttons keep their semantic error pair.
Every on-band foreground is checked on both band endpoints in both schemes, and foregrounds
on an optional fill are checked on that fill too. `data-surface="band"` uses the existing
light/muted `band-muted` and `on-band-muted` pair.
The starter footer applies the same attribute and shared CSS on its main area and, when
configured, its band-dark bottom bar; a separate inverse bar keeps its own surface.
Page heads with `tone="dark"` or `tone="dark-gradient"` apply it too, so projected post dates,
metadata, links and core controls inherit the same on-band roles across component boundaries.

```html
<section data-surface="band-dark">
  <h2>Project heading</h2>
  <a href="/en/contact">Contact</a>
  <bx-button>Continue</bx-button>
  <bx-chip label="Project" />
</section>
```

`CONTACT_FORM_OPTIONS` additionally accepts `fieldGap: 'compact' | 'default' | 'roomy'`.
These select token gaps 4, the existing density-dependent gap, and 8 respectively;
extra-field spans stay unchanged. `nameEmailRow: 'sm' | 'md' | 'lg' | 'never'`
makes the identity fields share a row from that viewport breakpoint or always stack.
Omitting it retains today's intrinsic wrapping of two fields with a 16 rem basis. Options
change only presentation: order, names, labels, validation and the no-JavaScript POST stay the same.
