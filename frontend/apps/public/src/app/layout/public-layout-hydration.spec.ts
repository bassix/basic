import {
  HttpBackend,
  type HttpRequest,
  HttpResponse,
  provideHttpClient,
} from '@angular/common/http';
import {
  type ApplicationConfig,
  type ApplicationRef,
  destroyPlatform,
  signal,
} from '@angular/core';
import { bootstrapAppScopedEarlyEventContract } from '@angular/core/primitives/event-dispatch';
import { TestBed } from '@angular/core/testing';
import {
  bootstrapApplication,
  provideClientHydration,
  withIncrementalHydration,
} from '@angular/platform-browser';
import {
  provideServerRendering,
  renderApplication,
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
} from '@angular/platform-server';
import { provideRouter } from '@angular/router';
import { NavigationApi, OperatorApi, SessionApi, SiteApi, maskContact } from '@basic/api';
import { provideBlockHydration } from '@basic/components';
import { ContactApi, contactRoutes } from '@basic/contexts/contact';
import { FOOTER_OPTIONS, LegalLinks } from '@basic/templates';
import { of } from 'rxjs';

import { FakeIntersectionObserver } from '../../../../../libs/core/testing/intersection-observer';
import { provideCoreTexts } from '../../../../../libs/core/testing/texts';
import { App } from '../app';
import { localeResolver } from '../i18n/locale-resolver';

import { PublicLayout } from './public-layout';

it.each([
  { path: '/de/kontakt', available: false },
  { path: '/de/kontakt', available: true },
  { path: '/de/kontakt/danke', available: false },
])(
  'renders $path on the server and retains the form layout when scrolling, newsletter available=$available',
  async ({ path, available }) => {
    TestBed.resetTestingModule();
    const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
    const previousServerMode = runtime.ngServerMode;
    const originalHead = document.head.innerHTML;
    const originalBody = document.body.innerHTML;
    const originalUrl = document.defaultView?.location.href;
    const originalLang = document.documentElement.lang;
    let app: ApplicationRef | undefined;
    const restoreObserver = FakeIntersectionObserver.install();
    const publicListReads = jest.fn();
    const providers = (): ApplicationConfig => ({
      providers: [
        provideCoreTexts(),
        provideHttpClient(),
        {
          provide: HttpBackend,
          useValue: {
            handle: (request: HttpRequest<unknown>) => {
              const path = new URL(request.url, 'http://localhost').pathname;
              if (path === '/api/newsletter/lists') {
                publicListReads();
                // A late revalidation may withdraw/add the offer. Bootstrap must reuse the SSR response instead.
                const offered = publicListReads.mock.calls.length === 1 ? available : !available;
                return of(
                  new HttpResponse({
                    body: {
                      available: offered,
                      lists: offered
                        ? [{ id: 'news', key: 'news', names: { de: 'Neuigkeiten' } }]
                        : [],
                    },
                  }),
                );
              }
              if (path === '/api/forms/token') {
                return of(
                  new HttpResponse({ body: { ts0: 1, ts: 1, nonce: 'fixture', sig: 'fixture' } }),
                );
              }
              throw new Error(`Unexpected fixture request: ${request.url}`);
            },
          },
        },
        provideRouter([
          {
            path: ':lang',
            component: PublicLayout,
            resolve: { locale: localeResolver },
            children: contactRoutes([]),
          },
        ]),
        { provide: LegalLinks, useValue: { links: signal([]) } },
        { provide: FOOTER_OPTIONS, useValue: { newsletter: { placements: ['contact'] } } },
        {
          provide: NavigationApi,
          useValue: { get: () => of({ initialized: true, items: [], footer: [] }) },
        },
        { provide: SiteApi, useValue: { get: () => of({ modules: ['newsletter', 'contact'] }) } },
        { provide: SessionApi, useValue: { me: () => of(null), get: () => of(null) } },
        {
          provide: OperatorApi,
          useValue: {
            get: () =>
              of({
                legalName: 'Hydration operator',
                contacts: { email: maskContact('email', 'contact@example.invalid') },
              }),
          },
        },
        {
          provide: ContactApi,
          useValue: { token: () => of({ ts0: 1, ts: 1, nonce: 'fixture', sig: 'fixture' }) },
        },
        provideBlockHydration(),
        provideClientHydration(withIncrementalHydration()),
      ],
    });
    try {
      runtime.ngServerMode = true;
      document.body.innerHTML = '<bx-root></bx-root>';
      const html = await renderApplication(
        context =>
          bootstrapApplication(
            App,
            {
              providers: [providers().providers, provideServerRendering()],
            },
            context,
          ),
        {
          document,
          url: 'http://localhost' + path,
          allowedHosts: ['localhost'],
          platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
        },
      );
      expect(html).toContain('Hydration operator');
      expect(html).not.toContain('mailto:contact@example.invalid');
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      if (path === '/de/kontakt/danke') {
        expect(parsed.querySelector('bx-contact-thanks-page h1')?.textContent?.trim()).toBe(
          'Vielen Dank!',
        );
        return;
      }
      expect(parsed.querySelector('bx-contact-page h1')?.textContent?.trim()).toBe('Kontakt');
      expect(
        parsed.querySelector('bx-contact-form button[type="submit"]')?.textContent?.trim(),
      ).toBe('Nachricht senden');
      document.body.innerHTML = parsed.body.innerHTML;
      document.defaultView?.history.replaceState(null, '', path);
      const contact = document.querySelector('bx-contact-page');
      const form = document.querySelector('bx-contact-form form');
      const footer = document.querySelector('bx-public-footer footer');
      const newsletter = document.querySelector('bx-newsletter-section section');
      expect(contact).not.toBeNull();
      expect(form).not.toBeNull();
      expect(footer).not.toBeNull();
      expect(footer?.querySelector('.copyright')).not.toBeNull();
      expect(newsletter !== null).toBe(available);
      runtime.ngServerMode = false;
      bootstrapAppScopedEarlyEventContract(document.body, 'ng', ['click', 'submit'], []);
      app = await bootstrapApplication(App, providers());
      await app.whenStable();
      expect(document.querySelector('bx-contact-page')).toBe(contact);
      expect(document.querySelector('bx-contact-form form')).toBe(form);
      expect(document.querySelector('bx-public-footer footer')).toBe(footer);
      expect(document.querySelector('bx-public-footer .name')?.textContent).toBe(
        'Hydration operator',
      );
      expect(document.querySelector('bx-newsletter-section section')).toBe(newsletter);
      for (const observer of [...FakeIntersectionObserver.created]) {
        for (const target of [...observer.targets]) {
          target.id = 'hydration-target';
          observer.report({ 'hydration-target': true });
        }
      }
      await app.whenStable();
      expect(document.querySelector('bx-newsletter-section section')).toBe(newsletter);
      expect(document.querySelector('bx-public-footer footer')).toBe(footer);
      expect(publicListReads).toHaveBeenCalledTimes(1);
    } finally {
      app?.destroy();
      destroyPlatform();
      runtime.ngServerMode = previousServerMode;
      document.head.innerHTML = originalHead;
      document.body.innerHTML = originalBody;
      document.documentElement.lang = originalLang;
      if (originalUrl) document.defaultView?.history.replaceState(null, '', originalUrl);
      restoreObserver();
    }
  },
);
