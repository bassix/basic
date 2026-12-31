import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';

import { type PageBlock } from './block-types';
import { type ContentUsage, type EditorContentSummary } from './editor-pages';
import { type PageActionItem, type PageActionResult } from './page-administration';

export type ContentAction = 'trash' | 'restore' | 'delete';
export interface ContentListQuery {
  readonly search: string;
  readonly usage: '' | 'used' | 'unused';
  readonly state: '' | 'published' | 'changes' | 'draft';
  readonly language: Locale | '';
  readonly status: '' | 'trash';
  readonly sort: 'name' | 'usage' | 'changed';
  readonly direction: 'asc' | 'desc';
  readonly page: number;
  readonly pageSize: number;
}
export interface ContentListItem extends EditorContentSummary {
  readonly usedOnMore: number;
  readonly updatedAt: string | null;
}
export interface ContentListPage {
  readonly items: readonly ContentListItem[];
  readonly total: number;
  /** Outside the trash and in it, both with the filters that the other view knows as well. */
  readonly activeTotal: number;
  readonly trashTotal: number;
  readonly page: number;
  readonly pages: number;
}
export interface ContentSave {
  readonly version?: number;
  readonly name: string;
  readonly type?: 'section';
  readonly blocks: readonly PageBlock[];
}
export interface ContentTrashCheck {
  readonly usedOnCount: number;
  readonly usedOn: readonly ContentUsage[];
}

@Injectable({ providedIn: 'root' })
export class ContentAdministrationApi {
  private readonly api = inject(ApiClient);
  public list(query: ContentListQuery, locale: Locale): Observable<ContentListPage> {
    return this.api.get('/api/admin/contents', { ...query, locale }, { cache: false });
  }
  public save(id: string | null, body: ContentSave): Observable<PageActionItem> {
    return id === null
      ? this.api.post('/api/admin/contents', body)
      : this.api.put(`/api/admin/contents/${encodeURIComponent(id)}`, body);
  }
  public copy(id: string, name: string): Observable<PageActionItem> {
    return this.api.post(`/api/admin/contents/${encodeURIComponent(id)}/copy`, { name });
  }
  public trashCheck(id: string, locale: Locale): Observable<ContentTrashCheck> {
    return this.api.get(
      `/api/admin/contents/${encodeURIComponent(id)}/trash-check`,
      { locale },
      { cache: false },
    );
  }
  public change(item: PageActionItem, action: ContentAction): Observable<PageActionResult> {
    const path = `/api/admin/contents/${encodeURIComponent(item.id)}`;
    return action === 'delete'
      ? this.api.deleteBody(path, { version: item.version })
      : this.api.post(`${path}/${action}`, { version: item.version });
  }
  public bulk(
    action: ContentAction,
    items: readonly PageActionItem[],
  ): Observable<{ readonly items: readonly PageActionResult[] }> {
    return this.api.post('/api/admin/contents/bulk', { action, items }, { handleForbidden: true });
  }
}
