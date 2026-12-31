import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { type AdminNavigation, type PageMutationContext } from '../navigation';

export type ContentState = 'draft' | 'published' | 'scheduled' | 'expired';
/** Whole-content trash is independent of the publication and ordinary save states. */
export type ContentStatus = ContentState | 'trash';
export type ContentSort =
  | 'title'
  | 'languages'
  | 'status'
  | 'appearsIn'
  | 'changed'
  | 'publication';

/** One placement of content in a structure root, or only its existence when the reader may not see hidden entries. */
export interface ContentPlacement {
  readonly entryId?: string;
  readonly pageId?: string;
  readonly root: string;
  readonly hidden?: true;
  readonly rootLabels?: Readonly<Partial<Record<Locale, string>>>;
  readonly owner?: boolean;
  readonly path?: readonly {
    readonly id: string;
    readonly labels: Readonly<Partial<Record<Locale, string>>>;
  }[];
  readonly urls?: Readonly<Partial<Record<Locale, string>>>;
}
export interface ContentListing {
  readonly pageId: string;
  /** A Listing in a hidden menu entry is shown to editors without labels or addresses. */
  readonly hidden?: true;
  readonly labels?: Readonly<Partial<Record<Locale, string>>>;
  readonly urls?: Readonly<Partial<Record<Locale, string>>>;
}
export interface ContentItem {
  readonly blogListings?: readonly {
    readonly id: string;
    readonly labels: Readonly<Partial<Record<Locale, string>>> | null;
    readonly published: boolean;
    readonly selected: boolean;
  }[];
  readonly id: string;
  readonly kind: 'page' | 'post';
  readonly status: 'draft' | 'published';
  readonly trashed?: boolean;
  readonly publicationState: ContentState;
  /** A language of it should be public by now, and nothing published it (issue 3055). */
  readonly overdue?: boolean;
  readonly publishedAt: string | null;
  readonly changedAt: string | null;
  readonly visibleFrom?: string | null;
  readonly visibleUntil?: string | null;
  readonly title: string;
  readonly languages: readonly {
    readonly locale: Locale;
    readonly title: string;
    readonly slug: string;
  }[];
  readonly placements: readonly ContentPlacement[];
  readonly appearsIn: readonly ContentListing[];
  readonly mismatches: readonly string[];
}
export interface ContentList {
  readonly items: readonly ContentItem[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly pageSize: number;
  readonly routesRevision: string;
  /**
   * True when the server stopped scanning at its cap.
   * Totals then cover only the items selected by the requested ordering.
   */
  readonly truncated?: boolean;
  readonly trashTotal?: number;
  readonly trashTruncated?: boolean;
}
export interface ContentQuery {
  readonly tag?: string;
  readonly search?: string;
  readonly status?: ContentStatus | '';
  readonly language?: Locale | '';
  readonly kind?: 'page' | 'post' | '';
  readonly notPlaced?: boolean;
  readonly sort?: ContentSort;
  readonly direction?: 'asc' | 'desc';
  readonly page?: number;
  readonly pageSize?: number;
}
export type ContentDetail = ContentItem & { readonly routesRevision: string };

/** The separated Content area (issue 934): list, one item and placements that reuse the structure write path. */
@Injectable({ providedIn: 'root' })
export class AdminContentApi {
  private readonly api = inject(ApiClient);
  public list(query: ContentQuery): Observable<ContentList> {
    const params: Record<string, string | number> = {};
    for (const key of [
      'search',
      'status',
      'language',
      'kind',
      'tag',
      'sort',
      'direction',
    ] as const) {
      const value = query[key];
      if (value !== undefined && value !== '') params[key] = value;
    }
    if (query.notPlaced === true) params['notPlaced'] = 'true';
    if (query.page !== undefined) params['page'] = query.page;
    if (query.pageSize !== undefined) params['pageSize'] = query.pageSize;
    return this.api.get('/api/admin/content', params, { cache: false });
  }
  public get(id: string): Observable<ContentDetail> {
    return this.api.get(`/api/admin/content/${encodeURIComponent(id)}`, {}, { cache: false });
  }
  public place(
    id: string,
    body: PageMutationContext & {
      readonly revision: number;
      readonly parentId: string | null;
      readonly beforeId: string | null;
    },
    root?: string,
  ): Observable<AdminNavigation> {
    return this.api.post(
      `/api/admin/content/${encodeURIComponent(id)}/placements` + this.rootQuery(root),
      body,
    );
  }
  public unplace(
    id: string,
    entryId: string,
    revision: number,
    context: PageMutationContext & { readonly confirmMembershipRemoval?: boolean },
    root?: string,
  ): Observable<void> {
    return this.api.delete(
      `/api/admin/content/${encodeURIComponent(id)}/placements/${encodeURIComponent(entryId)}?revision=${revision}&confirm=true&routesRevision=${encodeURIComponent(context.routesRevision)}&confirmPaths=${String(context.confirmPaths ?? false)}&confirmMembershipRemoval=${String(context.confirmMembershipRemoval ?? false)}${root === undefined ? '' : '&root=' + encodeURIComponent(root)}`,
    );
  }
  private rootQuery(root?: string): string {
    return root === undefined ? '' : '?root=' + encodeURIComponent(root);
  }
}
