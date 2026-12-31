import {
  missingProjectTexts,
  projectAdminRoutes,
} from '@basic/features/admin-layout/project-modules';
import { type Locale } from '@basic/i18n';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '@project/site';

import { PROJECT_ADMIN_MODULES } from './index';

import chapters from '#handbook/en';

/** The texts of a language the project wrote an `admin.json` for; undefined where it uses the default language. */
async function textsOf(locale: Locale): Promise<unknown> {
  const catalogue = (await import(`../i18n/${locale}/admin.json`).catch(() => undefined)) as
    | { default: unknown }
    | undefined;

  return catalogue?.default;
}

describe('the admin pages of the project modules', () => {
  it('follow the contract of a project module', () => {
    expect(() => projectAdminRoutes(PROJECT_ADMIN_MODULES)).not.toThrow();
  });

  it('link only to chapters in the generated handbook, including project overrides', () => {
    const ids = new Set(chapters.map(chapter => chapter.id));
    for (const { handbook } of PROJECT_ADMIN_MODULES) {
      if (handbook !== undefined) expect(ids).toContain(handbook);
    }
  });

  it.each(SITE_LOCALES)(
    'have every text in %s, where the project offers that language',
    async locale => {
      const texts = await textsOf(locale);
      const required = locale === SITE_DEFAULT_LOCALE || texts !== undefined;

      expect(required ? missingProjectTexts(PROJECT_ADMIN_MODULES, texts ?? {}) : []).toEqual([]);
    },
  );
});
