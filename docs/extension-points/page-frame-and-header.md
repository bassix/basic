# Page frame and header

## Radio layout and compact page heads (issue 1415)

| Option                              | Type                          | Default     | Behaviour and precedence                                                                                                                                                                                                                      |
| ----------------------------------- | ----------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONTACT_FORM_OPTIONS.radioLayout`  | `'auto' \| 'column' \| 'row'` | `'auto'`    | Auto follows density (compact wraps, comfortable stacks). Explicit row/column wins over density without changing control sizing.                                                                                                              |
| `bx-radio-group.layout`             | `'auto' \| 'column' \| 'row'` | `'auto'`    | The same contract for standalone groups; the legend keeps its own row.                                                                                                                                                                        |
| `pageFrame.head.breadcrumbDensity`  | `'default' \| 'compact'`      | `'default'` | Compact label type and spacing; every ancestor stays visible and wraps. Forwarded by managed, legal and not-found heads. Separate from the admin ancestor-hiding `compact` input.                                                             |
| `pageFrame.head.breadcrumbTone`     | `'default' \| 'muted'`        | `'default'` | Ancestor links in a quiet colour without underline and in regular weight (underlined on hover); independent of the density. Forwarded by managed, legal and not-found heads.                                                                  |
| `pageFrame.head.mediaStackedHeight` | `'default' \| 'compact'`      | `'default'` | Contains the complete managed head picture within `layout.pageHeadMediaStackedMaxHeight`. Applies below `mediaBreakpoint` for beside media, at every width for below media. No picture means no reserved gap; `media: 'none'` still hides it. |

`bx-page-head.breadcrumbDensity` and `bx-breadcrumbs.density` also accept `'default' | 'compact'`. `bx-page-head.breadcrumbTone` and `bx-breadcrumbs.linkTone` accept `'default' | 'muted'` (not `tone`, which selects the surface).
The optional layout token is in px in the token file and emitted as rem (288 px / 18 rem when absent in older project files). Beside pictures keep their existing ratio and responsive source sizes.

Brand-neutral configuration (use the existing scoped route and shell providers):

```ts
{ provide: CONTACT_FORM_OPTIONS, useValue: { density: 'comfortable', radioLayout: 'row' } }
// In SITE_FOOTER:
pageFrame: {
  head: {
    breadcrumbDensity: 'compact', mediaStackedHeight: 'compact',
    media: 'beside', mediaBreakpoint: 'lg',
  },
}
```

Upgrade note: closing titles now balance, including the fallback contact box. The page-head lead, closing statement and second/accent line fill their allocated frame/grid track without an independent text-measure cap. Long text can wrap differently by default; article-body measures and frame widths stay in place.

## Page head picture and closing band options (issue 1429, 3.0.7)

All opt-in; unset, every page renders as before.

| Option                             | Type                     | Default     | Behaviour and precedence                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------- | ------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bx-page-head.mediaStackedHeight`  | `'default' \| 'compact'` | `'default'` | Caps any stacked picture in the hero slot within `layout.pageHeadMediaStackedMaxHeight`, complete and uncropped (`object-fit: contain`): a projected `img[hero]`, the `img` of a `picture[hero]` or a `bx-blog-teaser[hero]`. Stacked means `media: 'below'` at every width, or `'beside'` below `mediaBreakpoint`. The managed Page hands `pageFrame.head.mediaStackedHeight` to it. |
| `bx-page-head.mediaFrame`          | `'none' \| 'rounded'`    | `'none'`    | `rounded` follows the visible picture with `rounded-lg` and `shadow-medium`, including a capped stacked picture without letterbox bars. The managed Page always sets it; a build-out page that projects its own picture opts in per head.                                                                                                                                             |
| `pageFrame.closing.secondLineSpan` | `'equal' \| 3 \| 4`      | `'equal'`   | From lg the accent claim (`secondLineStyle: 'accent' \| 'accent-tilted'`) takes 3 or 4 of 12 parts of the band and the statement takes the rest, in the split and the stacked layout. Below lg and with a plain second line it changes nothing.                                                                                                                                       |
| `pageFrame.closing.leadSize`       | `'default' \| 'small'`   | `'default'` | `small` sets the lead (`textKey`) in the body-2 style at every width. Heading, second line, action and the fallback contact box are unchanged.                                                                                                                                                                                                                                        |

```html
<bx-page-head heading="Contact" mediaStackedHeight="compact" mediaFrame="rounded">
  <img hero src="/media/desk.jpg" width="1600" height="900" alt="A desk" />
</bx-page-head>
```

```ts
pageFrame: { closing: { titleKey: 'cta.title', secondLineKey: 'cta.claim', secondLineStyle: 'accent-tilted', secondLineSpan: 3, leadSize: 'small' } }
```

The head publishes the cap as inherited properties (`--bx-head-media-max-height`, `--bx-head-media-fit`, `--bx-head-media-ratio`); `bx-blog-teaser` reads them and `basics/_page-head.scss` applies them to a plain `img[hero]` and `picture[hero] > img`. The cap selectors have no specificity, so a page's own rule wins. For `mediaFrame="rounded"`, the head also publishes frame width, radius and shadow only while capped; the global frame rule outranks full-width image styles, so the frame follows the visible picture without letterbox bars. Beside the text or without a cap, the slot keeps its frame. `bx-blog-teaser.stackedHeight` and `besideBreakpoint` are deprecated and removed in the next minor: inside a `bx-page-head`, `stackedHeight` forwards to the head and `besideBreakpoint` has no effect (the head knows its `mediaBreakpoint`); outside a head both keep capping and restoring the ratio exactly as in 3.0.5. Guards: `page-head.spec.ts`, `basics/page-head.spec.ts`, `contact-cta.spec.ts`, and the geometry test "compact head and closing geometry".

## Closing band media key (issue 1325)

`pageFrame.closing.imageKey` names a declared media-library key and uses `bx-picture` with released responsive renditions, intrinsic dimensions, lazy loading, async decoding and an empty decorative alt. A nonblank key takes precedence over `imageUrl` while loading and when no released image exists; the static picture never flashes behind the keyed picture. Without a key, the existing sanitized `imageUrl`, `imageSrcset`, `imageWidth` and `imageHeight` options keep their behavior. Footer columns and closing content are unchanged.

## Room for the navigation beside a header button (issue 2683)

From 64 rem the bar shows the navigation. Entries that do not fit move behind its More button. If the button (`SITE_HEADER.cta`), an inline language switch or a claim leave less room than More alone needs, the bar shows its menu button instead of the navigation; the button and the other tools stay in the bar. The measured texts decide, in every language and at every text size, and there is nothing to set.

With `align: 'center'` the three columns are equally wide until the tools need more than a third of the bar. Then they take the room from the other two columns, so a long button no longer runs over the right edge of the page. A project stylesheet can use the same columns with `grid-cols-header-center`.

Before measurement, a crowded navigation scrolls horizontally inside its own column. Centred links start at the leading edge when they need more room, so both ends remain reachable by touch or keyboard. With scripting disabled, the single row header shows this list below the tools on narrow screens. Root links, the optional call to action and inline language links work directly. When the header uses a language menu, the standard footer offers direct language links. Submenu buttons, the drawer and the language and appearance menus still require JavaScript.

## Compact phone header (issue 1415)

| Option                    | Type                     | Default     | Behaviour and precedence                                                                                                                                                                 |
| ------------------------- | ------------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SITE_HEADER.phoneHeight` | `'default' \| 'compact'` | `'default'` | Below `sm`, compact uses `layout.headerHeightPhoneCompact`. From `sm`, the existing `layout.headerHeight` applies. A `bx-public-header.phoneHeight` input overrides the provided option. |

```ts
provideHeaderOptions({
  phoneHeight: "compact",
  logoCompact: "mark",
  layout: "two-row",
});
```

The bar, overlay space, anchor offsets and sticky offsets share the effective header height; the measured second row
is added once. Compact height is independent of navigation, account presence, logo variant, locale logo and scheme.
The optional `layout.headerHeightPhoneCompact` token defaults to 64 px (emitted as 4 rem) when an older project token
file omits it. Custom values must retain the 48 px menu target and exceed `layout.logoHeight`; if an older project uses
a taller logo, set this token before enabling compact height. No generated CSS or project token file needs editing
when the fallback fits. Omitted options preserve the existing height.

Examples: `/en/styleguide/templates#site-header-phone` shows single, two-row and focused headers with scoped providers;
`#site-header` keeps the default example and a live height selector. Previews never change global page offsets.
Other issue 1415 examples remain beside their default examples at `#site-footer-options`,
`/en/styleguide/forms#forms-radio-layout` and `/en/styleguide/components/data#content-page-compact`.
The visual suite registers these sections and a compact-height variant; reference capture is a separate release step.

## Closing component and phone footer claim (issue 1505)

`pageFrame.closing.component` accepts a standalone project component with no required inputs, like the component branch of `SITE_FOOTER.claim`. It replaces only the default closing body inside the existing band and content frame; its `titleKey` remains required and supplies the translated accessible section name. The project component owns its content and styling. Without a component, the existing heading, text, action and claim render as before.

`pageFrame.closing.padding: 'default' | 'none'` controls the section's own block padding. Omitted or `'default'` keeps `py-10 md:py-14` (40 px below md, 56 px from md with the starter tokens). Choose `'none'` when the project component owns the band's vertical spacing: the section then adds zero block padding at every width. The horizontal gutter and content frame remain. The option applies wherever the closing band is enabled: Pages (including the start page and Group overviews), posts, listings, topics, legal pages and the not-found page; Contact stays excluded. See the project-component example at `/en/styleguide/components/data#content-page-compact`.

`SITE_FOOTER.claimPosition: 'after-columns'` places the existing claim after the last footer column below md, in both brand layouts. From md the claim keeps its existing position. The hydrated footer moves one template in DOM order when the project's md breakpoint changes, without duplicate claims; server rendering and browsers without JavaScript retain the existing placement. Unset or `'default'` preserves current rendering.

## Component and frame options (issue 1979)

All additions are optional. The existing style guide pages demonstrate them beside the defaults.

| Component or option       | Values and behaviour                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bx-chip`                 | `size="lg"` adds the large touch target; `currentStyle="tinted"` keeps a primary hairline on the current tint; `variant="tag"` uses the small mono label and hairline.                                                                                                                                                                                                                   |
| `bx-view-switch`          | `variant="separate"` uses two round buttons without an outer border and an ink active state.                                                                                                                                                                                                                                                                                             |
| `bx-post-card`            | `surface="filled"`, `padding="spacious"`, `excerptTone="secondary"` and `dateStyle="mono-accent"` combine independently. Filled cards use the lifted surface role in dark mode.                                                                                                                                                                                                          |
| `bx-pagination`           | `variant="pill"` uses round 44 px numbered controls with a hairline and translated Back/Next pills. Destinations, keyboard behaviour and paging semantics stay the same.                                                                                                                                                                                                                 |
| `bx-page-head`            | `dateStyle="mono-accent"` uses the mono face and primary role; `eyebrowTone="primary"` or `"secondary"` selects a colour role. Dark heads use the corresponding dark-band roles. Eyebrow typography stays unchanged; breadcrumbs use the optional `mark` type role supplied by issue 1977. The same options are available under `pageFrame.head`.                                        |
| Legal and not-found heads | The 404 head accepts the key-based eyebrow and optional home breadcrumb from `pageFrame.head`. Its head and actions default to the wide content edge shared by the closing band; an explicit `head.align` still applies. Legal prose follows `pageFrame.bodyAlign`; `pageFrame.bodySize: 'small'` opts into body-2 prose.                                                                |
| `pageFrame.closing.on`    | Optional array of `page`, `post`, `listing`, `topic`, `legal`, `not-found`. `page` includes the shipped start page and Group overviews. Omitted means all these types. An empty array hides the band everywhere. Contact remains excluded. Every renderer uses the same component and policy; without a configured band, existing page/post contact boxes stay and other types add none. |

For content model v4, a translated page `eyebrow` takes precedence over `pageFrame.head.eyebrow`. Supply it in the page/post language front matter or as a listing node's language map; see [the v4 set contract](../content-model-v4.md#load-the-existing-set-format). Empty text falls back to the project option. V3 has no eyebrow field.

The web-agency demo supplies a translated eyebrow on Services and the blog listing in all seven languages.
