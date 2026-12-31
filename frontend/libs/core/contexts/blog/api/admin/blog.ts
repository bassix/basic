import { Injectable, inject } from '@angular/core';
import type {
  AdminLanguageState,
  PageContentChange as BlogPostChange,
  ReleaseMedia,
} from '@basic/contexts/content/api';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient, type ApiMutationOptions } from '../../../../api/api-client';

export type {
  PageContentChange as BlogPostChange,
  PageTranslation as BlogTranslation,
} from '@basic/contexts/content/api';

export interface AdminBlogPost extends BlogPostChange {
  /** True while the server keeps staged upgrade blocks out of the public page. */
  readonly paths?: Readonly<Partial<Record<Locale, string>>>;
  readonly blocksStaged?: boolean;
  readonly trashed?: boolean;
  readonly version: number;
  readonly id: string;
  readonly categoryIds: readonly string[];
  readonly languageStates?: readonly AdminLanguageState[];
  readonly publicationState?: 'draft' | 'published' | 'scheduled' | 'expired';
}
export interface AdminBlogCategory {
  readonly id: string;
  readonly translations: readonly {
    readonly locale: Locale;
    readonly name: string;
    readonly slug: string;
  }[];
}
export interface AdminBlogPage {
  readonly items: readonly AdminBlogPost[];
  readonly page: number;
  readonly pages: number;
  readonly total: number;
}
export interface AdminBlogQuery {
  readonly q?: string;
  readonly page: number;
  readonly status: string;
  readonly category: string;
  readonly language?: string;
  readonly tag?: string;
}

/** The B1 contract: full replacements, separate publication actions, private GETs without transfer caching. */
@Injectable({ providedIn: 'root' })
export class BlogAdminApi {
  private readonly api = inject(ApiClient);
  public list(page: number): Observable<AdminBlogPage> {
    return this.api.get('/api/admin/blog/posts', { page }, { cache: false });
  }
  public browse(query: AdminBlogQuery): Observable<AdminBlogPage> {
    const params: Record<string, string | number> = { page: query.page };
    for (const key of ['status', 'category', 'language', 'tag', 'q'] as const) {
      const value = query[key];
      if (value !== undefined && value !== '') params[key] = value;
    }
    return this.api.get('/api/admin/blog/posts', params, { cache: false });
  }
  public get(id: string, options: ApiMutationOptions = {}): Observable<AdminBlogPost> {
    return this.api.get(this.path(id), {}, { ...options, cache: false });
  }
  public categories(): Observable<{ readonly items: readonly AdminBlogCategory[] }> {
    return this.api.get('/api/admin/blog/categories', {}, { cache: false });
  }
  public save(id: string | null, change: BlogPostChange): Observable<AdminBlogPost> {
    return id === null
      ? this.api.post('/api/admin/blog/posts', change)
      : this.api.put(this.path(id), change, { handleForbidden: true });
  }
  public publish(
    id: string,
    published: boolean,
    releaseMedia?: readonly ReleaseMedia[],
    listingId?: string,
  ): Observable<AdminBlogPost> {
    return this.api.post(
      `${this.path(id)}/${published ? 'publish' : 'withdraw'}`,
      {
        ...(releaseMedia === undefined ? {} : { releaseMedia }),
        ...(listingId ? { listingId } : {}),
      },
      { handleForbidden: true },
    );
  }
  public showInBlog(id: string, listingId?: string): Observable<AdminBlogPost> {
    return this.api.post(
      this.path(id) + '/publish',
      { placementOnly: true, ...(listingId ? { listingId } : {}) },
      { handleForbidden: true },
    );
  }
  public remove(id: string): Observable<void> {
    return this.api.delete(this.path(id), {}, { handleForbidden: true });
  }
  public trash(id: string, version: number): Observable<AdminBlogPost> {
    return this.api.post(`${this.path(id)}/trash`, { version }, { handleForbidden: true });
  }
  public restore(id: string, version: number): Observable<AdminBlogPost> {
    return this.api.post(`${this.path(id)}/restore`, { version }, { handleForbidden: true });
  }
  private path(id: string): string {
    return `/api/admin/blog/posts/${encodeURIComponent(id)}`;
  }
}
