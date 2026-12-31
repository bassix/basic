import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  ApplicationRef,
  type EnvironmentProviders,
  Injectable,
  inject,
  makeEnvironmentProviders,
  PLATFORM_ID,
  provideAppInitializer,
} from '@angular/core';
import { NavigationEnd, Router, type Routes } from '@angular/router';
import { OriginRefusal, SiteApi, siteOrigin } from '@basic/api';
import { TelemetryApi, type UsageMessage } from '@basic/contexts/statistics/api';
import { filter, firstValueFrom, map } from 'rxjs';

import { publicRouteUrl } from '../../../components/page-anchor/public-route-url';

/** The element of the page for an address that does not exist (`NotFoundPage`), however the route got there. */
export const NOT_FOUND_ELEMENT = 'bx-not-found-page';

interface PrivacySignals {
  readonly globalPrivacyControl?: boolean;
  readonly doNotTrack?: string | null;
}

/** True when the browser asks not to be counted (Global Privacy Control or Do Not Track). */
export function optedOut(navigator: PrivacySignals): boolean {
  return navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
}

/** The route path of a URL: no query, no fragment, no matrix parameters. */
export function routePath(url: string): string {
  return url.split(/[?#;]/, 1)[0] ?? '/';
}

/** A wildcard has no secret declarations. Keep the static task prefixes from its sibling routes. */
function secretPrefixes(routes: Routes): string[] {
  return routes.flatMap(route => {
    const prefixes = secretPrefixes(route.children ?? []);
    const params = (route.data?.['secretPathParams'] as readonly string[] | undefined) ?? [];
    const segments = route.path?.split('/') ?? [];
    const index = segments.findIndex(
      part => part.startsWith(':') && params.includes(part.slice(1)),
    );
    if (index > 0) prefixes.push(`/${segments.slice(0, index).join('/')}/`.toLowerCase());
    return prefixes;
  });
}

function telemetryPath(router: Router): string {
  const path = routePath(router.serializeUrl(publicRouteUrl(router)));
  // Match encoded separators too, without ever sending decoded input.
  const decode = (value: string): string =>
    value.replace(/%([\da-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  // Each replacement removes two characters. Even a 200 byte telemetry path needs fewer than 100 passes.
  let decoded = path;
  for (let layer = 0; ; layer++) {
    if (layer === 100) return '/';
    const next = decode(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  const lower = decoded.toLowerCase();
  let end = decoded.length;
  for (const prefix of secretPrefixes(router.config)) {
    const start = lower.indexOf(prefix);
    if (start >= 0) end = Math.min(end, start + prefix.length - 1);
  }
  if (end === decoded.length) return path;
  return path.slice(0, end) === decoded.slice(0, end) ? path.slice(0, end) : '/';
}

const REFERRER_HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$/;

/** The host name of the referring page; undefined if there is none, it is no website or it is this site. */
export function referrerHost(referrer: string, ownHost: string): string | undefined {
  try {
    const url = new URL(referrer);

    // The server refuses anything but a bare host name of at least two labels; dropping such a referrer here keeps the
    // page view (no address, no single label, no trailing dot).
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname !== ownHost &&
      url.hostname.length <= 200 &&
      REFERRER_HOST.test(url.hostname)
      ? url.hostname
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Counts the pages the visitor opens, cookieless and aggregate only (plan 34, R-34-20): one message per page with the
 * route path and, for the first page of the visit, the host name of the referring site. Nothing is sent from the server
 * render, before the app is stable (hydrated, the data of the page loaded), for pages of the style guide, or when the
 * browser sends Global Privacy Control or Do Not Track and the policy respects it, or while statistics are off
 * (`GET /api/site`: `statistics` absent from `modules`): then no request leaves at all. A page that shows the
 * not-found page counts as a missing page, not as a view.
 */
@Injectable({ providedIn: 'root' })
export class UsageTracker {
  private readonly app = inject(ApplicationRef);
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly refusal = inject(OriginRefusal);
  private readonly telemetry = inject(TelemetryApi);
  private readonly active = inject(SiteApi)
    .get()
    .pipe(
      map(site => {
        const navigator = this.document.defaultView?.navigator;
        const signal = navigator !== undefined && optedOut(navigator);
        const respect = site.insights?.respectPrivacySignals !== false;
        return (
          siteOrigin(site) === this.document.location.origin &&
          site.modules?.includes('statistics') === true &&
          !(respect && signal)
        );
      }),
    );
  private switchedOn: Promise<boolean> | undefined;
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  public start(): void {
    const window = this.document.defaultView;

    if (!this.browser || window === null) {
      return;
    }
    let first = true;

    this.router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(event => {
      const entry = first;

      first = false;
      void this.app
        .whenStable()
        .then(() => this.enabled())
        .then(on => (on ? this.send(event.urlAfterRedirects, entry) : undefined));
    });
  }

  /** The switch of the site (`modules`), read once; unknown or failing counts as off. */
  private enabled(): Promise<boolean> {
    this.switchedOn ??= firstValueFrom(this.active).catch(() => false);

    return this.switchedOn;
  }

  private send(url: string, entry: boolean): void {
    const path = routePath(url);

    // a newer navigation has begun: it counts itself
    if (
      this.refusal.refused() ||
      path !== routePath(this.router.url) ||
      path.split('/').includes('styleguide')
    ) {
      return;
    }
    const referrer = entry
      ? referrerHost(this.document.referrer, this.document.location.hostname)
      : undefined;
    const message: UsageMessage = {
      event: this.document.querySelector(NOT_FOUND_ELEMENT) === null ? 'pageview' : 'notfound',
      path: telemetryPath(this.router),
      ...(referrer === undefined ? {} : { referrer }),
    };

    this.telemetry.send(message);
  }
}

/** Starts the counting when the app starts; in the browser only. */
export function provideUsageTracker(): EnvironmentProviders {
  return makeEnvironmentProviders([provideAppInitializer(() => inject(UsageTracker).start())]);
}
