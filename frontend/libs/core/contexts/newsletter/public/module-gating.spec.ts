import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { NewsletterOffer } from './newsletter-offer';
import { NewsletterSection } from './newsletter-section';
import { NewsletterSignup } from './newsletter-signup';

const RENDERS = [
  [NewsletterSection, 'server'],
  [NewsletterSignup, 'server'],
  [NewsletterSection, 'browser'],
  [NewsletterSignup, 'browser'],
] as const;

describe('newsletter module', () => {
  it.each(RENDERS)(
    '%p on %s treats a 404 offer as unavailable without starting signup or token requests',
    async (component, platform) => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideRouter([]),
          provideCoreTexts(),
          { provide: PLATFORM_ID, useValue: platform },
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent<NewsletterSection | NewsletterSignup>(component);
      const http = TestBed.inject(HttpTestingController);
      fixture.detectChanges();
      http.expectOne('/api/site').flush({ modules: ['newsletter'] });
      fixture.detectChanges();
      http
        .expectOne('/api/newsletter/lists')
        .flush(
          { type: 'about:blank', title: 'Not Found', status: 404 },
          { status: 404, statusText: 'Not Found' },
        );
      fixture.detectChanges();
      expect(TestBed.inject(NewsletterOffer).available()).toBe(false);
      expect((fixture.nativeElement as HTMLElement).children).toHaveLength(0);
      http.expectNone('/api/forms/token');
      http.expectNone(request => request.url.startsWith('/api/newsletter'));
      http.verify();
    },
  );

  it.each(RENDERS)(
    '%p on %s renders no content and makes no module request while state is pending, missing, off or failing',
    async (component, platform) => {
      for (const state of ['missing', 'off', 'failing'] as const) {
        TestBed.configureTestingModule({
          providers: [
            provideHttpClient(),
            provideHttpClientTesting(),
            provideRouter([]),
            provideCoreTexts(),
            { provide: PLATFORM_ID, useValue: platform },
          ],
        });
        await useLanguage();
        const fixture = TestBed.createComponent<NewsletterSection | NewsletterSignup>(component);
        const http = TestBed.inject(HttpTestingController);
        fixture.detectChanges();
        const site = http.expectOne('/api/site');
        const root = fixture.nativeElement as HTMLElement;
        expect(root.children).toHaveLength(0);
        http.expectNone(request => request.url.startsWith('/api/newsletter'));
        http.expectNone('/api/forms/token');
        site.flush(
          state === 'missing' ? {} : { modules: [] },
          state === 'failing' ? { status: 503, statusText: 'Unavailable' } : {},
        );
        fixture.detectChanges();
        expect(root.children).toHaveLength(0);
        http.expectNone(request => request.url.startsWith('/api/newsletter'));
        http.expectNone('/api/forms/token');
        http.verify();
        TestBed.resetTestingModule();
      }
    },
  );

  it.each(RENDERS)(
    '%p on %s trusts the server offer and requests no token while sending or public lists are unavailable',
    async (component, platform) => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideRouter([]),
          provideCoreTexts(),
          { provide: PLATFORM_ID, useValue: platform },
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent<NewsletterSection | NewsletterSignup>(component);
      const http = TestBed.inject(HttpTestingController);
      fixture.detectChanges();
      http.expectOne('/api/site').flush({ modules: ['newsletter'] });
      fixture.detectChanges();
      http.expectOne('/api/newsletter/lists').flush({ available: false, lists: [] });
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).children).toHaveLength(0);
      http.expectNone('/api/forms/token');
      http.verify();
    },
  );

  it.each([NewsletterSection, NewsletterSignup])(
    '%p shares the available offer with its form during SSR without requesting a token',
    async component => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideRouter([]),
          provideCoreTexts(),
          { provide: PLATFORM_ID, useValue: 'server' },
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent<NewsletterSection | NewsletterSignup>(component);
      const http = TestBed.inject(HttpTestingController);
      fixture.detectChanges();
      http.expectOne('/api/site').flush({ modules: ['newsletter'] });
      http.expectOne('/api/newsletter/lists').flush({
        available: true,
        lists: [{ id: 'public', key: 'news', names: { en: 'News' } }],
      });
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('bx-skeleton')).not.toBeNull();
      expect(root.querySelector('noscript')).not.toBeNull();
      expect(root.querySelector('form')).toBeNull();
      expect(root.querySelector('.ph-name .hint')?.textContent).toContain('120');
      expect(root.querySelector('.ph-name')?.hasAttribute('inert')).toBe(true);
      http.expectNone('/api/forms/token');
      http.verify();
    },
  );
});
