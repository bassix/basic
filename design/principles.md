# Design principles

These rules apply to the public website, the admin area and the HTML e-mails of the starter. The style guide of the starter (`/<lang>/styleguide`) is their origin and the place where they are shown.

You change values in `design/tokens.json` only. This file names values by token or role name and never by hex or pixel, so it stays valid when a project replaces the colours or the type scale. The plan behind it is `plan/90-reference/93-design-system.md`.

## Tone of the texts

Every text on the site, in all seven languages, follows the same tone.

- **Clear.** Say what is, what happens or what the person does next. One idea per sentence.
- **Short.** Headlines have at most 12 words, sentences at most 20. Cut every word that does not change the meaning.
- **Second person.** Address the reader as "you", not "the user" or "customers". Use "we" only where a person or a company really speaks.
- **No marketing jargon.** No "revolutionary", "seamless", "cutting-edge", "solution" for a thing that has a name. Name the thing.
- **Actions are verbs.** A button says "Send message", not "Submit" or "OK".
- **Errors say what happened and how to fix it.** "The e-mail address needs an @." and not "Invalid input."
- **European formats.** Dates as `dd.MM.yyyy`, time on the 24-hour clock, decimal comma where the language uses it; English uses `en-GB`, never `en-US`.

Example: "Tell us your name. We greet you on the start page." Counterexample: "Leverage our seamless personalization engine to unlock a tailored experience."

## The seven principles

### 1. Hierarchy through scale

**Rule.** Size shows importance. Every text size comes from the type scale, so there are no in-between values. The website uses the `display` scale (`text-display-1`, `text-headline-1` to `text-headline-6`, `text-title`, `text-body-1`, `text-body-2`, `text-label`); the admin area uses the `dense` scale. Weight and colour support the size, they do not replace it.

**Example.** A section opens with `text-headline-2`, the text below it uses `text-body-1`, the caption uses `text-label`. The reader sees the order without any line or box.

**Counterexample.** A headline set to "a bit larger" with a hand-written size, or a section title that is the same size as the body text and only bold.

### 2. Space before lines

**Rule.** Separate sections with space, not with lines. Section spacing is `layout.sectionGap`, a multiple of `space.unit × 8`. Inside a section, use steps of `space.scale` such as `gap-4` or `gap-8`. A line is allowed only as a 1 px `outline` border around a header, card, table or form field.

**Example.** Two sections are separated by `layout.sectionGap`; the tiles inside a section sit on `bg-surface-variant` with a 1 px `outline` border and `gap-6` between them.

**Counterexample.** A horizontal rule between two sections, a bottom border on every list row, or a gap of 30 px that is not on the space scale.

### 3. One statement per section

**Rule.** A section makes one point: one claim or one action. Its headline has at most 12 words. Running text is limited by `layout.readingWidth` (72 characters) only in the body of blog and news articles. Everywhere else in the admin area and the style guide, text fills the width of its block and then wraps. If a section needs a second claim or a second action, it becomes a second section.

**Example.** "Tell us your name." as headline, one sentence of explanation, one button.

**Counterexample.** A section that explains pricing, announces a newsletter and lists three contact options under a 20-word headline that runs across the full page width.

### 4. Colour is a role, not decoration

**Rule.** Pick a role, never a colour. `primary` marks the action, `tertiary` the emphasis, `error`, `success`, `warning` and `info` a state; everything else is neutral (`surface`, `surface-variant`, `on-surface`, `on-surface-variant`, `outline`). A state is always also written as text or an icon, never only as colour.

**Example.** The one main button of a page is `bg-primary text-on-primary`. A failed upload shows `bg-error-container text-on-error-container` with the text "Upload failed. Try a smaller file."

Categorical colours mark categories, never state or action. A build-out may declare an ordered `categorical` group
for category badges, diagrams or illustrations; pair each background with its generated on-colour.

**Counterexample.** A secondary link in `tertiary` "to make it pop", a heading in `primary` because it looks nice, or a red dot as the only sign that something is wrong.

### 5. Motion with a purpose

**Rule.** Motion explains, welcomes or illustrates, nothing else. State changes (hover, focus, open, close) take `motion.duration.fast` or `motion.duration.base`, at most 200 ms. The greeting name appears once, with a letter reveal of `motion.duration.reveal` (500 ms). Motion that keeps running illustrates the one idea of its section and exists only inside a `bx-motion` scene: from the fixed kinds, with a pause button, still while it is off screen, never in the admin area or in e-mails. With `prefers-reduced-motion` all of this is off and the still frame is shown at once.

**Example.** A button changes its colour in `motion.duration.fast` with the `standard` curve; a dialog opens in `motion.duration.base`; a wheel turns slowly inside a `bx-motion` scene and stands as drawn under reduced motion.

**Counterexample.** Cards that fly in on every scroll, a 600 ms fade on a menu, a keyframe animation in a component stylesheet, a loop without a pause button, or an animation that keeps running with reduced motion switched on.

### 6. Accessibility is part of the definition

**Rule.** A component is not finished until it meets WCAG level AA: the pairs in `design/contrast-pairs.json` pass in light and dark, the `focus-ring` is visible on every interactive element, everything works with the keyboard alone, pages have landmarks (`header`, `nav`, `main`, `footer`) and the current page carries `aria-current`. Status needs text. Do not claim more than you checked.

**Example.** A text field has a visible label, its error is written as text next to it, and Tab shows the `focus-ring` on every control in both themes.

**Counterexample.** Placeholder text as the only label, a focus outline removed with `outline: none`, or a menu that opens on hover only.

### 7. Light and dark are both designed

**Rule.** Both schemes have their own tones in `roles.light` and `roles.dark`. Dark is not the light scheme inverted: surfaces are dark neutrals, the accent roles are lighter tones so that they keep their contrast, and text is not pure white. Both schemes are checked against the same pairs and both appear in every example of the style guide.

**Example.** `primary` is a dark tone on a light page and a light tone on a dark page; `on-primary` flips the other way, and both pass the pair `on-primary` on `primary`.

**Counterexample.** A CSS filter that inverts the page, or a dark scheme made by mirroring each light tone (`tone 100 - n`) without checking the result.

## Themes and surfaces

There are four themes (R-21-61): Basic (default), Indigo, Terracotta and Sunset, each in light and dark. A theme owns four seeds, the page background per scheme, the heading and link colours and the texture tint (`themes.<id>` in `tokens.json`). The logo is not part of a theme (R-21-54).

- **The background decides.** The roles `background` and `surface` are exactly `themes.<id>.surface.<scheme>` and are never moved by the contrast correction. Every other surface role (`surface-dim`, `surface-bright`, the five `surface-container-*`, `surface-variant`, `outline`, `outline-variant`, `inverse-surface`) is a tone of a palette with the hue and the (capped) chroma of that background, at the background tone plus a signed offset from `roles.<scheme>` in `tokens.json`. Light containers step darker than the paper, dark containers lighter than the graphite, so cards, header and footer sit in the colour world of the theme.
- **Text roles stay neutral.** `on-surface` and the other `on-*` roles come from the neutral palette of the theme seed; `heading`, `link` and `texture-tint` are fixed colours of the theme and are never corrected. A theme whose fixed colours cannot reach their pairs (`heading` and `link` on `background` and `surface-container-low`, 4.5:1) fails the build. The logo is corporate identity: it always shows `color.brand.orange` and `color.brand.blue`, there are no `logo.*` theme tokens and no `--bx-logo-*` variables. The brand colours are checked as pairs of kind `logo` in `contrast-pairs.json` (`brand-orange` and `brand-blue` on `background`, 3:1, graphical object, not text) and never corrected. A pair may list `exemptIn` schemes in which a miss is allowed: brand orange `#FF7900` on the light backgrounds (about 2.5:1, a logotype is exempt from WCAG 1.4.11) is reported as "exempt (brand)".
- **Texture and glass are tokens.** The page carries a static texture (`bg-texture`: two radial glows in `texture.tint` and the secondary role, an `feTurbulence` grain and a dot grid; `texture` in `tokens.json`, limits 6 % / 3 % / 2 % enforced by the schema). Cards, tiles and the header use `glass`: the role `glass` is the solid fallback fill, `glass.alpha` makes it translucent where `backdrop-filter` works, and `prefers-reduced-transparency` restores the solid fill. The contrast pairs on `glass` are evaluated on the solid fill; `glass-solid` forces it.
- **Depth on bands stays readable.** R-21-70 caps the page background; a component may use static, band-scoped layers in token colours. The optional `texture.bandDark` utility checks text on every overlap of its glows and grid at both gradient endpoints. The optional `glass.bandDark` checks the solid fallback under R-21-71 and restores it with reduced transparency. Heading accents check every colour stop on every declared ground. Elevation, filter shadows and blur may add depth; text glow and text shadow have no token because they reduce legibility. Configuration and utility names: [extension points](../docs/extension-points.md#optional-project-roles-and-depth).
- **Terracotta pastels.** The tertiary seed of Terracotta is the sand pastel `#e8be7d`, so `tertiary` and `tertiary-container` carry it. Values of that pastel palette: dark chart and status colours `--color-accent #b0e4bd`, `--color-secondary #6cbab1`, `--color-warning #e8be7d`, `--color-danger #ed9290`, `--color-info #a2c8e4`; light surfaces `--color-success-surface #e4f2e6`, `--color-warning-surface #fff2d5`, `--color-danger-surface #fde9e7`, `--color-info-surface #e6f1fb`.

## Type scale for Jost

Jost has an x-height of 0.46 em against about 0.55 em of the previous typeface, wider capitals and tighter default spacing, so the earlier values were re-tuned with renders in Chromium (colours untouched). Base size stays 16 px; the full table with the old values is in `docs/fonts.md`.

- **Body**: line height 1.5 to 1.6 and tracking 0.005 em for `body-1` and `body-2`, because a small x-height looks looser and Jost sets tight.
- **`body-2`**: step -1 to -0.5 (12.8 px to 14.3 px), because 12.8 px leaves a 5.9 px x-height.
- **Headings**: weight 700 for `display-1`, `headline-1` and `headline-2` (`headline-2` was 600), 600 below; tracking -0.01 em for `display-1` and `headline-1`, -0.005 em for `headline-2`, 0 below, because the earlier -0.02 em collides in Jost's wide bold.
- **`label`**: tracking 0.01 to 0.02 em, because small UI text needs more air.
- **Line lengths**: `layout.statementWidth` 42 to 37 ch (longest statement line 55 characters, limit 60) and `layout.readingWidth` 66 to 45 ch (longest reading line 70 characters, limit 72), because a `ch` is wide in Jost while its letters are narrow; measurements per locale are in `docs/fonts.md`.
- **Dense scale**: base 15 px (16 px from 1600 px wide), `small` 12 px, `eyebrow` 11 px at weight 600 and 0.12 em, `h1` and `h2` weight 600 with tracking -0.01 and -0.005 em, body tracking 0, to compensate the x-height and drop the tracking tuned for the previous typeface.
