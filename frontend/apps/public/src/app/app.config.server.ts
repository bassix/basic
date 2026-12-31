import { type ApplicationConfig, mergeApplicationConfig } from '@angular/core';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { provideApiBaseUrl } from '@basic/api';
import { THEME_STYLE } from '@basic/components';

import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';
import { provideSiteTheme } from './site-theme';
import { themeStyle } from './theme-style';

const serverConfig: ApplicationConfig = {
  providers: [
    // the server's fetch goes to the backend (SSR_API_BASE_URL); unset: the URL stays as it is
    provideApiBaseUrl(() => process.env['SSR_API_BASE_URL']),
    provideServerRendering(withRoutes(serverRoutes)),
    { provide: THEME_STYLE, useValue: themeStyle },
    provideSiteTheme(),
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
