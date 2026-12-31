import { Injectable, type Signal, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SiteApi } from '@basic/api';
import { type Observable, catchError, map, of, shareReplay, timeout } from 'rxjs';

import { type ShellLink } from './shell-links';

/** The longest the server waits for `/api/site`, as for the account entry: below the 5 s node health check. */
export const LEGAL_SITE_TIMEOUT_MS = 4000;

/**
 * The legal pages of the starter in the footer (R-41-02: they are core pages, a build-out does not list them). The
 * terms follow only while they are switched on (`TERMS_LINK`).
 */
export const LEGAL_LINKS: readonly ShellLink[] = [
  { labelKey: 'shell.legalNotice', path: 'legal-notice' },
  { labelKey: 'shell.privacy', path: 'privacy' },
];

export const TERMS_LINK: ShellLink = { labelKey: 'shell.terms', path: 'terms' };

/**
 * Whether the terms page is switched on (`legal.terms` of `/api/site`, R-23-03), read once per application (on the
 * server once per render) through the transfer cache, so the footer link and the terms route agree within one page
 * load and the next page load sees a change at once. `terms$` is `true` or `false` as the site says (a missing field
 * is off) and `null` when the settings could not be read in time; `links` are the legal links of the footer, with the
 * terms only for an explicit `true`.
 */
@Injectable({ providedIn: 'root' })
export class LegalLinks {
  public readonly terms$: Observable<boolean | null> = inject(SiteApi)
    .get()
    .pipe(
      timeout({ first: LEGAL_SITE_TIMEOUT_MS }),
      map(site => site.legal?.terms === true),
      catchError(() => of(null)),
      shareReplay(1),
    );

  private readonly terms = toSignal(this.terms$, { initialValue: null });

  public readonly links: Signal<readonly ShellLink[]> = computed(() =>
    this.terms() === true ? [...LEGAL_LINKS, TERMS_LINK] : LEGAL_LINKS,
  );
}
