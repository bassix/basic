# Site languages

`bin/starter-init.sh <name> ...` initializes `SITE_NAME` and
`backend/config/project/services.yaml` (`app.site_name`) from the same project name. The backend parameter is the
seed source for fresh settings and therefore for `{{site.siteName}}` in legal templates. Change that parameter for
a different initial display name; it never replaces an existing settings row. After seeding, Settings › Identity
owns the runtime name; `SITE_NAME` is the frontend fallback before site settings are available.

The starter offers `en` (default), `de`, `pl`, `fr`, `es`, `nl`, `it`. A build-out narrows the set in `frontend/libs/project/site.ts`, for example five languages with German as the default:

```ts
export const SITE_LOCALES: readonly Locale[] = ["de", "en", "fr", "it", "nl"];
export const SITE_DEFAULT_LOCALE: Locale = "de";
```

The order of `SITE_LOCALES` is the order of the site (#3053): the language switch, the language tabs of the editors and the `hreflang` links follow it, and an editor opens in the first language, whatever the language of the admin interface. An address that names a language wins (`contentLocale`), and a language chosen in an open editor stays. An editor of your own takes the same choice from `editorLanguage` (`@basic/i18n`). `SITE_HEADER.languageOrder` still puts its languages first in the language switch.

A single language is valid, including a site without English: use `SITE_LOCALES = ['de']`
and the matching backend parameters. With one language the public header and footer render no
language menu or list. The page head still contains the offered language's `hreflang` and
`x-default`, both pointing to the appropriate page in the default language.

The apps apply it at start-up (`define-locales.ts`, `defineLocales` in `@basic/i18n`); an empty set, an unknown language or a default outside the set stops the start. Then `/` and unknown prefixes lead to the default (`Accept-Language` and the `bx_lang` cookie only count for offered languages), the language switch, `hreflang`/`x-default`, the translation loader and the content editors list exactly these languages, and a disabled prefix such as `/pl/...` is not a language: a disabled language code in the URL is treated as a page path in the default language (a German page with the slug `it` keeps working), and if no such page exists the not-found page answers, so `/es` becomes `/de/es` and ends in a 404 (#1222; guard `frontend/tools/ssr-locales.test.mjs`). The admin interface keeps all seven languages (`KNOWN_LOCALES`). The `project/i18n` text check requires exactly the offered languages. An offered language without `pages.json` still answers: it shows the core texts in that language, and the project's texts in the default language stand in for the keys the core does not have. The backend offers the same set: set it in `backend/config/project/services.yaml`. **Both must match**; `SiteLanguagesConfigTest` fails when `SITE_LOCALES`/`SITE_DEFAULT_LOCALE` and `app.locales`/`app.default_locale` differ. The public API (pages, blog, taxonomy, feeds), the sitemaps and all alternates then know only these languages and answer a disabled one with 404, as for an unknown one; the admin API keeps every stored translation visible and editable, nothing is deleted. The parameters also seed the settings of a fresh installation (`app:seed`, which never changes an existing row). A stack whose settings row was seeded earlier (for example with seven languages, default `en`, before the build-out narrowed them) keeps the old values: run `app:settings:sync-locales` once after the update (`bin/docker-exec.sh php bin/console app:settings:sync-locales --dry-run` shows the change, without `--dry-run` it applies it). It sets `locales` and `default_locale` from `app.locales`/`app.default_locale` and nothing else (site name, theme, switches and budgets stay), prints each value it changes, and does nothing when the row is in sync or does not exist yet. The theme seeds of a fresh installation stay NULL, so the tokens of `design/tokens.json` decide the colours of the site and of every mail (#1143); a row seeded before that keeps the old starter colours until `app:settings:reset-starter-theme` (`--dry-run` shows the change) sets each seed that still equals the exact old default (`#0f766e`, `#b45309`, `#4f46e5`) back to NULL and leaves chosen colours and every other field alone. The language fields can still be edited in the admin settings (identity). The site name of a fresh installation comes from `app.site_name` (default `Basic Demo`); a content set does not own the site identity, so an existing row's name is changed in the admin settings (identity):

```yaml
parameters:
  app.default_locale: "de"
  app.locales: ["de", "en", "fr", "it", "nl"]
  app.site_name: "Acme Shop"
```

Keep `frontend/libs/project/i18n/<locale>/pages.json` of disabled languages in the repository to avoid modify/delete conflicts when a starter release changes them. The translation loader requests Project texts only for offered languages: retained files can still be emitted as lazy build chunks, but are not requested or shown for disabled languages. If already deleted, follow the versioned conflict recovery in [Adopt a starter release](../../UPGRADING.md#adopt-a-starter-release); current `--keep-build-out` can preserve the deletion. The starter's own tests do not require disabled files: the backend test environment pins the starter languages (`backend/config/pins/test.yaml`, loaded after `config/project/*.yaml`), and the frontend specs that touch project texts iterate `SITE_LOCALES`. Tests about your configured languages read the configuration itself (`SiteLanguagesConfigTest` parses `config/project/services.yaml`); a test of yours that needs the container to see them overrides the parameters in its own kernel.

Guards: `SiteLanguagesConfigTest`, `PagesStructureContentTest` and `BlogApiTest` (disabled languages), `locales.spec.ts`, `language-redirect.spec.ts`, `locale-match.spec.ts`, `page-meta.spec.ts`, `site.spec.ts`, `pages.spec.ts`, `translation-loader-offered.spec.ts`.

The production bundle keeps the start-up import of the languages only because `frontend/package.json` lists `define-locales.ts` under `sideEffects`; `yarn ssr:locales` builds the public app with five languages and checks the server's switcher, `hreflang`, `x-default` and routing, and that a page the server cannot render answers 503 and never 404.
