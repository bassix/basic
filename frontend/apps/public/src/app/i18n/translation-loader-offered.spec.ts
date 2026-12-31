import { BundledTranslationLoader } from './translation-loader';

// A fixed set of offered languages, whatever libs/project/site.ts says: only these two have project texts here.
jest.mock('@project/site', () => ({ SITE_LOCALES: ['en', 'de'], SITE_DEFAULT_LOCALE: 'en' }));

describe('BundledTranslationLoader and the languages the site offers', () => {
  it('adds the project texts of an offered language', async () => {
    const translation = await new BundledTranslationLoader().getTranslation('de');

    expect(translation['home']).toBeDefined();
  });

  it('serves the core texts of a language the site does not offer, without reading its project file', async () => {
    // `pl` and `es` have no project file in a build-out that narrowed the languages
    for (const lang of ['pl', 'es']) {
      const translation = await new BundledTranslationLoader().getTranslation(lang);

      expect(translation['language']).toBeDefined();
      expect(translation['home']).toBeUndefined();
    }
  });
});
