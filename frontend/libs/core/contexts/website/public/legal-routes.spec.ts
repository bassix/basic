import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  type CanActivateFn,
  provideRouter,
  Router,
} from '@angular/router';
import { LEGAL_SLUGS, SUPPORTED_LOCALES } from '@basic/i18n';
import { LegalLinks } from '@basic/templates';
import { firstValueFrom, isObservable, type Observable, of } from 'rxjs';

import { legalRoutes, termsSwitchedOn } from '../module';

import { LegalPage } from './legal-page';

/** Runs the guard of a legal route for `/<lang>/<slug>?<query>#<fragment>`; `true` or the address it leads to. */
function guard(lang: string, slug: string, fragment: string | null = null): true | string {
  const route = legalRoutes.find(candidate => candidate.path === slug);
  const check = route?.canActivate?.[0] as CanActivateFn;
  const snapshot = {
    parent: { paramMap: new Map([['lang', lang]]) },
    url: [{ path: slug }],
    queryParams: { utm: 'a' },
    fragment,
  } as unknown as ActivatedRouteSnapshot;
  const result = TestBed.runInInjectionContext(() => check(snapshot, {} as never));

  return result === true ? true : TestBed.inject(Router).serializeUrl(result as never);
}

/** Whether the terms route matches while the site says `terms`, and the status the server render answers with. */
async function terms(
  on: boolean | null,
  server = true,
): Promise<{ matches: boolean; status: number }> {
  const response = { status: 200 };

  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: LegalLinks, useValue: { terms$: of(on) } },
      ...(server ? [{ provide: RESPONSE_INIT, useValue: response }] : []),
    ],
  });
  const result = TestBed.runInInjectionContext(() => termsSwitchedOn({}, [], {} as never));
  const matches = isObservable(result)
    ? await firstValueFrom(result as Observable<boolean>)
    : (result as boolean);

  return { matches, status: response.status };
}

describe('legalRoutes', () => {
  it.each(Object.entries(LEGAL_SLUGS))(
    'serves the legal page %s under its slug in each of the seven languages',
    async (page, slugs) => {
      for (const locale of SUPPORTED_LOCALES) {
        const route = legalRoutes.find(candidate => candidate.path === slugs[locale]);

        expect(route?.data?.['slug']).toBe(page);
        const seo = route?.data?.['seo'] as {
          titleKey: unknown;
          descriptionKey: unknown;
          siteNameSuffix: unknown;
        };
        expect(typeof seo.titleKey).toBe('string');
        expect(typeof seo.descriptionKey).toBe('string');
        expect(seo.siteNameSuffix).toBe(true);
        expect(await route?.loadComponent?.()).toBe(LegalPage);
        expect(route?.canMatch).toEqual(page === 'terms' ? [termsSwitchedOn] : undefined);
      }
    },
  );

  it('lists the legal notice, the privacy policy and the terms, each slug once', () => {
    expect(legalRoutes.map(route => route.path)).toEqual([
      ...new Set(Object.values(LEGAL_SLUGS['legal-notice'])),
      ...new Set(Object.values(LEGAL_SLUGS.privacy)),
      ...new Set(Object.values(LEGAL_SLUGS.terms)),
    ]);
  });

  describe('a legal slug of another language', () => {
    beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

    it('passes the slug of the language of the address', () => {
      expect(guard('de', 'impressum')).toBe(true);
      expect(guard('en', 'privacy')).toBe(true);
      expect(guard('nl', 'algemene-voorwaarden')).toBe(true);
      expect(guard('it', 'note-legali')).toBe(true);
    });

    it('leads an old English address to the localized one, with query and fragment', () => {
      expect(guard('de', 'legal-notice')).toBe('/de/impressum?utm=a');
      expect(guard('fr', 'privacy', 'section-2')).toBe('/fr/confidentialite?utm=a#section-2');
      expect(guard('en', 'datenschutz')).toBe('/en/privacy?utm=a');
      expect(guard('it', 'privacy')).toBe('/it/informativa-privacy?utm=a');
      expect(guard('de', 'terms')).toBe('/de/agb?utm=a');
    });
  });

  describe('the terms switch', () => {
    it('matches while the terms are switched on', async () => {
      expect(await terms(true)).toEqual({ matches: true, status: 200 });
    });

    it('does not match while they are off, so the not-found page renders, and the server answers 404', async () => {
      expect(await terms(false)).toEqual({ matches: false, status: 404 });
    });

    it('does not match in the browser either, where there is no response to set', async () => {
      expect(await terms(false, false)).toEqual({ matches: false, status: 200 });
    });

    it('lets the page decide while the settings cannot be read', async () => {
      expect(await terms(null)).toEqual({ matches: true, status: 200 });
    });
  });
});
