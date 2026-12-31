import { isPlatformServer } from '@angular/common';
import { Injectable, inject, makeStateKey, PLATFORM_ID, TransferState } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { defer, type Observable, of, tap } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

/** `GET /api/legal/{locale}/{slug}`: `locale` is the language that was served, which falls back to English. */
export interface LegalContent {
  readonly slug: string;
  readonly locale: Locale;
  readonly title: string;
  /** Sanitized HTML of the Markdown pipeline, with `span.bx-contact` placeholders instead of contact values. */
  readonly bodyHtml: string;
  /** ISO 8601 timestamp in UTC. */
  readonly updatedAt: string;
}

/** The legal pages of the operator (R-23-02); an unknown slug is a 404 `ApiError`. */
@Injectable({ providedIn: 'root' })
export class LegalApi {
  private readonly api = inject(ApiClient);
  private readonly state = inject(TransferState);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));

  public page(locale: Locale, slug: string): Observable<LegalContent> {
    const key = makeStateKey<LegalContent | null>(`bx-legal-${locale}-${slug}`);

    return defer(() => {
      const transferred = this.server ? null : this.state.get(key, null);

      if (transferred !== null) {
        this.state.remove(key);
        return of(transferred);
      }

      // Angular excludes no-cache and no-store responses from its HTTP transfer cache. Hand over only the public DTO
      // of this render, with contact placeholders intact; later requests revalidate normally (no-cache with ETag).
      return this.api.get<LegalContent>(`/api/legal/${locale}/${encodeURIComponent(slug)}`).pipe(
        tap(page => {
          if (this.server) this.state.set(key, page);
        }),
      );
    });
  }
}
