import { isPlatformServer } from '@angular/common';
import { Injectable, inject, makeStateKey, PLATFORM_ID, TransferState } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { defer, type Observable, of, switchMap, tap, throwError } from 'rxjs';

import { ApiClient, toApiError } from '../../../api/api-client';
import { ApiError } from '../../../api/api-error';

import { contentPageView, type PublishedContentPage } from './content-pages';
import { ContentPostsApi } from './content-posts';
import {
  type PageDetail,
  type PageSummary,
  type PublicPostTag,
  type PublicTeaserMedia,
} from './page-types';

export interface ManagedListingTag extends PublicPostTag {
  readonly kind?: 'category' | 'tag';
  readonly count: number;
  readonly href: string;
}
export interface ManagedSelectedTag extends ManagedListingTag {
  readonly alternates: readonly { readonly locale: Locale; readonly path: string }[];
}
export interface ManagedTagSeo {
  readonly indexable: boolean;
  readonly canonicalPath: string | null;
  readonly previousPath?: string | null;
  readonly nextPath?: string | null;
  readonly title?: string;
  readonly description?: string;
  readonly nofollow?: boolean;
  readonly alternates: readonly { readonly locale: Locale; readonly path: string }[];
}
export interface ManagedPublicPost extends PageSummary {
  readonly path: string;
  readonly pageId: string;
}
export interface ManagedGroupItem {
  readonly id: string;
  readonly kind: 'page' | 'listing' | 'group';
  readonly title: string;
  readonly teaser: string;
  readonly path: string;
  /** The public teaser image (variants and alt text only), or null without one. */
  readonly teaserMedia: PublicTeaserMedia | null;
}
interface ManagedPublicBase {
  /** Adapted only from the opt-in page read; controls the published-language menu. */
  readonly contentModel?: 'v4';
  readonly eyebrow?: string;
  readonly parentName?: string;
  readonly tags?: readonly ManagedListingTag[];
  readonly tag?: ManagedSelectedTag | null;
  readonly seo?: ManagedTagSeo | null;
  readonly redirectTo?: string | null;
  readonly id: string;
  readonly name: string;
  readonly locale: Locale;
  readonly path: string;
  readonly href: string;
  readonly alternates: readonly { readonly locale: Locale; readonly path: string }[];
  readonly breadcrumbs: readonly { readonly name: string; readonly path: string }[];
  readonly content: PageDetail | null;
  /** The published subpages of a Page, as cards; empty for a Group and a listing. */
  readonly children: readonly ManagedGroupItem[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}
export interface ManagedContentPage extends ManagedPublicBase {
  readonly kind: 'page' | 'listing';
  readonly items: readonly ManagedPublicPost[];
  readonly listing: 'blog' | 'news';
  readonly intro?: NonNullable<PageDetail['blocks']>;
  readonly excerpt?: string;
  readonly feedPath?: string;
}
/** A Group address: the redirect mode names its target, the overview mode lists the subpages (issue 934). */
export interface ManagedGroupPage extends ManagedPublicBase {
  readonly kind: 'group';
  readonly items: readonly ManagedGroupItem[];
  readonly listing: '';
  readonly mode: 'redirect_first_child' | 'overview';
  readonly depth: 'first_level' | 'all_levels';
}
export type ManagedPublicPage = ManagedContentPage | ManagedGroupPage;

/** What a server render hands to the browser: the page it rendered, or the status of an address without one. */
type HandedOver = { readonly page: ManagedPublicPage } | { readonly missing: 404 | 410 };

/**
 * The published pages of the page tree. The server hands the answer it rendered with to the browser through
 * TransferState, because Angular keeps no-cache responses out of its HTTP transfer cache. The browser therefore starts
 * without a request that could fail and replace the delivered page, its canonical link and its robots tag (issue 3054).
 * Each answer is taken once. Every later visit asks the API.
 */
@Injectable({ providedIn: 'root' })
export class ManagedPagesApi {
  private readonly api = inject(ApiClient);
  private readonly posts = inject(ContentPostsApi);
  private readonly state = inject(TransferState);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));

  public resolve(locale: Locale, path: string, page: number): Observable<ManagedPublicPage> {
    const key = makeStateKey<HandedOver | null>(`bx-page-${locale}-${page}-${path}`);

    return defer(() => {
      const handed = this.server ? null : this.state.get(key, null);

      if (handed !== null) {
        this.state.remove(key);
        return 'page' in handed ? of(handed.page) : throwError(() => new ApiError(handed.missing));
      }

      return this.request(locale, path, page).pipe(
        tap({
          next: answer => {
            if (this.server) this.state.set(key, { page: answer });
          },
          error: (error: unknown) => {
            const { status } = toApiError(error);
            if (this.server && (status === 404 || status === 410))
              this.state.set(key, { missing: status });
          },
        }),
      );
    });
  }

  private request(locale: Locale, path: string, page: number): Observable<ManagedPublicPage> {
    return this.api
      .get<ManagedPublicPage | PublishedContentPage>(
        `/api/pages/${locale}/${path.split('/').map(encodeURIComponent).join('/')}`,
        { page },
      )
      .pipe(
        switchMap(page =>
          'contents' in page
            ? page.type === 'listing'
              ? this.posts.listing(page)
              : of(contentPageView(page))
            : of(page),
        ),
      );
  }
}
