import { Injectable } from '@angular/core';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { DEFAULT_LOCALE, type Locale, isKnownLocale } from '@basic/i18n';
import { type Translation, type TranslocoLoader } from '@jsverse/transloco';

/**
 * Reads the catalogue the build-out wrote for one language. Where the build-out wrote none it fails, and how depends on
 * who runs it: the test runner rejects the promise, the production bundle looks the path up in a map of the files it
 * has and throws at once.
 */
export type ProjectCatalogue = (locale: Locale) => Promise<{ default: Translation }>;

// One dynamic import with the language in the path, relative to this file (a path alias cannot be expanded): the
// bundler adds the `admin.json` files the build-out wrote, one lazy chunk per language.
const loadProject: ProjectCatalogue = locale =>
  import(`../../../../libs/project/i18n/${locale}/admin.json`);

/**
 * The texts of the build-out's own modules (R-42-13). English is the one language a project module must be written
 * in, so it stands in for every language the build-out left out.
 */
export async function projectTexts(
  locale: Locale,
  load: ProjectCatalogue = loadProject,
): Promise<Translation> {
  for (const candidate of [locale, DEFAULT_LOCALE]) {
    try {
      // awaited inside the try: a source that throws at once and one that rejects both lead to the next candidate
      return (await load(candidate)).default;
    } catch {
      continue;
    }
  }

  return {};
}

/**
 * The catalogues of the admin app: the starter's (`AdminTranslationLoader`) and, under the key `project`, the
 * build-out's. They meet here, because a core library never imports the project's files.
 */
@Injectable({ providedIn: 'root' })
export class AdminAppTranslationLoader implements TranslocoLoader {
  private readonly starter = new AdminTranslationLoader();

  public async getTranslation(lang: string): Promise<Translation> {
    const locale = isKnownLocale(lang) ? lang : DEFAULT_LOCALE;
    const [texts, project] = await Promise.all([
      this.starter.getTranslation(locale),
      projectTexts(locale),
    ]);

    return { ...texts, project };
  }
}
