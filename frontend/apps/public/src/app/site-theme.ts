import { DOCUMENT } from '@angular/common';
import { type EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';
import { SiteApi } from '@basic/api';
import { hasSiteTheme } from '@basic/basics';
import { THEME_DEFAULT, THEME_STYLE, THEME_STYLE_ID, ThemeService } from '@basic/components';
import { catchError, of, timeout } from 'rxjs';

/** The longest the server waits for `/api/site`, as for the greeting: below the 5 s node health check (issue 365). */
export const SITE_THEME_TIMEOUT_MS = 4000;

/**
 * The stored theme of the site settings on the website (AK-32-02, R-93-07): while the server renders, `/api/site` is
 * read (through the transfer cache, so the browser does not ask again) and the `<style id="bx-theme">` block is written
 * again through the shared resolver: the site's own theme (the project default) with the seeds in both schemes, so that
 * a switch of scheme in the browser keeps them (the browser bundle has no token resolver), a theme the visitor chose
 * instead in its own colours, both schemes as well, and the fonts of the typeface preset for every theme, so a theme
 * switch in the browser keeps them too. Without seeds and preset, when the request fails or takes longer than
 * SITE_THEME_TIMEOUT_MS, or when the resolver refuses the colours, the block stays as it is. Server only.
 */
export function provideSiteTheme(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const style = inject(THEME_STYLE);
    const document = inject(DOCUMENT);
    const site = inject(THEME_DEFAULT);
    const chosen = inject(ThemeService).theme();

    // Not awaited: the request runs next to the render's own requests, and the server still waits for it before it
    // sends the page (a pending HttpClient request keeps the application unstable). Awaited, its time came in front of
    // every render and the start page missed the 5 s health check while nginx was not up yet (issue 365).
    inject(SiteApi)
      .get()
      .pipe(
        timeout({ first: SITE_THEME_TIMEOUT_MS }),
        catchError(() => of(null)),
      )
      .subscribe(answer => {
        const theme = answer?.theme ?? {};
        const element = document.getElementById(THEME_STYLE_ID);

        if (element !== null && hasSiteTheme(theme)) {
          try {
            element.textContent = `${chosen === site ? '' : style(chosen, null)}${style(site, null, theme)}`;
          } catch {
            // colours that cannot reach the contrast of a pair: the page keeps the theme of the token file
          }
        }
      });
  });
}
