# Adding a public page

A page is code: a standalone Angular component, a route, texts in seven languages and optionally a navigation entry; there is no page builder. Paths in this section are relative to `frontend/`, commands run with `corepack yarn`. The reference page is `NotFoundPage` (`libs/core/templates/not-found/`).

1. **Component.** Standalone, `ChangeDetectionStrategy.OnPush`, signals, template file and SCSS file in `libs/project/pages/<name>/` (`<name>-page.ts`, `.html`, `.scss`, `.spec.ts`); pages every build-out needs go to `libs/core/pages-default/`. Compose from `@basic/templates` (`ContentSection`, `HeroSection`, `Tile`, `TileGrid`) and `@basic/components`. One level 1 heading, real landmarks, visible focus, text alternatives. Styles only through tokens: `@reference "#basic.css";` and Tailwind with `@apply` (no hex, no arbitrary values; `yarn lint:styles` rejects them). Every visible text is a translation key.
2. **Route.** A build-out declares the page's addresses in `PROJECT_PAGE_SLUGS` (`libs/project/pages/page-slugs.ts`), which registers the table with `definePageSlugs(PROJECT_PAGE_SLUGS)`. `libs/project/pages/routes.ts` imports `./page-slugs` first so the addresses are registered before routes are built (including in Jest), then adds the lazy-loaded route with `localizedRoutes('<page>', {...})` from `@basic/pages-default/legal` and SEO data. `serverRoutes` in `apps/public/src/app/app.routes.server.ts` reads the same table, so no starter file changes. While `make dev` runs, a new page takes effect at once; a changed address needs a restart of the frontend container, and the error message says so:

   ```ts
   // libs/project/pages/page-slugs.ts
   import { definePageSlugs, type PageSlugs } from '@basic/i18n';

   export const PROJECT_PAGE_SLUGS: Readonly<Record<string, PageSlugs>> = {
     studio: {
       en: 'studio', de: 'atelier', pl: 'pracownia', fr: 'atelier',
       es: 'estudio', nl: 'atelier', it: 'bottega',
     },
   };

   definePageSlugs(PROJECT_PAGE_SLUGS);

   // libs/project/pages/routes.ts
   import './page-slugs';
   import { localizedRoutes } from '@basic/pages-default/legal';

   // inside pageRoutes:
   ...localizedRoutes('studio', {
     loadComponent: () => import('./studio/studio-page').then(module => module.StudioPage),
     data: { seo: { titleKey: 'studio.title', descriptionKey: 'studio.description' } },
   }),
   ```

   A page in code owns its first address segment in every language, so managed content below that address is no longer reached. A starter page without localized addresses is added directly to `pageRoutes` and to `serverRoutes` in `apps/public/src/app/app.routes.server.ts` before the `:lang/**` entry, otherwise the server answers 404.

3. **Translations.** All seven languages with real translations: page texts in `libs/project/i18n/<locale>/pages.json` under a top-level key named after the page (`studio.title` and `studio.description` in the example), starter-needed texts in `libs/core/i18n/<locale>/core.json`; use `{{ 'studio.title' | transloco }}`. `libs/project/i18n/pages.spec.ts` fails on a missing or empty key, and the core spec files (`component-texts.spec.ts`, `display-texts.spec.ts`, `shell-texts.spec.ts`) do the same for the core catalogue.
4. **Navigation.** Add `{ labelKey: 'studio.title', path: 'studio' }` to `NAV_ITEMS`; the shell adds the language and marks the current page. The label comes from the page's texts in `pages.json` (step 3); `site.spec.ts` checks that every label has a text in every language of the site. Legal pages are core pages (R-41-02), routed from `@basic/contexts/website` (also exported through `@basic/pages-default/legal`) and linked via `LEGAL_LINKS`; the terms are linked and served only while "Show terms and conditions" is on in the admin, otherwise they answer 404.
5. **SEO.** `apps/public/src/app/seo/page-meta.ts` reads `data.seo` on every navigation (server-rendered and client) and writes `<title>`, `<meta name="description">` (at most 160 characters), the canonical URL and `hreflang` alternates for all seven languages plus `x-default` (`en`). `indexable: false` gives `noindex` and no canonical or alternates. The origin comes from the request, validated by `NG_ALLOWED_HOSTS`. `seo-routes.spec.ts` checks all pages.
6. **Images.** Media comes from the media library by a stable key: `<bx-picture key="start-hero" [priority]="true" />` (from `@basic/components`) renders a `<picture>` with the released WebP renditions as `srcset`/`sizes`, the pixel size, the alt text of the media metadata in the current language (`alt` overrides it; `priority` for the image of the first screen, otherwise lazy). Declare the key in `backend/config/project/media-keys.yaml` (same shape as the starter's `config/media-keys.yaml`: `keys: [{key, kind, required, description}]`); only declared keys are served, by `GET /api/media/by-key/{key}`, and only when the medium is ready and released (public). An undeclared or unknown key answers 404 and renders nothing; a declared key without a released image answers 200 with an empty `variants` list and renders nothing, so no failed request reaches the browser console (#1170). `media-keys.yaml` is a data file: the Kernel does not load it as container configuration (`Kernel::PROJECT_DATA_FILES`). The answer is cached publicly for 60 seconds, so a withdrawn image can stay visible for up to a minute; the lookup is cheap and the window is short, which is why it was not lowered further. A content set whose gallery `key` is not declared fails before anything is imported. `HeroSection` takes the photo in its `background` slot (`fit="cover"`, with a scrim for the text) and `Tile` in its `media` slot. Never put an image file into `assets/`, `libs/` or `apps/` for a page; decorative graphics are inline SVG in the component.

   ```yaml
   # backend/config/project/media-keys.yaml
   keys:
     - { key: start-hero, kind: image, required: false, description: "Start page hero photo" }
   ```

   ```html
   <bx-hero-section>
     <bx-picture background fit="cover" key="start-hero" [priority]="true" />
     <span heading>{{ 'home.title' | transloco }}</span>
   </bx-hero-section>
   <bx-tile icon="check_circle" [heading]="'home.tiles.a.title' | transloco">
     <bx-picture media key="tile-a" sizes="(min-width: 768px) 33vw, 100vw" />
     {{ 'home.tiles.a.text' | transloco }}
   </bx-tile>
   ```

   **Linked tile (#1198).** A `bx-tile` with `href` is clickable as a whole: one `<a>` (router link, or `external`; `fragment` and `preserveQuery` as before) is stretched over the tile with `::after`, named by `linkLabel` or else the heading; the focus ring sits on the tile and hover applies to the whole tile. The visible `linkLabel` and the arrow are the call-to-action inside that one link. Without `href` the tile is plain text. A linked tile must not contain other interactive elements (link, button, input) in its text or `media` slot; dev mode warns if it does.

   A content set provides the image: give a gallery entry of `set.json` the key, `{ "id": "start-hero", "key": "start-hero" }`, with `media/start-hero.webp|jpg` (alt texts and release as for every set image). Without `key` the library key is `demo-<set>-<id>`.

   **Documents.** A PDF of the media library (a catalogue, an offer) is linked, not embedded: use a key of `kind: document` (the starter declares `catalogue`; add more such as `{ key: offer-de, kind: document, required: false, description: 'Offer, German' }` in the same project manifest), upload the PDF in the media library, give it the key and release it (**Release preview**). `<bx-file-link key="catalogue">Download catalogue</bx-file-link>` renders a download link with the type and size (`PDF, 2.3 MB`); without content it shows the title of the document in the current language. The file is always an attachment; an unknown, undeclared, unreleased or revoked key renders nothing. The data comes from `GET /api/media/files/by-key/{key}`.

7. **Test.** A Jest spec next to the component that tests what a visitor sees (`provideRouter([])`, `provideTransloco` with `setTranslation`, `await fixture.whenStable()`). Then run `corepack yarn format`, `corepack yarn check`, `corepack yarn build` (within the `angular.json` budgets) and `corepack yarn ssr:smoke` (needs the build). Playwright specs for a core page go to `e2e/public/`; a build-out's own specs go to `libs/project/e2e/` (see [Adding build-out E2E specs](adding-build-out-e2e-specs.md)).
