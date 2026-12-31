import { Injectable } from '@angular/core';
import { contactCatalogue } from '@basic/contexts/contact/texts';
import {
  DEFAULT_LOCALE,
  type Locale,
  type ProjectCatalogue,
  isLocale,
  withProjectTexts,
} from '@basic/i18n';
import { type Translation, type TranslocoLoader } from '@jsverse/transloco';
import { SITE_LOCALES } from '@project/site';

type Catalogue = () => Promise<{ default: Translation }>;

// The catalogues are bundled lazily per language: the same code serves the browser and the SSR server without an HTTP
// round trip (a relative URL has no origin on the server). Namespaces: `core` (libs/core/i18n) is overridden by
// `project` (libs/project/i18n), see plan/10-foundation/12-frontend-init.md R-12-04.
const CORE: Record<Locale, Catalogue> = {
  en: () => import('@basic/i18n/en/core.json'),
  de: () => import('@basic/i18n/de/core.json'),
  pl: () => import('@basic/i18n/pl/core.json'),
  fr: () => import('@basic/i18n/fr/core.json'),
  es: () => import('@basic/i18n/es/core.json'),
  nl: () => import('@basic/i18n/nl/core.json'),
  it: () => import('@basic/i18n/it/core.json'),
};

// The project catalogues are one dynamic import with the language in the path, relative to this file (a path alias
// cannot be expanded). The bundler adds the `pages.json` files that exist, so a build-out that disables a language may
// delete its file (issue 1091). A configured language (`SITE_LOCALES`) without a file keeps the core texts, and the
// project's texts in the default language stand in for the rest (issue 2855). Still bundled, so the browser and the SSR
// server need no HTTP round trip.
const loadProject: ProjectCatalogue = locale =>
  import(`../../../../../libs/project/i18n/${locale}/pages.json`);

// The contact module loads the core texts of its pages itself and lets the texts of this loader win over them.
const contactTexts = async (locale: Locale): Promise<Translation> => ({
  contact: await contactCatalogue(locale),
});

export { mergeTranslations } from '@basic/i18n';

@Injectable({ providedIn: 'root' })
export class BundledTranslationLoader implements TranslocoLoader {
  public async getTranslation(lang: string): Promise<Translation> {
    const locale = isLocale(lang) ? lang : DEFAULT_LOCALE;
    const core = CORE[locale]().then(texts => texts.default);

    // A language the site does not offer is not routable and never requested at run time; it gets the core texts only.
    return SITE_LOCALES.includes(locale)
      ? withProjectTexts(locale, loadProject, core, () => contactTexts(locale))
      : core;
  }
}
