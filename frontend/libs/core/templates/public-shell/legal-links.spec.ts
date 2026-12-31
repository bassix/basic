import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SiteApi, type SitePublic } from '@basic/api';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { type Observable, NEVER, firstValueFrom, of, throwError } from 'rxjs';

import { CoreTexts } from '../../testing/core-texts';
import { settle } from '../../testing/settle';

import { LEGAL_LINKS, LEGAL_SITE_TIMEOUT_MS, LegalLinks, TERMS_LINK } from './legal-links';
import { PublicFooter } from './public-footer/public-footer';

const SITE = {
  siteName: 'Ada Studio',
  defaultLocale: 'en',
  locales: ['en'],
  theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
  legal: { templateNotice: true, terms: false },
} as SitePublic;

const withTerms = (terms: boolean | undefined): SitePublic => ({
  ...SITE,
  legal: { templateNotice: true, ...(terms === undefined ? {} : { terms }) },
});

function setup(site: Observable<SitePublic>): { get: jest.Mock } {
  const get = jest.fn(() => site);

  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withFetch()),
      provideHttpClientTesting(),
      provideRouter([{ path: '**', children: [] }]),
      { provide: SiteApi, useValue: { get } },
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });

  return { get };
}

describe('LegalLinks', () => {
  it('lists the legal notice and the privacy policy, and the terms only while they are switched on', async () => {
    setup(of(withTerms(true)));
    const legal = TestBed.inject(LegalLinks);

    expect(await firstValueFrom(legal.terms$)).toBe(true);
    expect(legal.links()).toEqual([...LEGAL_LINKS, TERMS_LINK]);
    expect(LEGAL_LINKS.map(link => link.path)).toEqual(['legal-notice', 'privacy']);
    expect(TERMS_LINK).toEqual({ labelKey: 'shell.terms', path: 'terms' });
  });

  it.each([
    ['switched off', of(withTerms(false)), false],
    ['missing from an older backend', of(withTerms(undefined)), false],
    ['not readable', throwError(() => new Error('down')), null],
  ])('leaves the terms out while the setting is %s', async (_, site, terms) => {
    setup(site);
    const legal = TestBed.inject(LegalLinks);

    expect(await firstValueFrom(legal.terms$)).toBe(terms);
    expect(legal.links()).toEqual(LEGAL_LINKS);
  });

  it('asks the site once for the footer and the route, and gives up after the timeout', async () => {
    jest.useFakeTimers();
    try {
      const { get } = setup(NEVER);
      const legal = TestBed.inject(LegalLinks);
      const answer = firstValueFrom(legal.terms$);

      jest.advanceTimersByTime(LEGAL_SITE_TIMEOUT_MS);

      expect(await answer).toBeNull();
      expect(await firstValueFrom(legal.terms$)).toBeNull();
      expect(get).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('the footer with the legal links of the core', () => {
  async function footerLinks(terms: boolean): Promise<string[]> {
    setup(of(withTerms(terms)));
    await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
    const fixture = TestBed.createComponent(PublicFooter);

    fixture.componentRef.setInput('siteName', 'Ada Studio');
    fixture.componentRef.setInput('locale', 'de');
    fixture.componentRef.setInput('legalLinks', TestBed.inject(LegalLinks).links());
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/operator')
      .flush({ legalName: 'Ada Studio GmbH', contacts: {} });
    await settle(fixture);

    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('footer .columns a'))
      .map(link => link.getAttribute('href') ?? '')
      .filter(href => href.startsWith('/de/'));
  }

  it('links the terms under their German address only while they are switched on', async () => {
    expect(await footerLinks(true)).toEqual(['/de/impressum', '/de/datenschutz', '/de/agb']);
  });

  it('has no terms link while they are switched off', async () => {
    expect(await footerLinks(false)).toEqual(['/de/impressum', '/de/datenschutz']);
  });
});

describe('the labels of the legal links', () => {
  const texts = (locale: string): Record<string, Record<string, string>> =>
    JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'i18n', locale, 'core.json'), 'utf8'),
    ) as Record<string, Record<string, string>>;

  it.each(SUPPORTED_LOCALES)('%s translates every legal label, the terms included', locale => {
    for (const { labelKey } of [...LEGAL_LINKS, TERMS_LINK]) {
      const [group = '', key = ''] = labelKey.split('.');
      const text = texts(locale)[group]?.[key] ?? '';

      expect({ labelKey, filled: text.trim().length > 0 }).toEqual({ labelKey, filled: true });
    }
  });
});
