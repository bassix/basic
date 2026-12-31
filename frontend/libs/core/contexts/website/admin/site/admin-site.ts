import { DOCUMENT } from '@angular/common';
import {
  CSP_NONCE,
  computed,
  effect,
  Injectable,
  InjectionToken,
  inject,
  type Signal,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SiteApi } from '@basic/api';
import { type ThemeId, ThemeService } from '@basic/components';
import { catchError, of } from 'rxjs';

import {
  hasSiteTheme,
  type SiteTheme,
  type ThemeSource,
} from '../../../../basics/site-theme-values';

/** The site name while `/api/site` has not answered or failed; the admin app provides the project's name. */
export const SITE_NAME_FALLBACK = new InjectionToken<string>('SITE_NAME_FALLBACK', {
  factory: () => 'basic',
});

/**
 * CSS of the active theme with the stored site theme (`theme` of `/api/site`: seeds and typeface preset, R-93-07): both
 * schemes with the selectors of tokens.css and the fonts. The app loads it from the shared resolver
 * (`siteThemeRules`), so the token file stays out of the core libraries.
 */
export type SiteThemeCss = (theme: ThemeId, site: SiteTheme) => string;

/** Loads the resolver in parallel with the site request without blocking bootstrap or first render. */
export const SITE_THEME_CSS = new InjectionToken<() => Promise<SiteThemeCss>>('SITE_THEME_CSS');

/** Loads the build tokens and contrast pairs for the settings preview (R-32-22). */
export const THEME_SOURCE = new InjectionToken<() => Promise<ThemeSource>>('THEME_SOURCE');

/** Id of the `<style>` element with the stored site theme. */
export const SITE_THEME_STYLE_ID = 'bx-site-theme';

/**
 * The site settings in the admin (R-32-02): `/api/site` is read once; its name brands the pages and its stored theme
 * (colour seeds and typeface preset) restyles the active theme at runtime, in a `<style>` element with the CSP nonce
 * of the page (R-95-33).
 */
@Injectable({ providedIn: 'root' })
export class AdminSite {
  private readonly fallback = inject(SITE_NAME_FALLBACK);
  private readonly site = toSignal(
    inject(SiteApi)
      .get()
      .pipe(catchError(() => of(null))),
    {
      initialValue: null,
    },
  );

  public readonly name: Signal<string> = computed(() => this.site()?.siteName ?? this.fallback);

  constructor() {
    const loadCss = inject(SITE_THEME_CSS, { optional: true });
    const theme = inject(ThemeService);
    const document = inject(DOCUMENT);
    const nonce = inject(CSP_NONCE);

    if (loadCss === null) return;

    const css = signal<SiteThemeCss | null>(null);

    // A failed chunk load leaves the default theme in place.
    void loadCss().then(
      value => css.set(value),
      () => undefined,
    );

    effect(() => {
      const site = this.site()?.theme ?? {};
      const renderCss = css();

      if (renderCss === null || !hasSiteTheme(site)) {
        return;
      }

      let style = document.getElementById(SITE_THEME_STYLE_ID);

      if (style === null) {
        style = document.createElement('style');
        style.id = SITE_THEME_STYLE_ID;
        style.nonce = nonce ?? '';
        document.head.appendChild(style);
      }

      style.textContent = renderCss(theme.theme(), site);
    });
  }
}
