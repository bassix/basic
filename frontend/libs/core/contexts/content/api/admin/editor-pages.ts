import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable, of } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { type AdminNavigation } from '../navigation';
import { type PreviewBlock } from '../page-types';
import { type StructureRootCatalog } from '../structure-roots';

import { type PageBlock } from './block-types';
import { type AdminLanguageState } from './content-languages';

export interface EditorLanguage {
  readonly locale: Locale;
  readonly state: 'absent' | 'draft' | 'published' | 'scheduled' | 'not_planned';
  /** Its planned time passed and nothing published it (issue 3055). */
  readonly overdue?: boolean;
  readonly unpublishedChanges: boolean;
}

export interface ContentUsage {
  readonly pageId: string;
  readonly title: string;
  readonly type: string;
  readonly path: string;
  readonly publishedLanguages: readonly Locale[];
}

export interface EditorContentSummary {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly type: 'section';
  readonly blockTypes: readonly string[];
  readonly trashed: boolean;
  readonly languages: readonly EditorLanguage[];
  readonly usedOn: readonly ContentUsage[];
  readonly usedOnCount: number;
}

export interface EditorContent extends EditorContentSummary {
  readonly blocks: readonly PageBlock[];
}

export interface EditorPageContent extends Omit<EditorContentSummary, 'id'> {
  readonly contentId: string;
  readonly position: number;
}

export interface EditorPageTranslation {
  readonly copyPath?: string;
  readonly locale: Locale;
  readonly title: string;
  readonly slug: string;
  readonly slugAutomatic: boolean;
  readonly excerpt: string;
  readonly eyebrow?: string;
  readonly teaserCaption?: string;
  readonly seoTitle: string;
  readonly metaDescription: string;
  readonly noindex: boolean;
  readonly nofollow: boolean;
  readonly path?: string;
  readonly parentPath?: string;
  readonly formerPaths?: readonly string[];
}

export interface EditorPage {
  readonly publicationRevision: string;
  readonly commentsOpen?: boolean;
  readonly id: string;
  readonly version: number;
  readonly type: 'page' | 'post' | 'listing';
  readonly listingType?: 'blog' | 'news' | null;
  readonly members?: readonly string[];
  readonly includeSubListings?: boolean;
  readonly entryId: string;
  readonly root: string;
  readonly home: boolean;
  readonly hasDescendants?: boolean;
  readonly trashed: boolean;
  readonly translations: readonly EditorPageTranslation[];
  readonly languages: readonly AdminLanguageState[];
  readonly contents: readonly EditorPageContent[];
  readonly teaserMediaId: string | null;
  readonly visibleFrom: string | null;
  readonly visibleUntil: string | null;
  readonly publishedAt: string | null;
  readonly categoryIds: readonly string[];
  readonly tagIds: readonly string[];
}

export type EditorContentChange =
  | {
      readonly contentId: string;
      readonly version?: number;
      readonly name?: string;
      readonly blocks?: readonly PageBlock[];
    }
  | {
      readonly new: {
        readonly name: string;
        readonly type: 'section';
        readonly blocks: readonly PageBlock[];
      };
    }
  | { readonly copyOf: string; readonly name: string; readonly blocks: readonly PageBlock[] };

export interface EditorPageChange {
  readonly commentsOpen?: boolean;
  readonly version?: number;
  readonly entry?: {
    readonly root: string;
    readonly parentId: string | null;
    readonly beforeId: string | null;
  };
  readonly type?: 'page' | 'post' | 'listing';
  readonly listingType?: 'blog' | 'news';
  readonly members?: readonly string[];
  readonly includeSubListings?: boolean;
  readonly translations: readonly EditorPageTranslation[];
  readonly teaserMediaId: string | null;
  readonly visibleFrom: string | null;
  readonly visibleUntil: string | null;
  readonly publishedAt?: string | null;
  readonly categoryIds?: readonly string[];
  readonly tagIds?: readonly string[];
  readonly newTags?: readonly string[];
  readonly contents: readonly EditorContentChange[];
  readonly confirmPaths?: boolean;
}

export interface ContentPickerPage {
  readonly items: readonly EditorContentSummary[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

export interface EditorPageChoice {
  readonly id: string;
  readonly labels: Readonly<Partial<Record<Locale, string>>>;
  readonly paths: Readonly<Partial<Record<Locale, string>>>;
}

export interface EditorPageChoices {
  readonly commentsDefaultOpen?: boolean;
  readonly pageTypes?: readonly ('page' | 'post' | 'listing')[];
  readonly items: readonly EditorPageChoice[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

/** The v4 editor's working copy is written exactly once; reads never enter SSR transfer state. */
@Injectable({ providedIn: 'root' })
export class EditorPagesApi {
  private readonly api = inject(ApiClient);

  public choices(search: string, page: number): Observable<EditorPageChoices> {
    return this.api.get(
      '/api/admin/pages/choices',
      { search, page, pageSize: 25 },
      { cache: false },
    );
  }

  public selectedChoices(ids: readonly string[]): Observable<EditorPageChoices> {
    if (ids.length > 20)
      throw new RangeError('Page choices accept at most 20 selected IDs per request.');
    if (ids.length === 0) return of({ items: [], total: 0, page: 1, pages: 1 });
    return this.api.get(
      '/api/admin/pages/choices',
      Object.fromEntries(ids.map((id, index) => [`ids[${index}]`, id])),
      { cache: false },
    );
  }

  public get(id: string, locale?: Locale, copyParent?: string): Observable<EditorPage> {
    return this.api.get(
      `/api/admin/pages/${encodeURIComponent(id)}`,
      { ...(locale ? { locale } : {}), ...(copyParent ? { copyParent } : {}) },
      {
        cache: false,
      },
    );
  }

  public roots(): Observable<StructureRootCatalog> {
    return this.api.get('/api/admin/structure/roots', {}, { cache: false });
  }

  public structure(root: string): Observable<AdminNavigation> {
    return this.api.get('/api/admin/structure', { root }, { cache: false });
  }

  public save(
    id: string | null,
    change: EditorPageChange,
    locale?: Locale,
  ): Observable<EditorPage> {
    const suffix = locale ? `?locale=${encodeURIComponent(locale)}` : '';
    return id === null
      ? this.api.post(`/api/admin/pages${suffix}`, change)
      : this.api.put(`/api/admin/pages/${encodeURIComponent(id)}${suffix}`, change);
  }

  /** Use the snapshot the editor confirmed. A conflict requires a new confirmation. */
  public copy(
    source: Pick<EditorPage, 'id' | 'version'> & {
      readonly contents: readonly Pick<EditorPageContent, 'contentId' | 'usedOnCount'>[];
    },
    entry: NonNullable<EditorPageChange['entry']>,
  ): Observable<EditorPage> {
    const sharedIds = source.contents.filter(row => row.usedOnCount > 1).map(row => row.contentId);
    return this.api.post(`/api/admin/pages/${encodeURIComponent(source.id)}/copy`, {
      entry,
      version: source.version,
      sharedIds,
    });
  }

  public content(id: string, locale?: Locale): Observable<EditorContent> {
    return this.api.get(`/api/admin/contents/${encodeURIComponent(id)}`, locale ? { locale } : {}, {
      cache: false,
    });
  }

  public contents(
    search: string,
    usage: string,
    page: number,
    locale?: Locale,
  ): Observable<ContentPickerPage> {
    return this.api.get(
      '/api/admin/contents',
      { search, usage, page, pageSize: 25, ...(locale ? { locale } : {}) },
      { cache: false },
    );
  }

  public preview(
    locale: Locale,
    contents: readonly (
      | { readonly contentId: string }
      | { readonly blocks: readonly PageBlock[] }
    )[],
  ): Observable<{ readonly contents: readonly { readonly blocks: readonly PreviewBlock[] }[] }> {
    return this.api.post('/api/admin/pages/preview', { locale, contents });
  }
}
