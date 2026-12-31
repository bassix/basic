import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { type PublicationCheck } from '../publication-references';

import { type AdminLanguageStates, type LanguageStateChange } from './content-languages';

export interface PageLanguageStateChange extends LanguageStateChange {
  readonly checkRevision?: string;
}

/** Page publication uses the existing strip contract without changing legacy content endpoints. */
@Injectable({ providedIn: 'root' })
export class PagePublicationApi {
  private readonly api = inject(ApiClient);

  public list(pageId: string): Observable<AdminLanguageStates> {
    return this.api.get(`${this.path(pageId)}/languages`, {}, { cache: false });
  }

  public change(
    pageId: string,
    locale: Locale,
    change: PageLanguageStateChange,
  ): Observable<AdminLanguageStates> {
    const { version, ...fields } = change;
    return this.api.post(
      `${this.path(pageId)}/languages/${encodeURIComponent(locale)}/state`,
      { ...fields, revision: version ?? 0 },
      { handleForbidden: true },
    );
  }

  public checkSelection(
    ids: readonly string[],
    locale: Locale,
  ): Observable<{
    readonly items: readonly {
      readonly id: string;
      readonly language?: AdminLanguageStates['languages'][number] | null;
      readonly retainedDate?: string | null;
      readonly check?: PublicationCheck;
      readonly reason?: string;
    }[];
  }> {
    return this.api.post(
      '/api/admin/pages/bulk/publication-check',
      { ids, locale },
      { handleForbidden: true },
    );
  }

  public publicationCheck(pageId: string, locale?: Locale): Observable<PublicationCheck> {
    return this.api.get(`${this.path(pageId)}/publication-check`, locale ? { locale } : {}, {
      cache: false,
    });
  }

  private path(pageId: string): string {
    return `/api/admin/pages/${encodeURIComponent(pageId)}`;
  }
}
