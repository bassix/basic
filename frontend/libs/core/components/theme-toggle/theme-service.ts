import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  CSP_NONCE,
  DestroyRef,
  type EnvironmentProviders,
  Injectable,
  InjectionToken,
  PLATFORM_ID,
  REQUEST,
  type Signal,
  computed,
  inject,
  makeEnvironmentProviders,
  provideAppInitializer,
  signal,
} from '@angular/core';
import { type SiteTheme } from '@basic/basics';

import {
  DARK_SCHEME_QUERY,
  type Scheme,
  type SchemeChoice,
  readSchemeCookie,
  schemeCookie,
} from './scheme';
import { type ThemeId, readThemeCookie, themeCookie } from './theme';

/** Id of the `<style>` element that the server writes into the head. */
export const THEME_STYLE_ID = 'bx-theme';

/** The theme without a valid cookie. The project sets its own with `provideTheme(SITE_DEFAULT_THEME)`. */
export const THEME_DEFAULT = new InjectionToken<ThemeId>('THEME_DEFAULT', {
  factory: () => 'basic',
});

/**
 * A scheme the site is pinned to (`provideTheme(theme, { scheme: 'light' })`): no `prefers-color-scheme`, no stored
 * `bx_scheme` choice, no appearance menu. `null` (default) leaves the choice to the visitor.
 */
export const SCHEME_PIN = new InjectionToken<Scheme | null>('SCHEME_PIN', {
  factory: () => null,
});

/**
 * Renders the CSS of the `<style id="bx-theme">` block for the server response: the theme of the request and its
 * scheme, null while the choice is "system" (the server cannot know the system setting, so the block holds both schemes
 * and the init script in index.html picks); `site` is the stored theme of the site settings (`theme` of `/api/site`,
 * R-93-07). Provided by the SSR configuration of the app only (the browser never
 * bundles it).
 */
export type ThemeStyle = (theme: ThemeId, scheme: Scheme | null, site?: SiteTheme) => string;

export const THEME_STYLE = new InjectionToken<ThemeStyle>('THEME_STYLE');

/**
 * The active scheme and theme as signals and the one place that changes them (R-93-06): `data-scheme`, `data-theme`
 * and `color-scheme` on `<html>`, the `bx_scheme` and `bx_theme` cookies for the choices. The attributes are the single
 * source of truth for styles and tests.
 *
 * - Server: both choices come from the cookies of the request (invalid or missing: system and the default theme). The
 *   service sets the attributes and writes the `<style id="bx-theme">` block into the head, so the response already
 *   shows the right appearance without JavaScript.
 * - Browser: a fixed choice wins over the system setting (`prefers-color-scheme`). With "system" the setting is
 *   followed live; the init script in index.html has applied it before the first paint.
 * - A route change never touches the state: the service lives in the root injector.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly fallback = inject(THEME_DEFAULT);
  private readonly pin = inject(SCHEME_PIN);
  private readonly active = signal<Scheme>('light');
  private readonly chosen = signal<SchemeChoice>('system');
  private readonly current = signal<ThemeId>(this.fallback);

  /** The effective scheme. */
  public readonly scheme: Signal<Scheme> = this.active.asReadonly();
  /** True when the dark scheme is active. */
  public readonly dark = computed(() => this.active() === 'dark');
  /** The choice of the visitor: light, dark or system. */
  public readonly choice: Signal<SchemeChoice> = this.chosen.asReadonly();
  /** True when the site is pinned to one scheme: the visitor has no choice and no appearance menu is shown. */
  public readonly pinned: boolean = this.pin !== null;
  /** The active theme. */
  public readonly theme: Signal<ThemeId> = this.current.asReadonly();

  constructor() {
    if (this.browser) {
      this.initBrowser();
    } else {
      this.initServer();
    }
  }

  /** Switches to the other scheme and remembers the choice. */
  public toggle(): void {
    this.chooseScheme(this.active() === 'dark' ? 'light' : 'dark');
  }

  /** Applies a scheme choice and remembers it. */
  public chooseScheme(choice: SchemeChoice): void {
    if (this.pin !== null) {
      return;
    }

    this.chosen.set(choice);
    this.showScheme(choice === 'system' ? this.systemScheme() : choice);
    this.write(schemeCookie(choice, this.document.location?.protocol === 'https:'));
  }

  /** Applies a theme and remembers it. */
  public chooseTheme(theme: ThemeId): void {
    this.showTheme(theme);
    this.write(themeCookie(theme, this.document.location?.protocol === 'https:'));
  }

  private write(cookie: string): void {
    if (this.browser) {
      try {
        this.document.cookie = cookie;
      } catch {
        // cookies blocked (sandboxed frame, privacy setting): the choice stays in memory and works until reload
      }
    }
  }

  private initServer(): void {
    const header = inject(REQUEST, { optional: true })?.headers.get('cookie');
    const choice = this.pin ?? readSchemeCookie(header) ?? 'system';
    const theme = readThemeCookie(header) ?? this.fallback;
    const style = inject(THEME_STYLE, { optional: true });
    const nonce = inject(CSP_NONCE, { optional: true });

    this.chosen.set(choice);
    this.showTheme(theme);
    this.showScheme(choice === 'dark' ? 'dark' : 'light');

    if (style) {
      const element = this.document.createElement('style');

      element.id = THEME_STYLE_ID;
      // the style block runs under the nonce of the request (content security policy, R-95-33)
      if (nonce) {
        element.setAttribute('nonce', nonce);
      }

      element.textContent = style(theme, choice === 'system' ? null : choice);
      this.document.head.appendChild(element);
    }
  }

  private initBrowser(): void {
    const choice = this.pin ?? this.readCookie(readSchemeCookie) ?? 'system';
    const query = this.pin === null ? this.systemQuery() : undefined;

    this.chosen.set(choice);
    this.showTheme(this.readCookie(readThemeCookie) ?? this.fallback);
    this.showScheme(choice === 'system' ? this.systemScheme() : choice);

    if (query) {
      // the system setting counts only while the visitor has chosen "system"
      const onChange = (event: MediaQueryListEvent): void => {
        if (this.chosen() === 'system') {
          this.showScheme(event.matches ? 'dark' : 'light');
        }
      };

      query.addEventListener('change', onChange);
      inject(DestroyRef).onDestroy(() => query.removeEventListener('change', onChange));
    }
  }

  /** A remembered choice; a browser that refuses access to cookies (SecurityError) counts as no choice. */
  private readCookie<T>(read: (header: string) => T | null): T | null {
    try {
      return read(this.document.cookie);
    } catch {
      return null;
    }
  }

  /** The system setting, or undefined where `matchMedia` is missing or throws. */
  private systemQuery(): MediaQueryList | undefined {
    try {
      return this.document.defaultView?.matchMedia?.(DARK_SCHEME_QUERY);
    } catch {
      return undefined;
    }
  }

  private systemScheme(): Scheme {
    return this.systemQuery()?.matches ? 'dark' : 'light';
  }

  private showScheme(scheme: Scheme): void {
    const root = this.document.documentElement;

    this.active.set(scheme);
    root.setAttribute('data-scheme', scheme);
    root.style.setProperty('color-scheme', scheme);

    if (this.pin !== null) {
      // the init script in index.html reads the marker before the first paint; the meta tag follows the pin
      root.setAttribute('data-scheme-pinned', this.pin);
      this.document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', this.pin);
    }
  }

  private showTheme(theme: ThemeId): void {
    this.current.set(theme);
    this.document.documentElement.setAttribute('data-theme', theme);
  }
}

/**
 * Starts the theme with the application: the server response and the first browser render carry the right appearance.
 * `options.scheme` pins the site to one scheme (a build-out without dark mode: `{ scheme: 'light' }`).
 * `defaultTheme` is the site default (`SITE_DEFAULT_THEME` of the project), used while no valid `bx_theme`
 * cookie exists.
 */
export function provideTheme(
  defaultTheme?: ThemeId,
  options: { readonly scheme?: Scheme } = {},
): EnvironmentProviders {
  return makeEnvironmentProviders([
    ...(defaultTheme ? [{ provide: THEME_DEFAULT, useValue: defaultTheme }] : []),
    ...(options.scheme ? [{ provide: SCHEME_PIN, useValue: options.scheme }] : []),
    provideAppInitializer(() => void inject(ThemeService)),
  ]);
}
