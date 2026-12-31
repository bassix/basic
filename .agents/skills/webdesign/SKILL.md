---
name: webdesign
description: Visual and UX rules of basic for website, admin area and e-mail - principles, tokens as the single source, the reuse lookup, the admin UI system (page modes, hint text, dashboard grid, status badges, action controls, list with filter and pagination, the multi-language content editor), e-mail layout, style guide as contract. Use when designing, building or reviewing any screen, component, layout, hint, status, action, list, editor or mail template, and when choosing token values. Not for the designer procedure (see design-spec) or Angular details (see frontend).
---

# webdesign

Single sources: `plan/90-reference/93-design-system.md` (layers, tokens, themes, start page, style guide), `design/principles.md` (seven principles, tone of texts) and `design/ui-checklist.md` (defects that must not come back). Models for impact: Apple (calm, large type, one idea per section) and SpaceX (full screen, dark, minimal chrome). Colors and typeface always come from the project.

Work order for every UI change (#1355): the approved design spec for a new screen (skill `design-spec`), reuse lookup, tokens, style guide entry.

## Principles

1. Hierarchy through scale: only values from the type scale (`display` on the website, `dense` in the admin area).
2. Space before line: sections separate by spacing; lines only as a 1 px `outline` border (header, cards, tables, fields), never as a divider.
3. One statement per section: headline at most 12 words, line at most 60 characters, body at most 72.
4. Color is a role: primary = action, tertiary = emphasis, status = state, otherwise neutral. Never hex in a design, always the role name.
5. Motion with purpose: state changes at most 200 ms, the one-time letter reveal at most 500 ms, continuous motion only in a `bx-motion` scene (R-93-30 to R-93-32); `prefers-reduced-motion` disables transitions and reveals and shows each scene's complete still frame.
6. Accessibility is part of the definition: AA, visible focus, keyboard, landmarks, contrast checked in the token report.
7. Light and dark are both designed, not inverted.

## Copy

Check changed UI and copy in all seven languages, never only German and English. Use the formal register in running text and the language's standard concise verb form on buttons (`design/principles.md`).

## Tokens

Everything comes from `design/tokens.json` (seeds, font families, scale, `space.unit`, radii, elevation, motion, breakpoints, layout dimensions); AA is enforced in the build (`design/contrast-pairs.json`, `corepack yarn tokens:check`). A design names values as tokens (`text-display-1`, `bg-surface-variant`, `gap-8`), never pixels or hex; a missing value becomes a new token (skill `frontend` for the pipeline).

## Reuse before invent

Before designing or building a screen, look up what exists, in this order, and name what you found in the spec or the PR (#1355):

1. **Catalogue**: `ls frontend/libs/core/components frontend/libs/core/templates`; the style guide page `/<lang>/styleguide/components` lists every component with its group and where it is used (`frontend/tools/component-library.mjs`).
2. **Symbol**: `bin/graphify.sh query "Pagination"` for the file, its inputs and relations (class name = selector without `bx-`, in PascalCase); `bin/graphify.sh path "AdminBlogEditor" "LanguageStrip"` for how two parts connect (skill `graphify`).
3. **Reference screen**: `rg -l "<bx-pagination" frontend/libs/core/features` finds the screens that already use it (the graph does not follow templates). Open the accepted one in the browser and follow its structure.
4. **Pattern table** below for the admin area.

Nothing fits: a new component or pattern needs the designer's reason in the spec and in the PR, and a style guide entry. A building block a second area needs is extracted into `libs/core/components` or `libs/core/templates`, never copied or rebuilt (`plan/30-features/37-admin-extension.md`).

## Website

- The start page opens with the brand banner as the demo hero in a `<picture>` (`fetchpriority="high"`, no lazy loading, never cropped), then the welcome section with the letter reveal; LCP is the banner.
- Sticky header on every page, inline brand SVG logo (a build-out may override via the media keys `logo`/`logo-dark`; no text wordmark), four themes via `data-theme`, footer in three columns with masked contacts (`bx-contact-link`), content width from the layout tokens (`e2e/public/layout.spec.ts`).
- Sections have no minimum height; imagery is an abstract SVG from token colors or a media-library image by key, never a stock photo or an image file in the repository.
- A tile or card that leads somewhere is clickable as a whole (image and text), and gallery images open in `bx-lightbox`.

## Admin UI system

Same foundations as the website, denser and sober, no hero drama. Each row is binding; "Check" names what enforces it today.

| Pattern | Rule | Reuse | Check |
|---|---|---|---|
| Page width | Every page declares one mode: `workspace` (lists, tables, dashboard, editors with a preview), `form` (settings and single-record forms, at most two columns of fields) or `reading` (text only). No component sets a page width or gutter of its own. | `adminPage({ layout })` in `frontend/apps/admin/src/app/app.routes.ts`; tokens `layout.admin.*` | `frontend/e2e/native/layout-admin.spec.ts`; `design/ui-checklist.md` 1 and 11 |
| Hint and note text | A hint takes the content width of its page: bounded on a `form` page, full width on a `workspace` page. It never sets its own `max-w-reading` or `max-w-measure`. Short, `text-body-2 text-on-surface-variant`, directly at the thing it explains. The same holds for the style guide. | `hint` of `bx-form-field`; `bx-alert` for a note that needs attention | None yet: the layout check and principle 3 still hold running text to the reading measure; #1363 changes them, no other PR does |
| Dashboard | One regular grid; the tiles of a row share one height; numbers in `bx-admin-kpi-tile`, everything else in `bx-card`. | `frontend/libs/core/features/admin-dashboard/` | Frame at 390, 1024, 1440 and 3840 px by `layout-admin.spec.ts`; equal heights: none yet (#1363) |
| Status | `bx-badge` with text and a tone by meaning: `success` live or done, `warning` pending or needs attention, `info` scheduled or queued, `error` failed, `neutral` off or none. One `Record<State, BadgeTone>` per feature. The tone fills the whole badge; a badge is never wrapped in a second bordered shape. `bx-chip` is a value, filter or tag, never a state. | `STATUS_TONES` in `admin-contact/contact-data.ts`, `STATE_TONES` in `admin-users/users-data.ts` | Style guide `components/data#display-status`; principle 4 (state is also text) |
| Actions | Every action is a control, never plain text or a bare link: `bx-button` (`primary` once per view, `secondary`, `tertiary`, `danger` for destructive), `bx-icon-button` (its `label` is required) for row actions, `bx-menu-button` when a row has more actions than fit, `bx-button-group` for one choice. An action with an outside effect asks in `bx-dialog` and names the object. Success is a `bx-toast`, an error a `bx-alert` in place; a dialog closes when its job is done. | `frontend/libs/core/components/{button,icon-button,menu-button,button-group,dialog,toast,alert}` | R-37-04; style guide `components/actions` |
| List | `bx-action-bar` (search in `bx-search-field`, filters as `bx-select` in `bx-form-field`, status line, primary action) above a `bx-table` or a `ul` of rows; status views are `bx-tabs` with counts; a list with bulk actions wraps the bar in `bx-list-toolbar`, which puts them in the place of the filters so that no row ever moves (#2614), and selects the page in the head of the table or with `bx-list-select-all` above its cards; search and filters stand in `bx-list-filters` and what is set in `bx-active-filters` below the toolbar: on a phone the search stays, everything else opens in a dialog behind one button, and the chips stand above the rows, so the first row is on the first screen (#2640); every list that can grow has `bx-pagination`; the toolbar also shows the result of a bulk action (`[result]`), never an alert above the rows; `listResource` with `bx-list-rows` keeps the rows while the list loads again, `bx-skeleton` is for the first load, `bx-empty-state` with the next step, `bx-error-state` on failure. | Contact inbox (`admin-contact/admin-contact-inbox`), users (`admin-users`), content (`admin-content`) | API returns `items`, `total`, `page`, `pages` (R-37-03) |
| Editing per language | The content editor is the one pattern for anything written in several languages: language tabs (`bx-tabs`), state per language (`bx-language-strip`), body with a preview at 390, 1024 and 1440 px (`bx-blog-body-editor`), blocks (`bx-block-editor`), images through `bx-media-picker`, a leave guard. | `frontend/libs/core/features/admin-blog/admin-blog-editor` | Review against the reference screen; no automated check |
| Preview | Where the result is visual (page, mail, campaign), the preview sits beside the form from `lg`; wide screens keep that room for it instead of stretching inputs. | `bx-mail-preview`, the preview of `bx-blog-body-editor` | `design/ui-checklist.md` 11 |
| Values | People see localized labels and real values: no enum value, no ISO code, no dash where a value is missing but expected. | `frontend/libs/core/i18n/src/formatting.ts` | `design/ui-checklist.md` 8 |

## E-mail

Mails use the same token source with fixed values (`design/tokens.email.json`, validated by `frontend/tools/tokens/email-rules.mjs`). Every HTML mail extends `backend/templates/core/mail/base.html.twig`, fills its `content` block and takes header, footer, button and salutation from `_partials/`; colors and fonts come from `mail.*`, never as literals in a leaf template. Judge a mail in the style guide (`/<lang>/styleguide/email`) and in smtp4dev; a new mail layout needs a design spec, a change inside the existing layout reuses its patterns (skill `design-spec`).

## Style guide as contract

Every new component or template has a style guide entry in the same PR: when to use, example in light and dark, code (`frontend/libs/core/pages-default/styleguide/`). Admin patterns are shown under `templates#admin-layout` and on the `features` page. The themes section shows the four themes side by side; axe must stay empty.

## Checklist before acceptance

`design/ui-checklist.md` at 390, 1024 and 1440 px (layout changes also 3840 px) in light and dark, in all seven languages with long real-world values. Contrast report without red, Lighthouse mobile at least 90 performance and 100 accessibility, focus visible, reduced motion tested, 12-character name on one line, no hex outside tokens, every image with `alt` per language and `width`/`height`, logo tested in all four themes and both schemes.

Reflow tests apply 200 percent text sizing before the first paint through a stylesheet injected before navigation. Measure CLS on a production build with layout-shift sources recorded, waiting for hydration and fonts to be ready rather than using fixed waits.
