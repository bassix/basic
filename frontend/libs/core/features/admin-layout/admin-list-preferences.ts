import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';

import { type AdminListProfile, adminListPageSize } from './admin-list-state';

/** Library and picker deliberately share one stable identity, independent of folders. */
export const ADMIN_LIST_IDS = Object.freeze({
  media: 'media',
  mediaFolders: 'media-folders',
  content: 'content',
  pages: 'pages',
  users: 'users',
  tags: 'tags',
  categories: 'categories',
  newsletterSubscribers: 'newsletter-subscribers',
  newsletterCampaigns: 'newsletter-campaigns',
  campaignRecipients: 'campaign-recipients',
  contactInbox: 'contact-inbox',
  mailSuppressions: 'mail-suppressions',
  mailOutbox: 'mail-outbox',
} as const);
export type AdminListId = (typeof ADMIN_LIST_IDS)[keyof typeof ADMIN_LIST_IDS];
export const MEDIA_LIST_ID = ADMIN_LIST_IDS.media;

/** Row height of a list; Comfortable is the default. */
export type AdminListDensity = 'comfortable' | 'compact';

interface AdminListView {
  readonly density: AdminListDensity;
  readonly hiddenColumns: readonly string[];
}

interface AdminListViewRecord {
  v?: unknown;
  density?: unknown;
  hiddenColumns?: unknown;
}

const DEFAULT_DENSITY: AdminListDensity = 'comfortable';
const VIEW_VERSION = 1;

@Injectable({ providedIn: 'root' })
export class AdminListPreferences {
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  public read(
    accountId: string | null | undefined,
    listId: AdminListId,
    profile: AdminListProfile,
  ): number | undefined {
    if (!this.browser || !accountId || !listId) return undefined;
    try {
      return adminListPageSize(
        this.document.defaultView?.localStorage.getItem(this.key(accountId, listId)),
        profile,
      );
    } catch {
      return undefined;
    }
  }

  public write(
    accountId: string | null | undefined,
    listId: AdminListId,
    profile: AdminListProfile,
    value: unknown,
  ): void {
    const size = adminListPageSize(value, profile);
    if (!this.browser || !accountId || !listId || size === undefined) return;
    try {
      this.document.defaultView?.localStorage.setItem(this.key(accountId, listId), String(size));
    } catch {
      /* Storage is optional. */
    }
  }

  public readDensity(accountId: string | null | undefined, listId: AdminListId): AdminListDensity {
    if (!this.browser || !accountId || !listId) return DEFAULT_DENSITY;
    try {
      return this.currentView(accountId, listId).density;
    } catch {
      return DEFAULT_DENSITY;
    }
  }

  public writeDensity(
    accountId: string | null | undefined,
    listId: AdminListId,
    density: AdminListDensity,
  ): void {
    if (!this.browser || !accountId || !listId) return;
    try {
      const view = this.currentView(accountId, listId);
      this.storeView(accountId, listId, { density, hiddenColumns: view.hiddenColumns });
    } catch {
      /* Storage is optional. */
    }
  }

  public readHiddenColumns(
    accountId: string | null | undefined,
    listId: AdminListId,
  ): readonly string[] {
    if (!this.browser || !accountId || !listId) return [];
    try {
      return this.currentView(accountId, listId).hiddenColumns;
    } catch {
      return [];
    }
  }

  public writeHiddenColumns(
    accountId: string | null | undefined,
    listId: AdminListId,
    columns: readonly string[],
  ): void {
    if (!this.browser || !accountId || !listId) return;
    try {
      const view = this.currentView(accountId, listId);
      this.storeView(accountId, listId, {
        density: view.density,
        hiddenColumns: this.normalizeColumns(columns),
      });
    } catch {
      /* Storage is optional. */
    }
  }

  public reset(accountId: string | null | undefined, listId: AdminListId): void {
    if (!this.browser || !accountId || !listId) return;
    try {
      const storage = this.document.defaultView?.localStorage;
      storage?.removeItem(this.key(accountId, listId));
      storage?.removeItem(this.viewKey(accountId, listId));
    } catch {
      /* Storage is optional. */
    }
  }

  private currentView(accountId: string, listId: AdminListId): AdminListView {
    const raw = this.document.defaultView?.localStorage.getItem(this.viewKey(accountId, listId));
    return this.parseView(raw) ?? { density: DEFAULT_DENSITY, hiddenColumns: [] };
  }

  private parseView(raw: string | null | undefined): AdminListView | null {
    if (raw === null || raw === undefined) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as AdminListViewRecord;
    if (record.v !== VIEW_VERSION) return null;
    const density = record.density;
    if (density !== 'comfortable' && density !== 'compact') return null;
    const hidden: unknown = record.hiddenColumns;
    if (!Array.isArray(hidden)) return null;
    const columns: string[] = [];
    for (const item of hidden) {
      if (typeof item !== 'string') return null;
      columns.push(item);
    }
    return { density, hiddenColumns: this.normalizeColumns(columns) };
  }

  private storeView(accountId: string, listId: AdminListId, view: AdminListView): void {
    const raw = JSON.stringify({
      v: VIEW_VERSION,
      density: view.density,
      hiddenColumns: view.hiddenColumns,
    });
    this.document.defaultView?.localStorage.setItem(this.viewKey(accountId, listId), raw);
  }

  private normalizeColumns(columns: readonly string[]): readonly string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const column of columns) {
      if (typeof column !== 'string' || seen.has(column)) continue;
      seen.add(column);
      result.push(column);
    }
    return result;
  }

  private viewKey(accountId: string, listId: AdminListId): string {
    return `bx_admin_list_page_size:${encodeURIComponent(listId)}:${encodeURIComponent(accountId)}:view`;
  }

  private key(accountId: string, listId: AdminListId): string {
    // Preserve the existing Media key bytes; no data beyond the validated size is stored.
    return listId === MEDIA_LIST_ID
      ? `bx_media_page_size:${accountId}`
      : `bx_admin_list_page_size:${encodeURIComponent(listId)}:${encodeURIComponent(accountId)}`;
  }
}
