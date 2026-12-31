import { DOCUMENT, ViewportScroller } from '@angular/common';
import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideClientHydration, withIncrementalHydration } from '@angular/platform-browser';
import { provideRouter, withInMemoryScrolling, withNavigationErrorHandler } from '@angular/router';
import { AuthApi, HttpAuthApi, MeApi, HttpMeApi, provideApi } from '@basic/api';
import { CONSENT_WEBSITE, provideBlockHydration, provideTheme } from '@basic/components';
import { provideUsageTracker } from '@basic/contexts/statistics';
import { openInNewBuild } from '@basic/features/stale-build';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@basic/i18n';
import { LiteralParamsTranspiler } from '@basic/i18n/src/literal-transpiler';
import { SITE_NAME, provideFooterOptions, provideHeaderOptions } from '@basic/templates';
import { provideTransloco, provideTranslocoTranspiler } from '@jsverse/transloco';
import { projectBlockProviders } from '@project/blocks';
import { SITE_FOOTER, SITE_THEME_OPTIONS } from '@project/shell';
import { SITE_DEFAULT_THEME, SITE_HEADER, SITE_NAME as PROJECT_SITE_NAME } from '@project/site';

import { routes } from './app.routes';
import { BundledTranslationLoader } from './i18n/translation-loader';
import { publicScrollOffset } from './layout/public-scroll-offset';
import { providePageMeta } from './seo/page-meta';
import { provideSiteTimezone } from './site-timezone';

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: CONSENT_WEBSITE, useValue: true },
    provideBrowserGlobalErrorListeners(),
    provideTheme(SITE_DEFAULT_THEME, SITE_THEME_OPTIONS),
    provideHeaderOptions(SITE_HEADER),
    provideFooterOptions(SITE_FOOTER),
    { provide: SITE_NAME, useValue: PROJECT_SITE_NAME },
    provideSiteTimezone(),
    // anchorScrolling: a router link with a fragment scrolls to its target; the
    // router ignores `scroll-margin-top`, so the sticky header is its scroll offset, plus a sticky bar under it that
    // marks itself with `data-sticky-offset` (the Contents bar of the style guide below lg, R-22-24).
    // scrollPositionRestoration: a link to another page starts at its top (the pages of the style guide), Back
    // returns to where the visitor was
    provideRouter(
      routes,
      withInMemoryScrolling({ anchorScrolling: 'enabled', scrollPositionRestoration: 'enabled' }),
      withNavigationErrorHandler(openInNewBuild),
    ),
    provideAppInitializer(() => {
      const doc = inject(DOCUMENT);

      inject(ViewportScroller).setOffset(() => publicScrollOffset(doc));
    }),
    providePageMeta(),
    provideUsageTracker(),
    provideApi(),
    { provide: MeApi, useClass: HttpMeApi },
    { provide: AuthApi, useClass: HttpAuthApi },
    ...projectBlockProviders,
    provideBlockHydration(),
    // Incremental hydration includes event replay; register its bootstrap listeners only once.
    provideClientHydration(withIncrementalHydration()),
    provideTransloco({
      config: {
        availableLangs: [...SUPPORTED_LOCALES],
        defaultLang: DEFAULT_LOCALE,
        fallbackLang: DEFAULT_LOCALE,
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
      },
      loader: BundledTranslationLoader,
    }),
    // parameters are operator or visitor text: inserted literally, never interpreted (issue 1795)
    provideTranslocoTranspiler(LiteralParamsTranspiler),
  ],
};
