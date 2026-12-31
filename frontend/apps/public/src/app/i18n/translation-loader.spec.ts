import { DEFAULT_LOCALE } from '@basic/i18n';
import { SITE_LOCALES } from '@project/site';

import { BundledTranslationLoader, mergeTranslations } from './translation-loader';

describe('mergeTranslations', () => {
  it('lets the project namespace override the core namespace key by key', () => {
    const core = { a: { b: 'core', c: 'core' }, d: 'core' };
    const project = { a: { b: 'project' }, e: 'project' };

    expect(mergeTranslations(core, project)).toEqual({
      a: { b: 'project', c: 'core' },
      d: 'core',
      e: 'project',
    });
  });
});

describe('BundledTranslationLoader', () => {
  // The configured languages (libs/project/site.ts), not a fixed list of seven: a build-out may narrow them and delete
  // the project texts of the others (issue 1091).
  it('provides core and project texts for every configured language', async () => {
    const loader = new BundledTranslationLoader();

    for (const lang of SITE_LOCALES) {
      const translation = await loader.getTranslation(lang);

      expect(Object.keys(translation)).toEqual(
        expect.arrayContaining(['language', 'home', 'error']),
      );
    }
  });

  it('loads Italian core and project texts instead of falling back to English', async () => {
    const translation = await new BundledTranslationLoader().getTranslation('it');

    expect(translation['shell']).toEqual(
      expect.objectContaining({
        legalNotice: 'Note legali',
        privacy: 'Informativa sulla privacy',
        terms: 'Termini e condizioni',
      }),
    );
  });

  it('falls back to the default language for an unknown language', async () => {
    const loader = new BundledTranslationLoader();

    expect(await loader.getTranslation('xx')).toEqual(await loader.getTranslation(DEFAULT_LOCALE));
  });
});
