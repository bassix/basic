import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { type EditorPathChange } from '../editor-problem';
import { type ReleaseMedia } from '../publication-references';

import { type EditorLanguage } from './editor-pages';

export type PageAction = 'trash' | 'restore' | 'delete' | 'withdraw';
export type PageListState = EditorLanguage['state'] | 'changes' | 'expired';
export interface PageListItem {
  readonly publicationRevision: string;
  readonly id: string;
  readonly version: number;
  readonly type: 'page' | 'post' | 'listing';
  readonly listingType: 'blog' | 'news' | null;
  readonly home: boolean;
  readonly hasDescendants: boolean;
  readonly trashed: boolean;
  readonly title: string;
  readonly path: string | null;
  readonly locale: Locale;
  readonly fallbackLocale: Locale | null;
  readonly languages: readonly EditorLanguage[];
  readonly entryId: string;
  readonly root: string;
  readonly publicUrl: string | null;
  readonly publishedAt?: string | null;
  readonly updatedAt: string | null;
}
export interface PageListQuery {
  readonly search: string;
  readonly category?: string;
  readonly tag?: string;
  readonly type: '' | 'page' | 'post' | 'listing';
  readonly state: PageListState | '';
  readonly language: Locale | '';
  readonly status: '' | 'trash';
  readonly sort: 'title' | 'type' | 'state' | 'changed' | 'publication';
  readonly direction: 'asc' | 'desc';
  readonly page: number;
  readonly pageSize: number;
}
export const PAGE_LIST_DEFAULT: PageListQuery = {
  search: '',
  type: '',
  state: '',
  language: '',
  status: '',
  sort: 'changed',
  direction: 'desc',
  page: 1,
  pageSize: 25,
};
export interface PageListPage {
  readonly items: readonly PageListItem[];
  readonly total: number;
  /** Outside the trash and in it, both with the filters that the other view knows as well. */
  readonly activeTotal: number;
  readonly trashTotal: number;
  readonly page: number;
  readonly pages: number;
}
export interface PageActionItem {
  readonly publicationRevision?: string;
  readonly id: string;
  readonly version: number;
}
export interface PagePublishItem extends PageActionItem {
  readonly locale: Locale;
  readonly revision: number;
  readonly checkRevision: string;
  readonly releaseMedia?: readonly ReleaseMedia[];
}
export interface PageActionResult {
  readonly id: string;
  readonly changed: boolean;
  readonly reason: string | null;
  readonly paths?: readonly EditorPathChange[];
  readonly path?: string;
  readonly pageTitle?: string;
}
@Injectable({ providedIn: 'root' })
export class PageAdministrationApi {
  private readonly api = inject(ApiClient);
  public list(query: PageListQuery, locale: Locale): Observable<PageListPage> {
    return this.api.get('/api/admin/pages', { ...query, locale }, { cache: false });
  }
  public change(
    item: PageActionItem,
    action: Exclude<PageAction, 'withdraw'>,
    confirmPaths = false,
  ): Observable<PageActionResult> {
    const path = `/api/admin/pages/${encodeURIComponent(item.id)}`;
    const body = {
      version: item.version,
      publicationRevision: item.publicationRevision,
      confirmPaths,
    };
    return action === 'delete'
      ? this.api.deleteBody(path, body)
      : this.api.post(`${path}/${action}`, body);
  }
  public publish(
    items: readonly PagePublishItem[],
  ): Observable<{ readonly items: readonly PageActionResult[] }> {
    return this.api.post(
      '/api/admin/pages/bulk',
      {
        action: 'publish',
        items: items.map(({ releaseMedia, ...draft }) => ({
          ...draft,
          ...(releaseMedia?.length
            ? {
                releaseMedia: Object.fromEntries(
                  releaseMedia.map(image => [image.id, image.version]),
                ),
              }
            : {}),
        })),
      },
      { handleForbidden: true },
    );
  }
  public bulk(
    action: PageAction,
    items: readonly PageActionItem[],
    confirmPaths = false,
  ): Observable<{ readonly items: readonly PageActionResult[] }> {
    return this.api.post(
      '/api/admin/pages/bulk',
      { action, items, confirmPaths },
      { handleForbidden: true },
    );
  }
}
