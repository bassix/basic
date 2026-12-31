import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export interface MailPreview {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export interface MailPreviewCatalogue {
  readonly templates: readonly string[];
  readonly locales: readonly Locale[];
}

@Injectable({ providedIn: 'root' })
export class MailPreviewsApi {
  private readonly api = inject(ApiClient);

  public list(): Observable<MailPreviewCatalogue> {
    return this.api.get<MailPreviewCatalogue>('/api/admin/mail-previews', {}, { cache: false });
  }

  public get(template: string, locale: Locale): Observable<MailPreview> {
    return this.api.get<MailPreview>(
      `/api/admin/mail-previews/${encodeURIComponent(template)}/${locale}`,
      {},
      { cache: false },
    );
  }
}
