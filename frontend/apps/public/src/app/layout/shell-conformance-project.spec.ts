import '../i18n/define-locales';

import { TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { SITE_FOOTER } from '@project/shell';
import { SITE_HEADER, SITE_LOCALES } from '@project/site';

import { shellConformance, shellFixture } from '../../../../../libs/core/testing/shell-fixture';
import { BundledTranslationLoader } from '../i18n/translation-loader';

jest.mock('@project/site', () => ({
  ...jest.requireActual<Record<string, unknown>>('@project/site'),
  SITE_LOCALES: ['de'],
  SITE_DEFAULT_LOCALE: 'de',
}));
jest.mock(
  '../../../../../libs/project/i18n/de/pages.json',
  () => ({
    consent: { settings: 'Datenschutzauswahl ändern' },
  }),
  { virtual: true },
);

it('uses the project locale configuration and its override of the core control label', async () => {
  const context = await shellFixture(SITE_HEADER, SITE_FOOTER, 'de', BundledTranslationLoader);

  expect(SUPPORTED_LOCALES).toEqual(['de']);
  expect(TestBed.inject(TranslocoService).translate('consent.settings')).toBe(
    'Datenschutzauswahl ändern',
  );
  expect(await shellConformance(context, 'de', SITE_LOCALES)).toEqual([]);
});
