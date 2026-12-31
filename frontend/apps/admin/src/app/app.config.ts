import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withNavigationErrorHandler } from '@angular/router';
import { provideAdminApi } from '@basic/api';
import { BLOCK_PREVIEW_LOADER, provideTheme } from '@basic/components';
import { adminAuthInterceptor } from '@basic/contexts/accounts/admin/auth';
import { commentsNavCount } from '@basic/contexts/comments';
import { contactNavCount } from '@basic/contexts/contact';
import { emailNavCount } from '@basic/contexts/email';
import { campaignInspector } from '@basic/contexts/newsletter/inspector';
import {
  AdminSite,
  SITE_NAME_FALLBACK,
  SITE_THEME_CSS,
  THEME_SOURCE,
} from '@basic/contexts/website/admin/site';
import { AdminLanguage } from '@basic/features/admin-language';
import { PROJECT_ADMIN_HOMES } from '@basic/features/admin-layout/admin-modules';
import { projectAdminHomes } from '@basic/features/admin-layout/project-modules';
import { openInNewBuild } from '@basic/features/stale-build';
import { DEFAULT_LOCALE, KNOWN_LOCALES } from '@basic/i18n';
import { LiteralParamsTranspiler } from '@basic/i18n/src/literal-transpiler';
import { provideTransloco, provideTranslocoTranspiler } from '@jsverse/transloco';
import { PROJECT_ADMIN_MODULES } from '@project/admin';
import { SITE_DEFAULT_THEME, SITE_NAME } from '@project/site';

import { apiProviders } from './api.providers';
import { routes } from './app.routes';
import { PreviewTranslationLoader } from './preview-translation-loader';
import { AdminAppTranslationLoader } from './translation-loader';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideTheme(SITE_DEFAULT_THEME),
    provideRouter(routes, withNavigationErrorHandler(openInNewBuild)),
    { provide: PROJECT_ADMIN_HOMES, useValue: projectAdminHomes(PROJECT_ADMIN_MODULES) },
    provideAdminApi(adminAuthInterceptor),
    apiProviders,
    contactNavCount,
    commentsNavCount,
    emailNavCount,
    campaignInspector,
    { provide: BLOCK_PREVIEW_LOADER, useClass: PreviewTranslationLoader },
    { provide: SITE_NAME_FALLBACK, useValue: SITE_NAME },
    {
      provide: SITE_THEME_CSS,
      useValue: () => import('./site-theme-css').then(module => module.siteThemeCss),
    },
    {
      provide: THEME_SOURCE,
      useValue: () => import('./site-theme-css').then(module => module.themeSource),
    },
    provideTransloco({
      config: {
        availableLangs: [...KNOWN_LOCALES],
        defaultLang: DEFAULT_LOCALE,
        fallbackLang: DEFAULT_LOCALE,
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
      },
      loader: AdminAppTranslationLoader,
    }),
    // parameters are operator or visitor text: inserted literally, never interpreted (issue 1795)
    provideTranslocoTranspiler(LiteralParamsTranspiler),
    // the first render waits for the admin language (stored choice, browser languages, English; R-32-03)
    provideAppInitializer(() => inject(AdminLanguage).init()),
    // the site settings brand every page: name and colours from /api/site (R-32-02)
    provideAppInitializer(() => void inject(AdminSite)),
  ],
};
