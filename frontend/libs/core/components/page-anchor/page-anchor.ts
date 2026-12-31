import { LocationStrategy } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map, startWith } from 'rxjs';

import { publicRouteUrl } from './public-route-url';

/**
 * Links to a place on the current page. The page ships `<base href="/">`, so a bare `href="#anchor"` resolves to the
 * start page whenever the router does not intercept the click (without JavaScript, before hydration, plain `a`
 * elements). The link has to be the current path, with its query string, plus the fragment. `path` follows
 * navigation and is correct on the server, where the router holds the requested URL. An app under a base path
 * (the admin under `/admin/`) gets that path in front, so the link stays on the page.
 */
@Injectable({ providedIn: 'root' })
export class PageAnchor {
  private readonly router = inject(Router);
  private readonly location = inject(LocationStrategy);

  /** The current path with its query string, without the fragment; follows every finished navigation. */
  public readonly path = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      startWith(null),
      map(() => this.current()),
    ),
    { initialValue: this.current() },
  );

  /** The `href` for a fragment on this page. Read it in a template or `computed` so it follows the path. */
  public href(fragment: string): string {
    return `${this.path()}#${fragment}`;
  }

  private current(): string {
    const url = this.router.serializeUrl(publicRouteUrl(this.router)).split('#')[0] ?? '';
    return this.location.prepareExternalUrl(url);
  }
}
