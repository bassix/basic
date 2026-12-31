import { isPlatformServer } from '@angular/common';
import {
  Injectable,
  InjectionToken,
  inject,
  makeStateKey,
  PLATFORM_ID,
  TransferState,
} from '@angular/core';
import { type Locale } from '@basic/i18n';
import { map, type Observable, of, shareReplay, tap } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

import { type PageContentChange } from './admin/page-change';
import { type NavigationRootRemoval, type StructureRootCatalog } from './structure-roots';

export const PAGES_EDITOR = new InjectionToken<boolean>('PAGES_EDITOR');
export const CONTENT_MODEL_V4 = new InjectionToken<boolean>('CONTENT_MODEL_V4');

export interface ManagedPage {
  readonly trashed?: boolean;
  readonly type?: 'page' | 'post' | 'listing';
  readonly contentTrashed?: boolean | null;
  readonly id: string;
  readonly ownerId: string;
  readonly kind: 'page' | 'listing';
  readonly labels: PublicNavigationEntry['labels'];
  readonly slugs: Readonly<
    Partial<Record<Locale, { readonly slug: string; readonly automatic: boolean }>>
  >;
  readonly contentId: string | null;
  readonly members: readonly string[];
  readonly listing: 'blog' | 'news';
  readonly published: boolean;
  /** Listings: also show the posts of published sub-listings (default on). */
  readonly includeSubListings?: boolean;
  readonly version: number;
  readonly paths: Readonly<Partial<Record<Locale, string>>>;
}
/** "Use name in the address" of a Group (issue 844, comment 27357); null on an entry means the legacy Off behaviour. */
export interface GroupAddress {
  readonly enabled: boolean;
  readonly slugs: Readonly<
    Partial<Record<Locale, { readonly slug: string; readonly automatic: boolean }>>
  >;
  readonly mode: 'redirect_first_child' | 'overview';
  readonly depth: 'first_level' | 'all_levels';
}
export interface GroupAddressRead extends GroupAddress {
  readonly paths?: Readonly<Partial<Record<Locale, string>>>;
  /** Languages in which published subpages get no address because the Group has no name there (issue 934, F8). */
  readonly missingLocales?: readonly Locale[];
}
export interface ManagedPageChange {
  readonly id?: string;
  readonly version?: number;
  readonly slugs: ManagedPage['slugs'];
  /** Omission preserves an existing same-kind selection; an explicit array replaces it. */
  readonly members?: readonly string[];
  readonly listing: 'blog' | 'news';
  readonly published: boolean;
  readonly includeSubListings?: boolean;
  readonly contentMode: 'new' | 'existing' | 'copy' | 'shared';
  readonly sourcePageId?: string;
  readonly contentId?: string;
}
export interface PageMutationContext {
  readonly routesRevision: string;
  readonly confirmPaths?: boolean;
}

export interface PublicNavigationEntry {
  readonly labels: Readonly<Partial<Record<Locale, string>>>;
  readonly path: string;
  readonly paths: Readonly<Partial<Record<Locale, string>>> | null;
  readonly group?: boolean;
  readonly external: boolean;
  readonly newTab: boolean;
  readonly children: readonly PublicNavigationEntry[];
}
export interface PublicNavigation {
  readonly footer?: readonly PublicNavigationEntry[];
  readonly initialized: boolean;
  readonly items: readonly PublicNavigationEntry[];
}
export interface NavigationTarget {
  readonly type: 'page' | 'category' | 'link' | 'managed' | 'group';
  readonly value: string;
}
export interface AdminNavigationEntry {
  readonly listingOwner?: boolean;
  readonly listingTrashed?: boolean;
  readonly contentTrashed?: boolean | null;
  readonly id: string;
  readonly parentId: string | null;
  readonly sortOrder: number;
  readonly depth: number;
  readonly labels: PublicNavigationEntry['labels'];
  readonly target: NavigationTarget;
  readonly visible: boolean;
  readonly newTab: boolean;
  readonly address?: GroupAddressRead | null;
}
export interface AdminNavigation {
  readonly pages?: readonly ManagedPage[];
  readonly routesRevision?: string;
  readonly selectedId?: string | null;
  readonly revision: number;
  readonly items: readonly AdminNavigationEntry[];
  readonly categories: readonly {
    readonly id: string;
    readonly labels: PublicNavigationEntry['labels'];
    readonly paths: Readonly<Partial<Record<Locale, string>>>;
  }[];
  readonly preview: readonly PublicNavigationEntry[];
}
export interface NavigationChange {
  readonly confirmMembershipRemoval?: boolean;
  readonly kind?: 'page' | 'listing' | 'link' | 'group';
  readonly page?: ManagedPageChange;
  readonly content?: PageContentChange;
  readonly routesRevision?: string;
  readonly confirmPaths?: boolean;
  readonly address?: Partial<GroupAddress>;
  readonly revision: number;
  readonly labels: PublicNavigationEntry['labels'];
  readonly target: NavigationTarget;
  readonly visible: boolean;
  readonly newTab: boolean;
  readonly parentId: string | null;
}

const NAVIGATION_STATE = makeStateKey<PublicNavigation>('bx-navigation');

/**
 * The public navigation. The server hands the answer it rendered with to the browser through TransferState, so the
 * first browser render has the same header and footer links as the server markup (quick links to managed pages
 * included) and the browser asks only when nothing was handed over.
 */
@Injectable({ providedIn: 'root' })
export class NavigationApi {
  private readonly state = inject(TransferState);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly handed = this.state.get(NAVIGATION_STATE, null);
  private readonly request: Observable<PublicNavigation> =
    this.handed !== null
      ? of(this.handed)
      : inject(ApiClient)
          .get<PublicNavigation>('/api/navigation')
          .pipe(
            tap(navigation => {
              if (this.server) {
                this.state.set(NAVIGATION_STATE, navigation);
              }
            }),
            shareReplay({ bufferSize: 1, refCount: true }),
          );

  public get(): Observable<PublicNavigation> {
    return this.request;
  }
}

@Injectable({ providedIn: 'root' })
export class AdminNavigationApi {
  private readonly contentV4 = inject(CONTENT_MODEL_V4, { optional: true }) ?? false;
  private readonly pages = inject(PAGES_EDITOR, { optional: true }) ?? false;
  private get endpoint(): string {
    return this.contentV4
      ? '/api/admin/structure'
      : this.pages
        ? '/api/admin/pages'
        : '/api/admin/navigation';
  }
  private readonly api = inject(ApiClient);

  public get(root?: string): Observable<AdminNavigation> {
    return this.api.get(this.endpoint, root === undefined ? {} : { root }, {
      cache: false,
    });
  }
  public save(
    id: string | null,
    change: NavigationChange,
    root?: string,
  ): Observable<AdminNavigation> {
    return id === null
      ? this.api.post(this.endpoint + this.rootQuery(root), change)
      : this.api.put(`${this.endpoint}/${encodeURIComponent(id)}` + this.rootQuery(root), change);
  }
  public move(
    id: string,
    revision: number,
    parentId: string | null,
    beforeId: string | null,
    root?: string,
    context?: PageMutationContext,
  ): Observable<AdminNavigation> {
    return this.api.post(`${this.endpoint}/${encodeURIComponent(id)}/move` + this.rootQuery(root), {
      revision,
      ...context,
      parentId,
      beforeId,
    });
  }
  public remove(
    id: string,
    revision: number,
    root?: string,
    context?: PageMutationContext,
  ): Observable<void> {
    return this.api.delete(
      `${this.endpoint}/${encodeURIComponent(id)}?revision=${revision}&confirm=true&confirmMembershipRemoval=true${root === undefined ? '' : '&root=' + encodeURIComponent(root)}${context ? '&routesRevision=' + encodeURIComponent(context.routesRevision) + '&confirmPaths=' + String(context.confirmPaths ?? false) : ''}`,
    );
  }
  public previewPage(
    labels: PublicNavigationEntry['labels'],
    slugs: ManagedPage['slugs'],
    parentId: string | null,
    root?: string,
  ): Observable<{ readonly slugs: ManagedPage['slugs']; readonly paths: ManagedPage['paths'] }> {
    return this.api.post(
      (this.contentV4 ? '/api/admin/structure/preview' : '/api/admin/pages/preview') +
        this.rootQuery(root),
      {
        labels,
        slugs,
        parentId,
      },
    );
  }
  public roots(): Observable<StructureRootCatalog> {
    return this.api.get(this.rootsPath, {}, { cache: false });
  }
  public saveRoot(
    key: string | null,
    revision: number,
    labels: StructureRootCatalog['items'][number]['labels'],
  ): Observable<StructureRootCatalog> {
    return key === null
      ? this.api.post(this.rootsPath, { revision, labels })
      : this.api.put(this.rootPath(key), { revision, labels });
  }
  public reorderRoots(revision: number, keys: readonly string[]): Observable<StructureRootCatalog> {
    return this.api.post(this.rootsPath + '/reorder', { revision, keys });
  }
  public rootRemoval(key: string): Observable<NavigationRootRemoval> {
    return this.api
      .get<{ removal: NavigationRootRemoval }>(
        this.rootPath(key) + '/removal',
        {},
        { cache: false },
      )
      .pipe(map(value => value.removal));
  }
  public removeRoot(preview: NavigationRootRemoval): Observable<StructureRootCatalog> {
    return this.api.post(this.rootPath(preview.key) + '/remove', {
      revision: preview.revision,
      treeRevision: preview.treeRevision,
      usageRevision: preview.usageRevision,
      confirmMembershipRemoval: true,
      confirm: true,
    });
  }
  private rootPath(key: string): string {
    return this.rootsPath + '/' + encodeURIComponent(key);
  }
  private get rootsPath(): string {
    return this.contentV4 ? '/api/admin/structure/roots' : '/api/admin/navigation/roots';
  }
  private rootQuery(root?: string): string {
    return root === undefined ? '' : '?root=' + encodeURIComponent(root);
  }
}
