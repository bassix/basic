import { Injectable, inject } from '@angular/core';
import { map, type Observable } from 'rxjs';

import { ApiClient } from './api-client';

export interface PaletteHit {
  readonly title: string;
  readonly meta: string;
  readonly kind: string;
  readonly route: string;
}

@Injectable({ providedIn: 'root' })
export class PaletteApi {
  private readonly client = inject(ApiClient);

  public search(provider: string, q: string): Observable<readonly PaletteHit[]> {
    return this.client
      .get<{ items: readonly PaletteHit[] }>(
        '/api/admin/search/' + encodeURIComponent(provider),
        { q },
        { cache: false, handleForbidden: true },
      )
      .pipe(map(response => response.items));
  }
}
