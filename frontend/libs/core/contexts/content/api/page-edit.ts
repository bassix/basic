import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export type PageEditTarget =
  | { readonly kind: 'page' | 'content' | 'section'; readonly id: string; readonly locale: Locale }
  | {
      readonly kind: 'legal';
      readonly id: 'imprint' | 'privacy' | 'terms';
      readonly locale: Locale;
    };

export interface PageEditAccess {
  readonly allowed: boolean;
  readonly entryId: string | null;
  readonly root: string | null;
}

/** Permission reads belong only to the hydrated browser and never enter the transfer cache. */
@Injectable({ providedIn: 'root' })
export class PageEditApi {
  private readonly api = inject(ApiClient);

  public check(target: PageEditTarget): Observable<PageEditAccess> {
    const suffix = target.kind === 'legal' ? `/${target.locale}` : '';
    return this.api.get(
      `/api/admin/page-edit/${target.kind}/${encodeURIComponent(target.id)}${suffix}`,
      {},
      { cache: false },
    );
  }
}
