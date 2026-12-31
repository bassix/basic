# Fonts

This document records the two self-hosted fonts, how Jost is rebuilt and verified, and how to change the typeface. Both fonts are under the SIL Open Font License 1.1 and no font request leaves the origin.

| Role | Family in CSS | Font | Files |
|---|---|---|---|
| All text | `Jost Variable` | Jost 3.7 (Indestructible Type), the brand typeface by stakeholder decision | `frontend/assets/fonts/jost/Jost-latin-wght.woff2`, served as `/fonts/jost/Jost-latin-wght.woff2?v=<first 8 characters of the output sha256>` |
| Code | `JetBrains Mono Variable` | `@fontsource-variable/jetbrains-mono` 5.3.0 | `/fonts/jetbrains-mono/files/*-wght-normal.woff2` |

One font token (`font.sans` in `design/tokens.json`; `font.heading` and `font.body` are aliases `{ "use": "sans" }`) and one `@font-face` block serve all text. The identity settings may replace the typeface of headings and body at runtime (`theme.fontPreset`): `system` or `serif` (Georgia), system fonts only; `null` keeps Jost, code keeps JetBrains Mono. The resolver is `siteThemeRules` in `frontend/libs/core/basics/site-theme.ts`.

## Jost: source and rebuild

| Item | Value |
|---|---|
| Upstream | <https://github.com/indestructible-type/Jost>, commit `35f141c970538f1ed0f235789c19156b3ce2a762` (v3.7) |
| Source file | `fonts/Jost-VF.ttf`, sha256 `2723f6c11ca685c2fd2d90e77ffb7fb2a8138bbd46b6192fcbc566faa24cc9f5` |
| Licence text | `OFL.txt`, sha256 `3cc70947dfb71a1afa639b26efa7939e792c9dbf32652332aab57c356697f77b` |
| Output sha256 | `2f3e73bb784de10a543321fb66cbb5d7faee85267ebb6cca81cca76909c55abb` |

The output is one WOFF2 of about 39 kB: upright only, `wght` 100 to 900, Latin through Latin Extended-B plus punctuation, currency and arrows, layout features `kern`, `tnum`, `ss01`, no hinting, and a `STAT` table with the font's own weight names. `bash frontend/tools/fonts/build-jost.sh` downloads the pinned files, verifies the source checksums, instances and subsets the font with `fonttools==4.67.0` and `brotli==1.2.1` in a throwaway virtual environment and prints the output sha256, which must equal the value above. If a rebuild changes the bytes, record the new hash here and put its first 8 characters into the address (`?v=`) in both `index.html` files and in `frontend/tools/brand/build.mjs`; `frontend/tools/fonts.test.mjs` compares them with this file.

## Checks

- `yarn test:tools` (`tools/fonts.test.mjs`): WOFF2 signature, output sha256, `STAT` in every variable font of the starter (JetBrains Mono included), `OFL.txt` next to the font, Jost listed in `docs/versions.md`, a single `Jost Variable` face, no previous typeface left.
- `yarn tokens:build`: stops at a variable font of the project without `STAT` (next section).
- `yarn license:check`: every font folder under `frontend/assets/fonts/` needs `OFL.txt` (or `LICENSE`).
- `yarn ssr:smoke`: preload, stable font URLs (WOFF2 signature, `no-cache`) and licence files are served, no external resource is referenced.

## A variable font needs STAT

The table `STAT` names the weights of a variable font. WebKit takes a variable font without it for the old Apple format and converts the weights as for that format: in Safari, on iPhone and iPad, 400, 600 and 700 all look thin (#3065). Chromium draws such a file as meant, so no picture of the pipeline shows it. That is why it is an error in the build and not a warning.

Published variable fonts normally have `STAT`, JetBrains Mono from Fontsource as well. It usually gets lost when a font is subset. To repair a project font:

1. Take the file as its publisher offers it, or subset it again and keep the table (`pyftsubset` keeps `STAT` unless `--drop-tables` names it).
2. If the source has no `STAT` either, write one as `add_weight_names` in `frontend/tools/fonts/build-jost.py` does, with `buildStatTable` of fonttools.
3. Run `yarn tokens:build`, then look at the website in Safari or on an iPhone.

Give the repaired file a new name, in `brand.json` as well. Font files are served with `Cache-Control: no-cache`, but Safari takes a preloaded font that the running session has already read without asking again, so the old file would stay for at least one more page.

## Loading without a layout jump

`index.html` preloads the Jost file and the `@font-face` uses `font-display: swap`. Both faces are declared in an inline `<style>` of `index.html`, because the stylesheet arrives after first paint. The face `Jost Fallback` maps Arial (or Liberation Sans, Arimo) to Jost's metrics (`size-adjust: 95.7%`, `ascent-override: 111.8%`, `descent-override: 39.2%`, `line-gap-override: 0%`) and is the first token fallback, so a swap changes letter shapes, not line breaks. The e-mail token set omits the fallback face.

## Type scale and line lengths

Jost has an x-height of 0.46 em, wide capitals and tight default spacing, so the scale compensates: body line height `display.lineHeight` 1.6; `body-1` tracking 0.005 em; `body-2` 14.3 px (step -0.5) with tracking 0.005 em; `label` tracking 0.02 em; `display-1` and `headline-1` weight 700, tracking -0.01 em; `headline-2` 700 at -0.005 em; `headline-3`/`4` 600 at 0; dense admin scale base 15 px (16 px from 1600 px), body tracking 0, `h1` 600 at -0.01 em, `h2` 600 at -0.005 em, `small` 12 px, `eyebrow` 11 px 600 at 0.12 em.

`ch` is wide in Jost, so line-length tokens are tuned to the character limits, measured with the Linux Chromium of the Playwright image (the CI renderer): `layout.statementWidth` 37 ch (at most 60 characters, longest measured 55) and `layout.readingWidth` 45 ch (at most 72 characters, longest measured 70).

## Another typeface in a build-out

A build-out changes no starter file (R-41-01): it names its family in `design/tokens.json` (`font.sans`, or `font.heading` and `font.body` each with an own `family`), puts the self-hosted WOFF2 files and their licence into `frontend/libs/project/brand/fonts/<name>/` and declares them in `frontend/libs/project/brand/brand.json` (`docs/extension-points.md`, "Brand: fonts, logo, favicons, banner, icons"). `yarn tokens:build` (`tools/brand/build.mjs`) writes the preload links and `@font-face` rules into the `index.html` of the website and of the admin and serves the files at `/fonts/brand/`; Jost is not preloaded once no token uses it. The guard (`tools/brand/build.test.mjs`) requires every family of `design/tokens.json` to be self-hosted and licensed (a file with the `wOF2` signature and an `OFL.txt` or `LICENSE` beside it, `yarn license:check`) and forbids no family name.

## Changing the typeface of the starter

1. Put the new WOFF2 file(s) and licence file into `frontend/assets/fonts/<name>/`; adjust the `angular.json` assets entry and the preload `href` in `frontend/apps/public/src/index.html`.
2. Change `src` and `font-weight` of the one `@font-face` block in that file, recompute the fallback face metrics, change `font.sans` in `design/tokens.json` and run `yarn tokens:build`.
3. Replace the Jost row in `docs/versions.md` and this document, the hash and names in `frontend/tools/fonts.test.mjs`, the URLs in `frontend/tools/ssr-smoke.test.mjs`; remove `frontend/tools/fonts/` if Jost is no longer built.
4. Run `yarn test:tools`, `yarn license:check`, `yarn build:public && yarn ssr:smoke`, and re-check the type scale.
