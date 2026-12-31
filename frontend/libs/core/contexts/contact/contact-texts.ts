import { inject, type Provider } from '@angular/core';
import { type ResolveFn } from '@angular/router';
import { mergeTranslations, SUPPORTED_LOCALES } from '@basic/i18n';
import {
  TRANSLOCO_SCOPE,
  type TranslocoScope,
  type Translation,
  TranslocoService,
} from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

/** The core texts of the contact pages in one language, without their key `contact`. */
export async function contactCatalogue(locale: string): Promise<Translation> {
  const data = (await import(`./i18n/${locale}/contact.json`)) as { default: Translation };
  return data.default;
}

/** Keep project overrides already loaded for the current language. */
function mergeContact(texts: TranslocoService, locale: string, data: Translation): Translation {
  return mergeTranslations(data, texts.getTranslation(`contact/${locale}`));
}

/** Keep project overrides already loaded for the current language. */
function catalogue(texts: TranslocoService, locale: string): () => Promise<Translation> {
  return async () => mergeContact(texts, locale, await contactCatalogue(locale));
}

/**
 * Loads the texts of the contact pages (`contact.page.*`, `contact.summary.*`) before a route renders. A build-out sets
 * it as `resolve: { contactTexts: resolveContactTexts }` on the route of its own contact page (issue 2599).
 * The parent locale resolver has loaded the global texts and activated the route language.
 * Await the same scoped cache entry as the page pipes before SSR can become stable.
 */
export const resolveContactTexts: ResolveFn<Translation> = async () => {
  // inject() only works synchronously, before the first await.
  const texts = inject(TranslocoService);
  const locale = texts.getActiveLang();
  const path = `contact/${locale}`;
  // Import before texts.load so a missing chunk rejects the navigation (issue 2807).
  const data = await contactCatalogue(locale);
  return firstValueFrom(
    texts.load(path, {
      inlineLoader: { [path]: () => Promise.resolve(mergeContact(texts, locale, data)) },
    }),
  );
};

/** The same texts for a component outside the contact routes: add it to the `providers` of the component. */
export const CONTACT_TEXTS: Provider = {
  provide: TRANSLOCO_SCOPE,
  useFactory: (): TranslocoScope => {
    const texts = inject(TranslocoService);
    return {
      scope: 'contact',
      loader: Object.fromEntries(
        SUPPORTED_LOCALES.map(locale => [locale, catalogue(texts, locale)]),
      ),
    };
  },
};
