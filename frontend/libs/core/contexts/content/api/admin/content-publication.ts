import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient, type ApiMutationOptions } from '../../../../api/api-client';
import { type PublicationCheck } from '../publication-references';

@Injectable({ providedIn: 'root' })
export class ContentPublicationApi {
  private readonly api = inject(ApiClient);

  public publicationCheck(
    id: string,
    locale?: Locale,
    options: ApiMutationOptions = {},
  ): Observable<PublicationCheck> {
    return this.api.get(
      `/api/admin/content/${encodeURIComponent(id)}/publication-check`,
      locale === undefined ? {} : { locale },
      { ...options, cache: false },
    );
  }
}
