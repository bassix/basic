import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES, defineLocales } from '@basic/i18n';
import { type Translation } from '@jsverse/transloco';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '@project/site';

import {
  AdminAppTranslationLoader,
  type ProjectCatalogue,
  projectTexts,
} from './translation-loader';

const ENGLISH = { services: { name: 'Services' } };
const POLISH = { services: { name: 'Usługi' } };

type Missing = 'rejects' | 'throws';

/**
 * A build-out that wrote these catalogues and no other. A missing one fails the way the test runner fails (a rejected
 * promise) or the way the production bundle fails (the lookup throws before there is a promise).
 */
function buildOutWith(
  files: Partial<Record<Locale, Translation>>,
  missing: Missing,
): ProjectCatalogue {
  return locale => {
    const catalogue = files[locale];

    if (catalogue !== undefined) return Promise.resolve({ default: catalogue });

    const problem = new Error(`No catalogue for ${locale}.`);

    if (missing === 'throws') throw problem;

    return Promise.reject(problem);
  };
}

describe.each<Missing>(['rejects', 'throws'])(
  'projectTexts, where a missing catalogue %s',
  missing => {
    it('reads the catalogue the build-out wrote for the language', async () => {
      const source = buildOutWith({ en: ENGLISH, pl: POLISH }, missing);

      expect(await projectTexts('pl', source)).toEqual(POLISH);
    });

    it('lets English stand in for a language the build-out left out', async () => {
      expect(await projectTexts('pl', buildOutWith({ en: ENGLISH }, missing))).toEqual(ENGLISH);
    });

    it('is empty where the project has no catalogue at all', async () => {
      expect(await projectTexts('pl', buildOutWith({}, missing))).toEqual({});
    });

    it('is empty when German is the default and only an English catalogue exists', async () => {
      const original = { locales: [...SUPPORTED_LOCALES], defaultLocale: DEFAULT_LOCALE };

      try {
        defineLocales({ locales: ['de'], defaultLocale: 'de' });

        expect(await projectTexts('de', buildOutWith({ en: ENGLISH }, missing))).toEqual({});
      } finally {
        defineLocales(original);
      }
    });
  },
);

describe('AdminAppTranslationLoader', () => {
  const original = { locales: [...SUPPORTED_LOCALES], defaultLocale: DEFAULT_LOCALE };

  beforeAll(() => {
    defineLocales({ locales: SITE_LOCALES, defaultLocale: SITE_DEFAULT_LOCALE });
  });
  afterAll(() => defineLocales(original));

  it.each([SITE_DEFAULT_LOCALE, 'xx'])(
    'adds the optional project catalogue of this tree under its own key to the starter texts (%s)',
    async lang => {
      const texts = await new AdminAppTranslationLoader().getTranslation(lang);

      const path = join(process.cwd(), 'libs/project/i18n', SITE_DEFAULT_LOCALE, 'admin.json');
      const catalogue = existsSync(path)
        ? (JSON.parse(readFileSync(path, 'utf8')) as Translation)
        : {};

      expect(texts['project']).toEqual(catalogue);
      expect(Object.keys(texts)).toEqual(expect.arrayContaining(['admin', 'mail', 'project']));
    },
  );
});
