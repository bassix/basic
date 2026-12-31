import { isPlatformServer } from '@angular/common';
import { Injectable, inject, makeStateKey, PLATFORM_ID, TransferState } from '@angular/core';
import { type Locale } from '@basic/i18n';
import {
  catchError,
  defer,
  type Observable,
  of,
  shareReplay,
  tap,
  throwError,
  timeout,
} from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export interface PresentedModule {
  readonly id: string;
  readonly state: 'on' | 'off' | 'unavailable';
  readonly prerequisite?: string;
}

export const BLOG_VIEWS = ['list', 'grid'] as const;
export type BlogDisplay = (typeof BLOG_VIEWS)[number];

/** `GET /api/site`: the public view of the site settings, language independent. */
export interface SitePublic {
  /** Missing on older servers, which still require acknowledgement. */
  readonly contact?: { readonly requireAcknowledgement: boolean };
  readonly defaultShareImage?: string | null;
  readonly cookieNotice?: CookieNoticePolicy;
  /** Present only when app.content_model selects v4; absence preserves the v3 website. */
  readonly contentModel?: 'v4';
  /** Missing state fails closed; the snapshot is transferred from SSR. */
  readonly modules?: readonly string[];
  /** Older servers omit this group; the established grid remains the default. */
  /** The Page that `/<lang>` shows, per language; absent or empty = the starter start page. */
  readonly home?: {
    readonly paths: Readonly<Partial<Record<Locale, string>>>;
    /** The home is still the one the base seed wrote (v4) or none is designated (v3); older servers omit it. */
    readonly starter?: boolean;
    readonly modules?: readonly PresentedModule[];
  };
  readonly blog?: {
    readonly view: BlogDisplay;
    readonly origin?: string | null;
    /** Address of the public Blog listing per language; none while Blog is off. Older servers omit the field. */
    readonly paths?: Readonly<Partial<Record<Locale, string>>>;
  };
  readonly siteName: string;
  readonly defaultLocale: Locale;
  readonly locales: readonly Locale[];
  /** IANA timezone for UTC timestamps. Older servers omit it; the application then uses Europe/Berlin. */
  readonly timezone?: string;
  readonly theme: {
    readonly seeds: {
      readonly primary: string | null;
      readonly secondary: string | null;
      readonly tertiary: string | null;
    };
    readonly fontPreset: string | null;
  };
  readonly legal: {
    /** The legal pages show the "template, have it reviewed by a lawyer" notice (stored `legal.showTemplateNotice`). */
    readonly templateNotice: boolean;
    /**
     * The terms page is switched on (stored `legal.terms`, R-23-03): the footer links it and its route exists. Missing
     * from a backend that does not know it yet, which counts as off.
     */
    readonly terms?: boolean;
  };
  /**
   * Counting policy; module availability is still required. Older servers always honour privacy signals.
   */
  readonly insights?: { readonly enabled: boolean; readonly respectPrivacySignals?: boolean };
  /** Missing from a backend that does not know it yet; only `headerLink: false` hides the entry (R-91-05). */
  readonly account?: {
    /** The header shows the account entry (stored `account.headerLink`). */
    readonly headerLink: boolean;
    readonly registration?: 'open' | 'invitation' | 'off';
  };
}

export interface CookieNoticePolicy {
  readonly enabled: boolean;
  readonly version: string;
  readonly texts: Readonly<Partial<Record<Locale, string>>>;
}

const SITE_STATE = makeStateKey<SitePublic | null>('bx-site-public');
/**
 * The shared deadline for the site request, in the browser and during SSR alike (`SiteApi` is the single reader).
 * Readers fall back to the defaults when it passes. The SSR render's own five-second health budget is separate and
 * unchanged: this deadline stays below it, so a slow site API cannot make a render unhealthy.
 */
export const SITE_REQUEST_TIMEOUT_MS = 4000;

/**
 * The site settings (R-23-01), transferred as the public snapshot, so the browser does not ask again after hydration.
 * One request serves every reader: on the server the theme, the header and the footer of a render share
 * it (each extra request held up every page on a busy backend), in the browser it is read once per page load, so a
 * changed setting arrives with the next load. Failed browser requests are retried by the next reader; server failures
 * last only for that render. A request every reader gave up on is cancelled.
 */
@Injectable({ providedIn: 'root' })
export class SiteApi {
  private readonly api = inject(ApiClient);
  private readonly state = inject(TransferState);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private renderFailure: unknown;
  // counted readers: when the last one gives up (a timeout) the request is cancelled and no longer holds up the render
  private readonly site = defer(() => {
    // A failed settings fetch must not start another full wait later in the same server render.
    // A new SSR application retries; browser readers retain their established retry-after-failure behavior.
    if (this.server && this.renderFailure !== undefined)
      return throwError(() => this.renderFailure);
    const transferred = this.state.get(SITE_STATE, null);
    if (transferred !== null) {
      this.state.remove(SITE_STATE);
      return of(transferred);
    }

    // Angular excludes no-cache responses from its HTTP transfer cache. Site settings must revalidate on each
    // page load, but the same render's public allowlist snapshot must survive hydration. Transfer only this DTO;
    // do not enable non-cacheable or authenticated response caching globally.
    return this.api.get<SitePublic>('/api/site').pipe(
      timeout({ first: SITE_REQUEST_TIMEOUT_MS }),
      tap(site => {
        if (this.server) this.state.set(SITE_STATE, site);
      }),
      catchError((error: unknown) => {
        if (this.server) this.renderFailure = error;
        return throwError(() => error);
      }),
    );
  }).pipe(shareReplay({ bufferSize: 1, refCount: true }));

  public get(): Observable<SitePublic> {
    return this.site;
  }

  /** Re-read public policy after the server refused a stale registration choice. Never transfer this browser read. */
  public refresh(): Observable<SitePublic> {
    return this.api.get<SitePublic>('/api/site', {}, { cache: false });
  }
}

/** Only a valid module list can confirm that Customers is off. */
export function customersActive(site: SitePublic | null | undefined): boolean | null {
  const modules = site?.modules;
  return Array.isArray(modules) && modules.every(id => typeof id === 'string')
    ? modules.includes('customers')
    : null;
}

/** Match the header when SSR resolves a neutral login address before Angular starts. */
export async function serverCustomersActive(base: string | undefined): Promise<boolean | null> {
  if (!base) return null;
  try {
    const response = await fetch(base.replace(/\/+$/, '') + '/api/site', {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(SITE_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const site = (await response.json()) as SitePublic;
    return customersActive(site);
  } catch {
    return null;
  }
}
