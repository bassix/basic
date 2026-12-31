# 3. Pages and content

## The situation

Alderbrook needs an "About" page, a few news posts and a studio page that shows the kiln and how firing works, with a layout no editor could assemble. It also wants the same content on every machine: a developer's laptop, the Dev preview and later production.

## What basic offers

A page is either editorial or code, and the team decides that first. Content sets and the navigation apply to both.

| Kind | Where it lives | Who changes it |
|---|---|---|
| Editorial page or post | The Content module in the admin area, in each enabled language | Staff, in the content editor |
| Code page | A component in `frontend/libs/project/pages/<name>/`, a route in `pageRoutes`, texts in `frontend/libs/project/i18n/<locale>/pages.json` | Developers, through a pull request |
| Content set | `fixtures/project/<set>/` with `set.json`, Markdown files and media | Developers; loaded with `make demo ARGS="--set <set>"` |
| Navigation | `NAV_ITEMS` in `frontend/libs/project/site.ts` | Developers |

Reference: [adding a public page](../extension-points/adding-a-public-page.md), [content sets](../build-out-guide.md#content-sets) with the [set format](../extension-points/project-content-sets.md), and the [content model](../content-model-v4.md).

## Why we solved it this way

A website builder would let staff arrange any layout. We decided against one, because a free layout editor produces pages that nobody tested at 390 px, in the dark scheme or with a screen reader, and it makes the design system optional. Editors write content into the structures the design provides, and a page that needs its own layout is code that passes the same checks as everything else. The content set has a related reason: content typed into one environment's admin area cannot be reviewed or reproduced, and a set in Git can.

## Example

The studio page gets localized addresses, so it is declared and registered once in `page-slugs.ts`, and `routes.ts` imports `./page-slugs` before building the route with `localizedRoutes`:

```ts
// frontend/libs/project/pages/page-slugs.ts
import { definePageSlugs, type PageSlugs } from '@basic/i18n';

export const PROJECT_PAGE_SLUGS: Readonly<Record<string, PageSlugs>> = {
  studio: { en: 'studio', de: 'atelier', pl: 'pracownia', fr: 'atelier', es: 'estudio', nl: 'atelier', it: 'bottega' },
};

definePageSlugs(PROJECT_PAGE_SLUGS);

// frontend/libs/project/pages/routes.ts
import './page-slugs';
import { localizedRoutes } from '@basic/pages-default/legal';

// inside pageRoutes:
...localizedRoutes('studio', {
  loadComponent: () => import('./studio/studio-page').then(module => module.StudioPage),
  data: { seo: { titleKey: 'studio.title', descriptionKey: 'studio.description' } },
}),
```

The server routes read the same table, so the build-out never edits the starter's `app.routes.server.ts`. The "About" page and the posts go into the set:

```sh
make demo ARGS="--set alderbrook --no-accounts --force"
```

## Through the factory

The studio page is a new screen, and a new screen starts with a design spec. A designer agent writes layout, reused components, states, the three widths and the copy, the Product Owner approves it with a `Design spec (approved):` line in the issue, and only then does a developer start. A spec takes less time than one review round about a layout nobody agreed on. The content set is a separate issue and needs none of this, which is one reason the two are not bundled.

## What we suggest

Write every visible text as a translation key from the start; `pages.spec.ts` fails on a missing or empty key in an enabled language. Add a reader test under `backend/tests/Project/` and a journey under `frontend/libs/project/e2e/` for the set, then set the repository variable `CI_E2E_CONTENT_SET`. Be careful with `--overwrite` on an environment people edit: it replaces the set's records, including what staff changed in them ([build, load and verify](../build-out-guide.md#build-load-and-verify)).

Next: [an own module](04-own-module.md).
