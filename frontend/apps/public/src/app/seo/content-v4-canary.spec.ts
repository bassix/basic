import {
  HttpBackend,
  type HttpRequest,
  HttpResponse,
  provideHttpClient,
} from '@angular/common/http';
import { ChangeDetectionStrategy, Component, destroyPlatform } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import {
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
  provideServerRendering,
  renderApplication,
} from '@angular/platform-server';
import { provideRouter, RouterOutlet } from '@angular/router';
import { SiteApi } from '@basic/api';
import { provideBlockHydration } from '@basic/components';
import { FOOTER_OPTIONS } from '@basic/templates';
import { of } from 'rxjs';

import { resolveManagedPage } from '../../../../../libs/core/contexts/blog/module';
import { ManagedPage } from '../../../../../libs/core/contexts/blog/public/managed-page';
import fixture from '../../../../../libs/core/testing/published-page-canary.json';
import { provideCoreTexts } from '../../../../../libs/core/testing/texts';
import { localeResolver } from '../i18n/locale-resolver';

import { providePageMeta } from './page-meta';

@Component({
  selector: 'bx-content-canary-fixture',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<router-outlet />',
})
class ContentCanaryFixture {}

it('keeps the verified published snapshot projection free of contacts in SSR, transfer state and metadata', async () => {
  // PublicPageTest proves these fields equal the real API projection of the contact-bearing snapshots.
  TestBed.resetTestingModule();
  const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
  const previousServerMode = runtime.ngServerMode;
  const originalHead = document.head.innerHTML;
  const originalBody = document.body.innerHTML;
  const originalLang = document.documentElement.lang;

  try {
    runtime.ngServerMode = true;
    document.body.innerHTML = '<bx-content-canary-fixture></bx-content-canary-fixture>';
    const html = await renderApplication(
      context =>
        bootstrapApplication(
          ContentCanaryFixture,
          {
            providers: [
              provideCoreTexts(),
              provideHttpClient(),
              {
                provide: HttpBackend,
                useValue: {
                  handle: (request: HttpRequest<unknown>) => {
                    expect(new URL(request.url, 'http://localhost').pathname).toBe(
                      '/api/pages/en/references',
                    );
                    return of(new HttpResponse({ body: fixture.page }));
                  },
                },
              },
              provideRouter([
                {
                  path: ':lang',
                  resolve: { locale: localeResolver },
                  children: [
                    {
                      path: ':managedPath',
                      component: ManagedPage,
                      resolve: { page: resolveManagedPage },
                    },
                  ],
                },
              ]),
              { provide: SiteApi, useValue: { get: () => of({ contentModel: 'v4' }) } },
              { provide: FOOTER_OPTIONS, useValue: { newsletter: { placements: [] } } },
              providePageMeta(),
              provideBlockHydration(),
              provideClientHydration(),
              provideServerRendering(),
            ],
          },
          context,
        ),
      {
        document,
        url: 'http://localhost/en/references',
        allowedHosts: ['localhost'],
        platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
      },
    );
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const state = parsed.querySelector('script[id$="ng-state"]')?.textContent ?? '';
    expect(parsed.querySelector('bx-managed-page')?.textContent).toContain('Public title');
    expect(parsed.querySelector('bx-managed-page')?.textContent).toContain(
      'Second shared content.',
    );
    expect(parsed.title).toContain('Public SEO');
    expect(
      parsed.head.querySelector('meta[name="description"]')?.getAttribute('content'),
    ).toContain('Public description');
    expect(state).toContain('Public excerpt');
    for (const channel of [JSON.stringify(fixture.page), html, state, parsed.head.innerHTML]) {
      for (const contact of fixture.contacts) {
        for (const canary of [
          contact,
          Buffer.from(contact).toString('base64'),
          [...contact].reverse().join(''),
        ]) {
          expect(channel).not.toContain(canary);
        }
      }
    }
  } finally {
    destroyPlatform();
    runtime.ngServerMode = previousServerMode;
    document.head.innerHTML = originalHead;
    document.body.innerHTML = originalBody;
    document.documentElement.lang = originalLang;
  }
});
