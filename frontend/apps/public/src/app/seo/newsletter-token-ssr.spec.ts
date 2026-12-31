import { ChangeDetectionStrategy, Component, destroyPlatform } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import {
  provideServerRendering,
  renderApplication,
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
} from '@angular/platform-server';
import { RouterOutlet, provideRouter } from '@angular/router';
import { LanguageSwitch, SkipLink } from '@basic/components';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, defineLocales } from '@basic/i18n';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '@project/site';

import { newsletterRoutes } from '../../../../../libs/core/contexts/newsletter/module';
import { provideCoreTexts } from '../../../../../libs/core/testing/texts';
import { localeResolver } from '../i18n/locale-resolver';

import { providePageMeta } from './page-meta';

@Component({
  selector: 'bx-newsletter-ssr-fixture',
  imports: [LanguageSwitch, SkipLink, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<bx-skip-link /><bx-language-switch [active]="locale" /><router-outlet />',
})
class NewsletterSsrFixture {
  protected readonly locale = DEFAULT_LOCALE;
}

it.each(['confirm', 'unsubscribe', 'preferences'])(
  '%s keeps its token out of the whole server document, including transfer state and head',
  async page => {
    TestBed.resetTestingModule();
    const previousLocales = [...SUPPORTED_LOCALES];
    const previousDefault = DEFAULT_LOCALE;
    defineLocales({ locales: SITE_LOCALES, defaultLocale: SITE_DEFAULT_LOCALE });
    const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
    const previousServerMode = runtime.ngServerMode;
    const originalHead = document.head.innerHTML;
    const originalBody = document.body.innerHTML;
    const originalLang = document.documentElement.lang;
    const token = ['newsletter', 'path', 'canary', '1938'].join('-');
    const api = {
      confirm: jest.fn(),
      unsubscribe: jest.fn(),
      preferences: jest.fn(),
    };

    try {
      runtime.ngServerMode = true;
      document.head.innerHTML = '<base href="/">';
      document.body.innerHTML = '<bx-newsletter-ssr-fixture></bx-newsletter-ssr-fixture>';
      const html = await renderApplication(
        context =>
          bootstrapApplication(
            NewsletterSsrFixture,
            {
              providers: [
                provideCoreTexts(),
                { provide: NewsletterApi, useValue: api },
                provideRouter([
                  {
                    path: ':lang',
                    resolve: { locale: localeResolver },
                    children: newsletterRoutes,
                  },
                ]),
                providePageMeta(),
                provideClientHydration(),
                provideServerRendering(),
              ],
            },
            context,
          ),
        {
          document,
          url: `http://localhost/${DEFAULT_LOCALE}/newsletter/${page}/${token}`,
          allowedHosts: ['localhost'],
          platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
        },
      );
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      expect(parsed.querySelector('h1')?.textContent?.trim().length).toBeGreaterThan(0);
      expect(parsed.querySelectorAll('bx-language-switch a')).toHaveLength(
        SUPPORTED_LOCALES.length > 1 ? SUPPORTED_LOCALES.length : 0,
      );
      expect(parsed.querySelector('bx-skip-link a')?.getAttribute('href')).toBe(
        `/${DEFAULT_LOCALE}/newsletter/${page}#main`,
      );
      expect(parsed.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
      expect(
        parsed.querySelector('link[rel="canonical"], link[hreflang], meta[property="og:url"]'),
      ).toBeNull();
      expect(parsed.querySelector('script[id$="ng-state"]')).not.toBeNull();
      expect(html).not.toContain(token);
      expect(api.confirm).not.toHaveBeenCalled();
      expect(api.unsubscribe).not.toHaveBeenCalled();
      expect(api.preferences).not.toHaveBeenCalled();
    } finally {
      destroyPlatform();
      defineLocales({ locales: previousLocales, defaultLocale: previousDefault });
      runtime.ngServerMode = previousServerMode;
      document.head.innerHTML = originalHead;
      document.body.innerHTML = originalBody;
      document.documentElement.lang = originalLang;
    }
  },
);
