import '../i18n/define-locales';

import { SITE_FOOTER } from '@project/shell';
import { SITE_HEADER, SITE_LOCALES } from '@project/site';

import { shellConformance, shellFixture } from '../../../../../libs/core/testing/shell-fixture';
import { BundledTranslationLoader } from '../i18n/translation-loader';

/** Runs against the build-out's actual configuration, not the starter's default components. */
describe('configured public shell conformance', () => {
  it.each(SITE_LOCALES)('keeps the obligations in %s, also on focused pages', async locale => {
    const context = await shellFixture(SITE_HEADER, SITE_FOOTER, locale, BundledTranslationLoader);

    expect(await shellConformance(context, locale, SITE_LOCALES)).toEqual([]);
  });
});
