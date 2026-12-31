import { ChangeDetectionStrategy, Component, destroyPlatform } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import {
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
  provideServerRendering,
  renderApplication,
} from '@angular/platform-server';
import { provideRouter, RouterOutlet } from '@angular/router';
import { AuthApi, EmailChangeApi, SessionApi, SiteApi } from '@basic/api';
import { LanguageSwitch } from '@basic/components';
import { CustomerAccountApi } from '@basic/contexts/customers/api';
import { of } from 'rxjs';

import { customerAccountRoutes } from '../../../../../libs/core/contexts/customers/module';
import { provideCoreTexts } from '../../../../../libs/core/testing/texts';

import { providePageMeta } from './page-meta';

@Component({
  selector: 'bx-account-canary-fixture',
  imports: [LanguageSwitch, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<bx-language-switch active="en" /><main><router-outlet /></main>',
})
class AccountCanaryFixture {}

it.each([
  ['/en/account/confirm-email?token=email-link-canary-1945', 'Confirm your new e-mail address'],
  ['/en/account/invitation?token=email-link-canary-1945', 'Accept invitation'],
  ['/en/account/privacy', 'Privacy'],
  ['/en/account/addresses', 'Addresses'],
  ['/en/account/closed', 'Sign in'],
])(
  'keeps account canaries out of the SSR document and transfer state: %s',
  async (path, heading) => {
    TestBed.resetTestingModule();
    const runtime = globalThis as { ngServerMode?: boolean };
    const previous = runtime.ngServerMode;
    const head = document.head.innerHTML;
    const body = document.body.innerHTML;
    const language = document.documentElement.lang;
    const token = 'email-link-canary-1945';
    const person = 'private-person-canary-1945@example.invalid';
    const session = {
      get: jest.fn(() => of({ authenticated: true, displayName: person })),
      me: jest.fn(() => of({ email: person })),
    };
    const email = { check: jest.fn(() => of({ newEmail: person })), confirm: jest.fn() };
    const auth = { formToken: jest.fn() };
    try {
      runtime.ngServerMode = true;
      document.body.innerHTML = '<bx-account-canary-fixture></bx-account-canary-fixture>';
      const html = await renderApplication(
        context =>
          bootstrapApplication(
            AccountCanaryFixture,
            {
              providers: [
                provideCoreTexts(),
                provideClientHydration(),
                provideServerRendering(),
                providePageMeta(),
                {
                  provide: SiteApi,
                  useValue: {
                    get: () => of({ modules: ['customers'], account: { registration: 'open' } }),
                  },
                },
                { provide: SessionApi, useValue: session },
                { provide: EmailChangeApi, useValue: email },
                { provide: AuthApi, useValue: auth },
                { provide: CustomerAccountApi, useValue: {} },
                provideRouter([{ path: ':lang', children: customerAccountRoutes }]),
              ],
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
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      expect(parsed.querySelector('main')?.textContent).toContain(heading);
      expect(parsed.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
      expect(parsed.querySelector('link[rel="canonical"], link[rel="alternate"]')).toBeNull();
      expect(parsed.querySelectorAll('bx-language-switch a')).toHaveLength(7);
      for (const canary of [token, person]) {
        for (const representation of [
          canary,
          encodeURIComponent(canary),
          btoa(canary),
          [...canary].reverse().join(''),
        ]) {
          expect(html).not.toContain(representation);
        }
      }
      expect(session.get).not.toHaveBeenCalled();
      expect(session.me).not.toHaveBeenCalled();
      expect(email.check).not.toHaveBeenCalled();
      expect(email.confirm).not.toHaveBeenCalled();
      expect(auth.formToken).not.toHaveBeenCalled();
    } finally {
      destroyPlatform();
      runtime.ngServerMode = previous;
      document.head.innerHTML = head;
      document.body.innerHTML = body;
      document.documentElement.lang = language;
    }
  },
);
