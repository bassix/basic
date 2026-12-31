import { HttpEventType } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { filter, map, type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';

export const MEDIA_PAGE_SIZES = [20, 24, 48, 96] as const;
export const DEFAULT_MEDIA_PAGE_SIZE = 20;

export interface MediaVariant {
  readonly name: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly url: string;
}

/** Names Windows cannot store as a file. The server refuses them as a name, and its rule puts the kind behind them. */
const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(port => [`com${port}`, `lpt${port}`]),
]);

/**
 * The form of a name in a public address, as the media API checks it: lower case letters a to z, digits and single
 * hyphens, at most 80 characters, and no name Windows reserves. The form only: which name a file is proposed is the
 * server's rule and reaches the client as `publicNameSuggestion`.
 */
export function mediaPublicNameValid(name: string): boolean {
  return name.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && !RESERVED_NAMES.has(name);
}

/** What a file of the library is. */
export type MediaKind = 'image' | 'document';

/**
 * What a typed text becomes as a name when the field is left (issue 2596): "Unser Team 2026" is "unser-team-2026".
 * Lower case, a typed file ending dropped, everything but a to z and digits a hyphen, at most 80 characters cut at a
 * word. With `german`, ä, ö and ü become ae, oe and ue; otherwise an accent is dropped and the letter stays. A name
 * Windows reserves gets the kind behind it, as the server's rule does.
 *
 * Returns null for a text that cannot be converted: one with letters of a script without a to z, or with nothing
 * left. This tidies what a person typed and is not the rule that proposes a name: that one is the server's.
 */
export function mediaPublicNameFrom(text: string, german: boolean, kind: MediaKind): string | null {
  let value = text
    .trim()
    .toLowerCase()
    .replace(/\.(?:tar\.gz|tgz|pdf|zip|jpe?g|png|webp)$/, '');
  if (german) value = value.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');
  value = value
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  // A letter that is still not a to z belongs to another script: the form does not guess its spelling.
  if (/[^\P{L}a-z]/u.test(value)) return null;
  value = value.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (value.length > 80) {
    const cut = value.slice(0, 81);
    const word = cut.lastIndexOf('-');
    value = cut.slice(0, word < 40 ? 80 : word).replace(/-+$/, '');
  }
  if (value === '') return null;
  return RESERVED_NAMES.has(value) ? `${value}-${kind}` : value;
}

/** Binding contract, issue 685 comment 20809: no original files, private storage paths or server error text. */
export interface MediaAsset {
  readonly id: string;
  /** A document (PDF) has no previews: no `variants`, no size in pixels, delivered as a download only. */
  readonly kind: MediaKind;
  readonly key: string | null;
  readonly status: 'processing' | 'ready' | 'failed';
  readonly releaseState: 'protected' | 'public';
  readonly releaseRevision: number;
  readonly releaseCurrent?: boolean;
  readonly regeneration?: {
    readonly status: 'queued' | 'processing' | 'succeeded' | 'failed';
    readonly attempts: number;
    readonly retryAt?: number;
    readonly error: string | null;
  } | null;
  readonly publicUrl: string | null;
  /**
   * The name in the public address: lower case letters a to z, digits and single hyphens. `null` until an editor
   * writes one or a release carries the one that was shown; a public file without a name has the plain address. The
   * address is found by id and profile; any other name redirects to the current address.
   */
  readonly publicName?: string | null;
  /**
   * The name the rule would give now, from the server so that the rule is written once. Sent with the library's
   * reads and metadata changes and with the rows of the publish dialog.
   */
  readonly publicNameSuggestion?: string | null;
  readonly originalUrl: string | null;
  readonly trashed?: boolean;
  readonly width: number | null;
  readonly height: number | null;
  readonly variants: readonly MediaVariant[];
  readonly alt: Readonly<Partial<Record<Locale, string>>>;
  readonly title: Readonly<Partial<Record<Locale, string>>>;
  readonly filename?: string | null;
  readonly originalBytes?: number | null;
  readonly mime?: string | null;
  readonly uploadedAt?: string | null;
  readonly origin?: string | null;
  readonly formerFolderName?: string | null;
  readonly folderId?: string | null;
  readonly folderPath?: readonly { readonly id: string; readonly name: string }[];
  readonly caption?: Readonly<Partial<Record<Locale, string>>>;
  readonly version: number;
  readonly error?: { readonly code: string };
}

export interface MediaLifecycle {
  readonly id: string;
  readonly version: number;
  readonly trashed: boolean;
}

export interface MediaPage {
  readonly items: readonly MediaAsset[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

export interface MediaQuery {
  readonly q?: string;
  readonly page?: number;
  readonly limit?: number;
  readonly folder?: string;
  readonly scope?: 'folder' | 'subtree' | 'all';
  readonly sort?: 'date' | 'name' | 'size';
  readonly order?: 'asc' | 'desc';
  /** `false` lists only files that are not released, `true` only released ones; across folders with `scope: 'all'`. */
  readonly released?: boolean;
  readonly trashed?: boolean;
  /** Lists only this kind of file; without it both (issue 2743). */
  readonly kind?: MediaKind;
  /** Asks for the page where this file stands, instead of `page`. A file that the filters leave out is not on it. */
  readonly containing?: string;
}

export interface MediaChange {
  readonly version: number;
  readonly alt?: Readonly<Partial<Record<Locale, string | null>>>;
  readonly title?: Readonly<Partial<Record<Locale, string | null>>>;
  readonly key?: string | null;
  readonly folderId?: string | null;
  readonly caption?: Readonly<Partial<Record<Locale, string | null>>>;
  /** The name as the form shows it; `null` takes it away. The server derives nothing from the texts of the request. */
  readonly publicName?: string | null;
}

export interface MediaUsage {
  readonly type: string;
  readonly id: string;
  readonly label: string;
  /** N2 unused contents retain their usage without a destination until N5b. */
  readonly href?: string | null;
}
export interface MediaUsages {
  readonly items: readonly MediaUsage[];
  readonly revision: string;
}
export interface MediaFolder {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly version: number;
  readonly revision: number;
  readonly depth?: number;
  readonly sortOrder?: number;
  readonly hasChildren?: boolean;
  readonly createdAt: string;
  readonly breadcrumbs: readonly { readonly id: string; readonly name: string }[];
}
export interface MediaFolderPage {
  readonly items: readonly MediaFolder[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly revision: number;
}
export interface MediaFolderMove {
  readonly revision: number;
  readonly targetId: string | null;
  readonly position: 'before' | 'after' | 'inside';
}
export interface MediaDelete {
  readonly version: number;
  readonly confirm?: boolean;
  readonly usageRevision?: string;
}
export interface MediaFolderDeletion {
  readonly folderCount: number;
  readonly assetCount: number;
  readonly usedCount: number;
  readonly trashedCount: number;
  readonly contentRevision?: string;
  readonly assets?: readonly { readonly id: string; readonly items: readonly MediaUsage[] }[];
}
export interface MediaFolderDelete {
  readonly recursive?: boolean;
  readonly version: number;
  readonly confirm?: boolean;
  readonly contentRevision?: string;
}
export interface MediaBulk {
  readonly action: 'move' | 'delete';
  readonly ids: readonly string[];
  readonly versions: Readonly<Record<string, number>>;
  readonly folderId?: string | null;
  readonly confirm?: boolean;
  readonly usageRevision?: string;
}
export interface MediaBulkResult {
  readonly items: readonly MediaAsset[];
  readonly previousFolders: readonly { readonly id: string; readonly folderId: string | null }[];
}
/** At most this many files go into one bulk request (the server refuses more with 422). */
export const MEDIA_BULK_LIMIT = 200;
export type MediaBulkAction = 'release' | 'move' | 'trash' | 'restore' | 'delete' | 'name';
export type MediaBulkCode =
  | 'forbidden'
  | 'not_found'
  | 'folder_not_found'
  | 'not_ready'
  | 'alt_missing'
  | 'version_conflict'
  | 'state_conflict'
  | 'in_use'
  | 'invalid'
  | 'name_invalid'
  | 'name_contact_data'
  | 'store_unavailable'
  | 'gone';
/** One entry per requested file. `unchanged` means the file already was in the requested state. */
export interface MediaBulkEntry {
  readonly id: string;
  readonly status: 'ok' | 'unchanged' | 'failed';
  readonly code?: MediaBulkCode;
  readonly item?: MediaAsset | MediaLifecycle;
  readonly previousFolderId?: string | null;
}
export interface MediaBulkItemsResult {
  readonly results: readonly MediaBulkEntry[];
  readonly summary: { readonly ok: number; readonly unchanged: number; readonly failed: number };
}
export interface MediaBulkItems {
  readonly action: MediaBulkAction;
  /**
   * For the action `name` every item carries the public name its file is given: the one the editor was shown. For
   * `release` an item may carry it: a file without a name takes it, and a file released without it stays unnamed,
   * because the server derives no name.
   */
  readonly items: readonly {
    readonly id: string;
    readonly version: number;
    readonly name?: string;
  }[];
  /** Move only: a folder id, or null for the root. */
  readonly folderId?: string | null;
}

export interface MediaUploadOptions {
  readonly operationId: string;
  readonly duplicateAction?: 'detect' | 'keep_both' | 'replace';
  readonly replaceId?: string;
  readonly version?: number;
}

export interface MediaUploadProgress {
  readonly type: 'progress';
  readonly loaded: number;
  readonly total?: number;
}

export interface MediaUploadResult {
  readonly type: 'asset';
  readonly asset: MediaAsset;
}

export type MediaUploadEvent = MediaUploadProgress | MediaUploadResult;

/** Frontend library/picker port; production uses HTTP, only the fake build supplies in-memory data. */
export abstract class MediaAdminApi {
  public abstract list(query?: MediaQuery): Observable<MediaPage>;
  public abstract get(id: string): Observable<MediaAsset>;
  public abstract upload(
    file: File,
    folderId?: string | null,
    options?: MediaUploadOptions,
  ): Observable<MediaUploadEvent>;
  public abstract update(id: string, change: MediaChange): Observable<MediaAsset>;
  /**
   * `publicName` is the name the editor was shown for a release. A file without a name takes it; without it the file
   * goes public under its plain address.
   */
  public abstract release(
    id: string,
    version: number,
    released: boolean,
    publicName?: string,
  ): Observable<MediaAsset>;
  public abstract regenerate(id: string, version: number): Observable<MediaAsset>;
  public abstract trashCount(): Observable<number>;
  public abstract trash(id: string, options: MediaDelete): Observable<MediaLifecycle>;
  public abstract restore(id: string, version: number): Observable<MediaLifecycle>;
  public abstract remove(id: string, options: MediaDelete): Observable<void>;
  /** `locale`: the language of the page titles in the list; the server falls back to the default language. */
  public abstract usages(id: string, locale?: string): Observable<MediaUsages>;
  public abstract folders(query?: MediaQuery): Observable<MediaFolderPage>;
  public abstract folder(id: string): Observable<MediaFolder>;
  public abstract createFolder(name: string, parentId: string | null): Observable<MediaFolder>;
  public abstract renameFolder(id: string, version: number, name: string): Observable<MediaFolder>;
  public abstract moveFolder(id: string, change: MediaFolderMove): Observable<MediaFolder>;
  public abstract folderDeletionPreview(
    id: string,
    version: number,
  ): Observable<MediaFolderDeletion>;
  public abstract removeFolder(
    id: string,
    options: MediaFolderDelete,
  ): Observable<MediaFolderDeletion | void>;
  public abstract bulk(change: MediaBulk): Observable<MediaBulkResult>;
  public abstract bulkItems(change: MediaBulkItems): Observable<MediaBulkItemsResult>;
}

const MEDIA = '/api/admin/media';

@Injectable()
export class HttpMediaAdminApi extends MediaAdminApi {
  private readonly api = inject(ApiClient);

  public list(query: MediaQuery = {}): Observable<MediaPage> {
    return this.api.get<MediaPage>(
      MEDIA,
      {
        q: query.q ?? '',
        page: query.page ?? 1,
        limit: query.limit ?? 20,
        folder: query.folder ?? 'root',
        scope: query.scope ?? 'folder',
        sort: query.sort ?? 'date',
        order: query.order ?? 'desc',
        trashed: String(query.trashed ?? false),
        ...(query.released === undefined ? {} : { released: String(query.released) }),
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(query.containing === undefined ? {} : { containing: query.containing }),
      },
      { cache: false },
    );
  }

  public trashCount(): Observable<number> {
    return this.api
      .get<{ trashed: number }>('/api/admin/media-summary', { recent: 0 }, { cache: false })
      .pipe(map(summary => summary.trashed));
  }

  public get(id: string): Observable<MediaAsset> {
    return this.api.get<MediaAsset>(this.path(id), {}, { cache: false });
  }

  public upload(
    file: File,
    folderId?: string | null,
    options?: MediaUploadOptions,
  ): Observable<MediaUploadEvent> {
    const { version, ...fields } = options ?? {};
    return this.api
      .upload<MediaAsset>(MEDIA, file, {
        ...(folderId ? { folderId } : {}),
        ...fields,
        ...(version === undefined ? {} : { version: String(version) }),
      })
      .pipe(
        filter(
          event =>
            event.type === HttpEventType.UploadProgress || event.type === HttpEventType.Response,
        ),
        map((event): MediaUploadEvent => {
          if (event.type === HttpEventType.UploadProgress) {
            return { type: 'progress', loaded: event.loaded, total: event.total };
          }

          if (event.type === HttpEventType.Response && event.body !== null) {
            return { type: 'asset', asset: event.body };
          }

          throw new Error('Missing media upload response');
        }),
      );
  }

  public update(id: string, change: MediaChange): Observable<MediaAsset> {
    return this.api.patch<MediaAsset>(this.path(id), change);
  }

  public release(
    id: string,
    version: number,
    released: boolean,
    publicName?: string,
  ): Observable<MediaAsset> {
    return this.api.post<MediaAsset>(`${this.path(id)}/release`, {
      version,
      released,
      ...(released && publicName ? { publicName } : {}),
    });
  }

  public regenerate(id: string, version: number): Observable<MediaAsset> {
    return this.api.post<MediaAsset>(`${this.path(id)}/regenerate`, { version });
  }

  public trash(id: string, options: MediaDelete): Observable<MediaLifecycle> {
    return this.api.post(`${this.path(id)}/trash`, options);
  }

  public restore(id: string, version: number): Observable<MediaLifecycle> {
    return this.api.post(`${this.path(id)}/restore`, { version });
  }

  public remove(id: string, options: MediaDelete): Observable<void> {
    return this.api.delete(this.path(id), {
      version: options.version,
      confirm: String(options.confirm ?? false),
      ...(options.usageRevision ? { usageRevision: options.usageRevision } : {}),
    });
  }
  public usages(id: string, locale?: string): Observable<MediaUsages> {
    return this.api.get(`${this.path(id)}/usages`, locale === undefined ? {} : { locale }, {
      cache: false,
    });
  }
  public folders(query: MediaQuery = {}): Observable<MediaFolderPage> {
    return this.api.get(
      '/api/admin/media-folders',
      {
        parent: query.folder ?? 'root',
        scope: query.scope ?? 'folder',
        q: query.q ?? '',
        page: query.page ?? 1,
        limit: query.limit ?? 100,
      },
      { cache: false },
    );
  }
  public folder(id: string): Observable<MediaFolder> {
    return this.api.get(this.folderPath(id), {}, { cache: false });
  }
  public createFolder(name: string, parentId: string | null): Observable<MediaFolder> {
    return this.api.post('/api/admin/media-folders', { name, parentId });
  }
  public renameFolder(id: string, version: number, name: string): Observable<MediaFolder> {
    return this.api.patch(this.folderPath(id), { version, name });
  }
  public moveFolder(id: string, change: MediaFolderMove): Observable<MediaFolder> {
    return this.api.post(`${this.folderPath(id)}/move`, change);
  }
  public folderDeletionPreview(id: string, version: number): Observable<MediaFolderDeletion> {
    return this.api.get(`${this.folderPath(id)}/deletion-preview`, { version });
  }
  public removeFolder(
    id: string,
    options: MediaFolderDelete,
  ): Observable<MediaFolderDeletion | void> {
    return this.api.delete(this.folderPath(id), {
      version: options.version,
      confirm: String(options.confirm ?? false),
      recursive: String(options.recursive ?? false),
      ...(options.contentRevision ? { contentRevision: options.contentRevision } : {}),
    });
  }
  public bulk(change: MediaBulk): Observable<MediaBulkResult> {
    return this.api.post(`${MEDIA}/bulk`, change);
  }
  public bulkItems(change: MediaBulkItems): Observable<MediaBulkItemsResult> {
    return this.api.post(`${MEDIA}/bulk-${change.action}`, {
      items: change.items,
      ...(change.action === 'move' ? { folderId: change.folderId ?? null } : {}),
    });
  }
  private folderPath(id: string): string {
    return `/api/admin/media-folders/${encodeURIComponent(id)}`;
  }

  private path(id: string): string {
    return `${MEDIA}/${encodeURIComponent(id)}`;
  }
}
