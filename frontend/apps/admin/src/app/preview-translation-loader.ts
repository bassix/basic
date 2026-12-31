import { Injectable } from '@angular/core';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { DEFAULT_LOCALE, isLocale, type ProjectCatalogue, withProjectTexts } from '@basic/i18n';
import { type Translation, type TranslocoLoader } from '@jsverse/transloco';

const loadProject: ProjectCatalogue = locale =>
  import(`../../../../libs/project/i18n/${locale}/pages.json`);

/** Used only by a mounted preview: the public texts of a configured language, as the website shows them. */
@Injectable()
export class PreviewTranslationLoader implements TranslocoLoader {
  public getTranslation(lang: string): Promise<Translation> {
    const locale = isLocale(lang) ? lang : DEFAULT_LOCALE;

    return withProjectTexts(
      locale,
      loadProject,
      new AdminTranslationLoader().getTranslation(locale),
    );
  }
}
