import { DEFAULT_LOCALE, type Locale } from './locales';
import { mergeTranslations } from './merge-translations';

type Texts = Record<string, unknown>;

/**
 * Reads the project's catalogue of a language: one `import()` with the language in the path. It is written in the app,
 * because a core library never imports the project's files.
 */
export type ProjectCatalogue = (locale: Locale) => Promise<{ default: Texts }>;

/**
 * The catalogue the project wrote for a language, or null where it wrote none (issue 2855). The bundler knows the
 * files: it turns the `import()` into a look-up among those that exist, and a language without a file throws there,
 * before there is a promise. A file that exists and cannot be loaded (a tab that was open across an update, issue
 * 2807) rejects its promise and stays a failure, so the promise is handed on here and never awaited. The test runner
 * has no such look-up: there a missing file rejects, and the tests of a project name an offered language without texts.
 */
function catalogueOf(load: ProjectCatalogue, locale: Locale): ReturnType<ProjectCatalogue> | null {
  try {
    return load(locale);
  } catch {
    return null;
  }
}

/**
 * The core texts of a language with the project's texts of that language over them. A language the project offers
 * without texts of its own keeps the core texts, and the project's texts in the default language stand in only for what
 * the core does not say: a core text the project replaced in the default language stays the core text here.
 * `moduleCore` reads core texts that a module loads later under its own key; only this case needs them.
 */
export async function withProjectTexts(
  locale: Locale,
  load: ProjectCatalogue,
  core: Promise<Texts>,
  moduleCore: () => Promise<Texts> = () => Promise.resolve({}),
): Promise<Texts> {
  const own = catalogueOf(load, locale);

  if (own !== null) {
    const [texts, project] = await Promise.all([core, own]);

    return mergeTranslations(texts, project.default);
  }

  const [texts, later, standIn] = await Promise.all([
    core,
    moduleCore(),
    catalogueOf(load, DEFAULT_LOCALE),
  ]);

  return mergeTranslations(standIn?.default ?? {}, mergeTranslations(later, texts));
}
