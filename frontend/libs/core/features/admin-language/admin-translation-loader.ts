import { Injectable } from '@angular/core';
import { DEFAULT_LOCALE, type Locale, isKnownLocale } from '@basic/i18n';
import { type Translation, type TranslocoLoader } from '@jsverse/transloco';

type Catalogue = () => Promise<{ default: Translation }>;

// Bundled per language like the website: `core` for the shared components, `admin` (R-32-03) under the key `admin`.
const CORE: Record<Locale, Catalogue> = {
  en: () => import('@basic/i18n/en/core.json'),
  de: () => import('@basic/i18n/de/core.json'),
  pl: () => import('@basic/i18n/pl/core.json'),
  fr: () => import('@basic/i18n/fr/core.json'),
  es: () => import('@basic/i18n/es/core.json'),
  nl: () => import('@basic/i18n/nl/core.json'),
  it: () => import('@basic/i18n/it/core.json'),
};

export const ADMIN: Record<Locale, Catalogue> = {
  en: () => import('@basic/i18n/en/admin.json'),
  de: () => import('@basic/i18n/de/admin.json'),
  pl: () => import('@basic/i18n/pl/admin.json'),
  fr: () => import('@basic/i18n/fr/admin.json'),
  es: () => import('@basic/i18n/es/admin.json'),
  nl: () => import('@basic/i18n/nl/admin.json'),
  it: () => import('@basic/i18n/it/admin.json'),
};

const MAIL: Record<Locale, Catalogue> = {
  en: () => import('@basic/i18n/en/mail.json'),
  de: () => import('@basic/i18n/de/mail.json'),
  pl: () => import('@basic/i18n/pl/mail.json'),
  fr: () => import('@basic/i18n/fr/mail.json'),
  es: () => import('@basic/i18n/es/mail.json'),
  nl: () => import('@basic/i18n/nl/mail.json'),
  it: () => import('@basic/i18n/it/mail.json'),
};

@Injectable({ providedIn: 'root' })
export class AdminTranslationLoader implements TranslocoLoader {
  public async getTranslation(lang: string): Promise<Translation> {
    const locale = isKnownLocale(lang) ? lang : DEFAULT_LOCALE;
    const [core, admin, mail] = await Promise.all([
      CORE[locale](),
      ADMIN[locale](),
      MAIL[locale](),
    ]);

    return { ...core.default, admin: admin.default, mail: mail.default };
  }
}
