import { Injectable, inject, RESPONSE_INIT } from '@angular/core';
import { type CanMatchFn } from '@angular/router';
import { catchError, map, type Observable, of, shareReplay } from 'rxjs';

import { SiteApi } from '../contexts/website/api/site';

import { markUnavailable } from './unavailable';

/** The public snapshot stays separate from the signed-in admin snapshot. */
@Injectable({ providedIn: 'root' })
export class PublicModuleState {
  // Share the request before catching errors: shareReplay resets on failure, so later reads recover (issue 2698).
  private readonly modules = inject(SiteApi)
    .get()
    .pipe(
      map(site => site.modules ?? []),
      shareReplay({ bufferSize: 1, refCount: false }),
    );

  /**
   * SiteApi shares one deadline and one request across every public reader, including SSR.
   * Reports `unknown` when the site settings could not be read, distinct from a module switched off.
   */
  public publicState(module: string): Observable<'active' | 'off' | 'unknown'> {
    return this.modules.pipe(
      map((modules): 'active' | 'off' => {
        if (modules.includes(module)) return 'active';
        return 'off';
      }),
      catchError(() => of('unknown' as const)),
    );
  }

  /** Reports `false` while the settings cannot be read so UI readers stay quiet. */
  public publicActive(module: string): Observable<boolean> {
    return this.publicState(module).pipe(map(state => state === 'active'));
  }
}

/**
 * Matches active modules (`Cache-Control: private, no-store`), lets off modules fall through to the
 * real not-found route (404 on SSR), and lets unknown modules match as temporarily unavailable
 * (503 with `Retry-After` and `no-store` on SSR, issue 2698) so a brief outage never answers "not found".
 */
export function publicModuleActive(module: string): CanMatchFn {
  return () => {
    const response = inject(RESPONSE_INIT, { optional: true });
    return inject(PublicModuleState)
      .publicState(module)
      .pipe(
        map(state => {
          if (state === 'unknown') {
            markUnavailable(response);
            return true;
          }
          if (response !== null) {
            const headers = new Headers(response.headers);

            headers.set('Cache-Control', 'private, no-store');
            response.headers = headers;
            if (state === 'off') response.status = 404;
          }
          return state === 'active';
        }),
      );
  };
}
