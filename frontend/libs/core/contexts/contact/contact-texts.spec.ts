import { TestBed } from '@angular/core/testing';
import { type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { resolveContactTexts } from './contact-texts';

const ROUTE = {} as ActivatedRouteSnapshot;
const STATE = {} as RouterStateSnapshot;

describe('resolveContactTexts', () => {
  it('rejects when the contact translation import rejects', async () => {
    const missing = new TypeError(
      'Failed to fetch dynamically imported module: https://example.test/chunk-contact.js',
    );

    jest.doMock('./i18n/de/contact.json', () => {
      throw missing;
    });
    try {
      TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
      await useLanguage('de');

      await expect(
        Promise.resolve(TestBed.runInInjectionContext(() => resolveContactTexts(ROUTE, STATE))),
      ).rejects.toBe(missing);
    } finally {
      jest.dontMock('./i18n/de/contact.json');
    }
  });

  it('loads contact texts and keeps existing overrides', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage('en');
    const texts = TestBed.inject(TranslocoService);
    texts.setTranslation({ page: { title: 'Custom Contact' } }, 'contact/en', { merge: true });

    await Promise.resolve(TestBed.runInInjectionContext(() => resolveContactTexts(ROUTE, STATE)));

    expect(texts.translate('contact.page.title')).toBe('Custom Contact');
    expect(texts.translate('contact.summary.print')).toBe('Print');
  });
});
