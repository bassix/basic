import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PublicModuleState } from '@basic/api';
import { firstValueFrom, type Observable, of } from 'rxjs';

import { contactRoutes } from './module';
import { ContactPage } from './public/contact-page/contact-page';
import { ContactThanksPage } from './public/contact-thanks-page/contact-thanks-page';

describe('Contact routes', () => {
  const pageRoutes = contactRoutes([]);
  it('serves the localized contact address with the contact page, indexed, and the thanks address below it, not indexed', async () => {
    const contact = pageRoutes.find(route => route.path === 'kontakt');
    const thanks = pageRoutes.find(route => route.path === 'kontakt/danke');

    const seo = contact?.data?.['seo'] as {
      titleKey: unknown;
      descriptionKey: unknown;
      siteNameSuffix: unknown;
    };
    expect(typeof seo.titleKey).toBe('string');
    expect(typeof seo.descriptionKey).toBe('string');
    expect(seo.siteNameSuffix).toBe(true);
    expect(await contact?.loadComponent?.()).toBe(ContactPage);
    expect(thanks?.data).toEqual({ seo: { titleKey: 'contact.thanks.title', indexable: false } });
    expect(await thanks?.loadComponent?.()).toBe(ContactThanksPage);
  });

  it.each([
    ['active', true, undefined, 'private, no-store', null],
    ['off', false, 404, 'private, no-store', null],
    ['unknown', true, 503, 'no-store', '5'],
  ] as const)(
    'guards all localized addresses when state is %s',
    async (state, matched, status, cacheControl, retryAfter) => {
      const publicState = jest.fn(() => of(state));
      const response: ResponseInit = {};
      TestBed.configureTestingModule({
        providers: [
          { provide: RESPONSE_INIT, useValue: response },
          { provide: PublicModuleState, useValue: { publicState } },
        ],
      });
      expect(pageRoutes.map(route => route.path)).toEqual([
        'contact',
        'kontakt',
        'contacto',
        'contatti',
        'contact/thanks',
        'kontakt/danke',
        'kontakt/dziekujemy',
        'contact/merci',
        'contacto/gracias',
        'contact/bedankt',
        'contatti/grazie',
      ]);
      for (const route of pageRoutes) {
        delete response.status;
        delete response.headers;
        const match = route.canMatch?.[0] as () => Observable<boolean>;
        expect(await firstValueFrom(TestBed.runInInjectionContext(match))).toBe(matched);
        expect(publicState).toHaveBeenLastCalledWith('contact');
        expect(response.status).toBe(status);
        const headers = new Headers(response.headers);
        expect(headers.get('Cache-Control')).toBe(cacheControl);
        expect(headers.get('Retry-After')).toBe(retryAfter);
      }
    },
  );
});
