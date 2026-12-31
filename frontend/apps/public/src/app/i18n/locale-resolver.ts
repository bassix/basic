import { DOCUMENT } from '@angular/common';
import { inject } from '@angular/core';
import { type ActivatedRouteSnapshot, type ResolveFn } from '@angular/router';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@basic/i18n';
import { TRANSLOCO_LOADER, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, isObservable } from 'rxjs';

/**
 * Activates the language of the `:lang` route segment before the page renders: loads the catalogue, switches
 * Transloco and writes `<html lang>`, so the server-rendered markup carries the right language. Routes without a
 * language segment (not found) use the default language.
 */
export const localeResolver: ResolveFn<Locale> = async (route: ActivatedRouteSnapshot) => {
  const param = route.paramMap.get('lang');
  const locale = isLocale(param) ? param : DEFAULT_LOCALE;
  // inject() only works synchronously, so all dependencies are taken before the first await
  const transloco = inject(TranslocoService);
  const loader = inject(TRANSLOCO_LOADER, { optional: true });
  const document = inject(DOCUMENT);

  // Load via the loader before Transloco's fallback swallows a missing chunk (issue 2807).
  if (loader !== null && Object.keys(transloco.getTranslation(locale)).length === 0) {
    const loaded = loader.getTranslation(locale);
    const translation = isObservable(loaded) ? await firstValueFrom(loaded) : await loaded;

    await firstValueFrom(
      transloco.load(locale, { inlineLoader: { [locale]: () => Promise.resolve(translation) } }),
    );
  } else {
    await firstValueFrom(transloco.load(locale));
  }
  transloco.setActiveLang(locale);
  document.documentElement.setAttribute('lang', locale);

  return locale;
};
