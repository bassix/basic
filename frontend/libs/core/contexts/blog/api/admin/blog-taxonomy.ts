import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { map, type Observable } from 'rxjs';

import { ApiClient, type ApiMutationOptions } from '../../../../api/api-client';

export type BlogTaxonomyKind = 'categories' | 'tags';

export interface BlogTermTranslation {
  readonly locale: Locale;
  readonly name: string;
  readonly slug: string;
}

export interface AdminBlogTerm {
  readonly id: string;
  readonly kind: 'category' | 'tag';
  readonly trashed?: boolean;
  readonly parentId: string | null;
  readonly sortOrder: number;
  readonly depth: number;
  readonly translations: readonly BlogTermTranslation[];
  readonly postCount: number;
  readonly trashedPostCount?: number;
  readonly childCount: number;
  readonly isDefault?: boolean;
  readonly rootKey?: string | null;
  readonly rootLabels?: Readonly<Partial<Record<Locale, string>>>;
  readonly paths: Readonly<Partial<Record<Locale, string | null>>>;
  readonly missingAncestors: Readonly<Partial<Record<Locale, readonly string[]>>>;
}

export interface AdminBlogTermDetail extends AdminBlogTerm {
  readonly usageRevision: string;
}

/** The resource serializer omits a null parent on detail/write responses. */
interface BlogTermResponse extends Omit<AdminBlogTermDetail, 'parentId'> {
  readonly parentId?: string | null;
}

function detail(response: BlogTermResponse): AdminBlogTermDetail {
  return { ...response, parentId: response.parentId ?? null };
}

export interface BlogTermChange {
  readonly translations: readonly BlogTermTranslation[];
  readonly parentId?: string | null;
  readonly sortOrder?: number;
  readonly confirmSlugChanges?: boolean;
}

export interface BlogTermDeletion {
  readonly confirm: true;
  readonly usageRevision: string;
  readonly reassignTo?: string | null;
  readonly childPolicy?: 'move_up' | 'reassign';
  readonly childParentId?: string | null;
  readonly confirmSlugChanges?: boolean;
}

export interface AdminBlogTerms {
  readonly items: readonly AdminBlogTerm[];
}

export interface BlogRoot {
  readonly key: string;
  readonly purpose: 'taxonomy';
  readonly labels: Readonly<Partial<Record<Locale, string>>>;
  readonly sortOrder: number;
  readonly reserved: boolean;
}
export interface BlogRootCatalog {
  readonly revision: number;
  readonly items: readonly BlogRoot[];
}
export interface BlogRootRemoval {
  readonly key: string;
  readonly mode: 'clear' | 'delete';
  readonly revision: number;
  readonly treeRevision: number;
  readonly usageRevision: string;
  readonly categoryCount: number;
  readonly trashCount?: number;
  readonly postCount: number;
  readonly membershipCount: number;
  readonly preservedIds: readonly string[];
  readonly removedIds: readonly string[];
  readonly navigationReferenceCount: number | null;
}

export interface BlogTaxonomyPageQuery {
  readonly page: number;
  readonly size: number;
  readonly q?: string;
  readonly locale?: string;
  readonly sort?: 'name' | 'usage';
  readonly unused?: boolean;
  readonly trash?: boolean;
  readonly root?: string;
}
export interface AdminBlogTermPage extends AdminBlogTerms {
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly pageSize: number;
  readonly unusedCount: number;
}

/** Private taxonomy operations use stable IDs and the server's current informed confirmation. */
@Injectable({ providedIn: 'root' })
export class BlogTaxonomyApi {
  private readonly api = inject(ApiClient);

  public list(kind: BlogTaxonomyKind, root?: string, trash = false): Observable<AdminBlogTerms> {
    return this.api.get(
      this.path(kind),
      { ...(root === undefined ? {} : { root }), ...(trash ? { trash: '1' } : {}) },
      { cache: false },
    );
  }

  public page(kind: BlogTaxonomyKind, query: BlogTaxonomyPageQuery): Observable<AdminBlogTermPage> {
    return this.api.get(
      this.path(kind),
      {
        page: query.page,
        size: query.size,
        q: query.q ?? '',
        locale: query.locale ?? 'en',
        sort: query.sort ?? 'name',
        unused: query.unused ? '1' : '0',
        trash: query.trash ? '1' : '0',
        ...(query.root === undefined ? {} : { root: query.root }),
      },
      { cache: false },
    );
  }

  public get(
    kind: BlogTaxonomyKind,
    id: string,
    root?: string,
    options: ApiMutationOptions = {},
  ): Observable<AdminBlogTermDetail> {
    return this.api
      .get<BlogTermResponse>(this.path(kind, id), root === undefined ? {} : { root }, {
        ...options,
        cache: false,
      })
      .pipe(map(detail));
  }

  public save(
    kind: BlogTaxonomyKind,
    id: string | null,
    change: BlogTermChange,
    root?: string,
  ): Observable<AdminBlogTermDetail> {
    const response =
      id === null
        ? this.api.post<BlogTermResponse>(this.path(kind) + this.rootQuery(root), change)
        : this.api.put<BlogTermResponse>(this.path(kind, id) + this.rootQuery(root), change);
    return response.pipe(map(detail));
  }

  public trash(
    kind: BlogTaxonomyKind,
    id: string,
    confirmation: Omit<BlogTermDeletion, 'reassignTo'>,
    root?: string,
    options: ApiMutationOptions = {},
  ): Observable<AdminBlogTermDetail> {
    return this.api
      .post<BlogTermResponse>(
        `${this.path(kind, id)}/trash${this.rootQuery(root)}`,
        confirmation,
        options,
      )
      .pipe(map(detail));
  }

  public restore(
    kind: BlogTaxonomyKind,
    id: string,
    confirmation: Omit<BlogTermDeletion, 'reassignTo'>,
    root?: string,
    options: ApiMutationOptions = {},
  ): Observable<AdminBlogTermDetail> {
    return this.api
      .post<BlogTermResponse>(
        `${this.path(kind, id)}/restore${this.rootQuery(root)}`,
        confirmation,
        options,
      )
      .pipe(map(detail));
  }

  public remove(
    kind: BlogTaxonomyKind,
    id: string,
    confirmation: BlogTermDeletion,
    root?: string,
    options: ApiMutationOptions = {},
  ): Observable<void> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(confirmation)) {
      if (value !== undefined) query.set(key, value === null ? '' : String(value));
    }
    if (root !== undefined) query.set('root', root);
    return this.api.delete(`${this.path(kind, id)}?${query.toString()}`, {}, options);
  }

  public reorder(
    parentId: string | null,
    ids: readonly string[],
    root?: string,
  ): Observable<AdminBlogTerms> {
    return this.api.post(`${this.path('categories')}/reorder${this.rootQuery(root)}`, {
      parentId,
      ids,
    });
  }

  public merge(
    id: string,
    targetId: string,
    usageRevision: string,
  ): Observable<AdminBlogTermDetail> {
    return this.api
      .post<BlogTermResponse>(`${this.path('tags', id)}/merge`, {
        targetId,
        confirm: true,
        usageRevision,
      })
      .pipe(map(detail));
  }

  public roots(): Observable<BlogRootCatalog> {
    return this.api.get(this.rootPath(), {}, { cache: false });
  }
  public saveRoot(
    key: string | null,
    revision: number,
    labels: Readonly<Partial<Record<Locale, string>>>,
  ): Observable<BlogRootCatalog> {
    return key === null
      ? this.api.post(this.rootPath(), { revision, labels })
      : this.api.put(this.rootPath(key), { revision, labels });
  }
  public reorderRoots(revision: number, keys: readonly string[]): Observable<BlogRootCatalog> {
    return this.api.post(`${this.rootPath()}/reorder`, { revision, keys });
  }
  public rootRemoval(key: string): Observable<BlogRootRemoval> {
    return this.api
      .get<{ readonly removal: BlogRootRemoval }>(
        `${this.rootPath(key)}/removal`,
        {},
        { cache: false },
      )
      .pipe(map(response => response.removal));
  }
  public removeRoot(preview: BlogRootRemoval): Observable<BlogRootCatalog> {
    return this.api.post(`${this.rootPath(preview.key)}/remove`, {
      revision: preview.revision,
      treeRevision: preview.treeRevision,
      usageRevision: preview.usageRevision,
      confirm: true,
      acknowledgeLinks: true,
    });
  }
  private rootPath(key?: string): string {
    return `/api/admin/blog/category-roots${key === undefined ? '' : `/${encodeURIComponent(key)}`}`;
  }
  private rootQuery(root?: string): string {
    return root === undefined ? '' : `?root=${encodeURIComponent(root)}`;
  }
  private path(kind: BlogTaxonomyKind, id?: string): string {
    return `/api/admin/blog/${kind}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;
  }
}
