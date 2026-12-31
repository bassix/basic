import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { concat, map, type Observable } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import { fakeSignedIn } from '../../../accounts/api/fake/fake-auth';
import {
  DEFAULT_MEDIA_PAGE_SIZE,
  MEDIA_PAGE_SIZES,
  MediaAdminApi,
  type MediaAsset,
  type MediaBulk,
  type MediaBulkEntry,
  type MediaBulkItems,
  type MediaBulkItemsResult,
  type MediaBulkResult,
  type MediaChange,
  type MediaDelete,
  type MediaFolder,
  type MediaFolderDelete,
  type MediaFolderDeletion,
  type MediaFolderMove,
  type MediaFolderPage,
  type MediaLifecycle,
  type MediaPage,
  type MediaQuery,
  type MediaUploadEvent,
  type MediaUploadOptions,
  type MediaUsages,
  mediaPublicNameValid,
} from '../admin/media';

// Decorative bytes only: private delivery is exercised against the real API, never these UI fixtures.
const VARIANTS = [
  {
    name: 'preview',
    mime: 'image/webp',
    width: 2400,
    height: 800,
    bytes: 32000,
    url: '/assets/brand/banner/basic-banner-light-mode.webp',
  },
];

/** Deterministic UI fixtures, not a substitute for the backend's decoder or upload security checks. */
export const FAKE_MEDIA: readonly MediaAsset[] = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    kind: 'image',
    key: 'demo.hero',
    status: 'ready',
    releaseState: 'protected',
    releaseRevision: 0,
    trashed: false,
    publicUrl: null,
    originalUrl: '/api/admin/media/00000000-0000-4000-8000-000000000101/original',
    width: 2400,
    height: 800,
    variants: VARIANTS,
    alt: { en: 'Abstract brand banner', de: 'Abstraktes Markenbanner' },
    title: { en: 'Brand banner' },
    filename: 'brand-banner.webp',
    originalBytes: 32000,
    mime: 'image/webp',
    uploadedAt: '2026-11-07T10:00:00Z',
    caption: {},
    folderId: null,
    version: 1,
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    kind: 'image',
    key: null,
    status: 'ready',
    releaseState: 'protected',
    releaseRevision: 0,
    trashed: false,
    publicUrl: null,
    originalUrl: '/api/admin/media/00000000-0000-4000-8000-000000000102/original',
    width: 2400,
    height: 800,
    variants: VARIANTS,
    alt: { en: 'Colour study' },
    title: { en: 'Colour study' },
    filename: 'colour-study.webp',
    originalBytes: 16000,
    mime: 'image/webp',
    uploadedAt: '2026-11-07T11:00:00Z',
    caption: {},
    folderId: null,
    version: 1,
  },
];

@Injectable()
export class FakeMediaAdminApi extends MediaAdminApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage;
  private items = [...FAKE_MEDIA];
  private sequence = 103;
  private directories: MediaFolder[] = [];
  private folderRevision = 0;

  public trashCount(): Observable<number> {
    const refusal = this.refusal('media.read');
    return refusal !== null
      ? fakeFailure(refusal, this.options)
      : fakeResponse(this.items.filter(item => item.trashed === true).length, this.options);
  }

  public list(query: MediaQuery = {}): Observable<MediaPage> {
    const refusal = this.refusal('media.read');
    if (refusal !== null) return fakeFailure(refusal, this.options);
    const limit = query.limit ?? DEFAULT_MEDIA_PAGE_SIZE;
    if (!MEDIA_PAGE_SIZES.some(size => size === limit))
      return fakeFailure(new ApiError(422), this.options);
    const q = (query.q ?? '').trim().toLocaleLowerCase();
    const filtered = this.items.filter(
      item =>
        (item.trashed === true) === (query.trashed === true) &&
        (query.trashed === true ||
          query.scope === 'all' ||
          (query.scope === 'subtree' &&
            (!query.folder ||
              query.folder === 'root' ||
              (this.directories
                .find(row => row.id === item.folderId)
                ?.breadcrumbs.some(crumb => crumb.id === query.folder) ??
                false))) ||
          (item.folderId ?? null) ===
            (query.folder && query.folder !== 'root' ? query.folder : null)) &&
        (query.released === undefined || (item.releaseState === 'public') === query.released) &&
        (query.kind === undefined || item.kind === query.kind) &&
        [item.filename ?? '', item.publicName ?? '', ...Object.values(item.title)]
          .join(' ')
          .toLocaleLowerCase()
          .includes(q),
    );
    filtered.sort((a, b) => {
      const comparison =
        query.sort === 'size'
          ? (a.originalBytes ?? 0) - (b.originalBytes ?? 0)
          : query.sort === 'name'
            ? (a.title.en ?? a.filename ?? '').localeCompare(b.title.en ?? b.filename ?? '')
            : (a.uploadedAt ?? '').localeCompare(b.uploadedAt ?? '');
      return query.order === 'asc' ? comparison : -comparison;
    });
    const pages = Math.ceil(filtered.length / limit);
    const place = filtered.findIndex(item => item.id === query.containing);
    const page = place < 0 ? Math.max(1, query.page ?? 1) : Math.floor(place / limit) + 1;
    return fakeResponse(
      {
        items: filtered.slice((page - 1) * limit, page * limit).map(item => ({
          ...this.present(item),
          folderPath: this.directories.find(row => row.id === item.folderId)?.breadcrumbs ?? [],
        })),
        total: filtered.length,
        page,
        pages,
      },
      this.options,
    );
  }

  public get(id: string): Observable<MediaAsset> {
    const refusal = this.refusal('media.read');
    if (refusal !== null) return fakeFailure(refusal, this.options);
    const item = this.items.find(candidate => candidate.id === id);
    if (item === undefined) return fakeFailure(new ApiError(404), this.options);
    const ready: MediaAsset =
      item.status === 'processing'
        ? { ...item, status: 'ready', variants: VARIANTS, width: 2400, height: 800 }
        : item;
    this.items = this.items.map(candidate => (candidate.id === id ? ready : candidate));
    return fakeResponse(this.present(ready), this.options);
  }

  public upload(
    file: File,
    folderId: string | null = null,
    options?: MediaUploadOptions,
  ): Observable<MediaUploadEvent> {
    const refusal = this.refusal('media.upload');
    if (refusal !== null) return fakeFailure(refusal, this.options);
    if (folderId && !this.directories.some(row => row.id === folderId))
      return fakeFailure(new ApiError(404), this.options);
    const document = ['application/pdf', 'application/gzip', 'application/zip'].includes(file.type);
    if (options?.duplicateAction === 'replace') {
      const denied = this.refusal('media.update');
      if (denied) return fakeFailure(denied, this.options);
      const item = this.items.find(row => row.id === options.replaceId);
      if (!item) return fakeFailure(new ApiError(404), this.options);
      if (item.trashed || item.version !== options.version)
        return fakeFailure(new ApiError(409), this.options);
      if (item.kind === 'document' || document) {
        if (item.kind !== 'document' || item.mime !== file.type || !file.size)
          return fakeFailure(new ApiError(422), this.options);
        const asset = {
          ...item,
          originalBytes: file.size,
          releaseCurrent: false,
          version: item.version + 1,
        };
        this.items = this.items.map(row => (row.id === item.id ? asset : row));
        return fakeResponse<MediaUploadEvent>({ type: 'asset', asset }, this.options);
      }
    }
    if (
      !(document || ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) ||
      file.size === 0
    )
      return fakeFailure(new ApiError(422), this.options);
    const filename = (
      file.name
        .replace(/<[^>]*>/g, '')
        .split(/[\\/]/)
        .at(-1) ?? ''
    )
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .normalize('NFC')
      .trim()
      .slice(0, 255);
    const id = `00000000-0000-4000-8000-${String(this.sequence++).padStart(12, '0')}`;
    const asset: MediaAsset = {
      id,
      kind: document ? 'document' : 'image',
      key: null,
      status: document ? 'ready' : 'processing',
      releaseState: 'protected',
      releaseRevision: 0,
      trashed: false,
      publicUrl: null,
      originalUrl: `/api/admin/media/${id}/original`,
      width: null,
      height: null,
      variants: [],
      alt: {},
      title: { en: filename.replace(/\.[^.]*$/, '') },
      filename,
      originalBytes: file.size,
      mime: file.type,
      uploadedAt: new Date().toISOString(),
      folderId,
      caption: {},
      version: 1,
    };
    this.items = [asset, ...this.items];
    return concat(
      fakeResponse<MediaUploadEvent>(
        { type: 'progress', loaded: Math.floor(file.size / 2), total: file.size },
        this.options,
      ),
      fakeResponse<MediaUploadEvent>({ type: 'asset', asset }, this.options),
    );
  }

  public update(id: string, change: MediaChange): Observable<MediaAsset> {
    const refusal = this.refusal('media.update');
    if (refusal !== null) return fakeFailure(refusal, this.options);
    const item = this.items.find(candidate => candidate.id === id);
    if (item === undefined) return fakeFailure(new ApiError(404), this.options);
    if (item.trashed)
      return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
    if (change.folderId && !this.directories.some(row => row.id === change.folderId))
      return fakeFailure(new ApiError(404), this.options);
    if (item.version !== change.version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (change.key !== undefined && change.key !== item.key && this.used(id))
      return fakeFailure(new ApiError(409, { code: 'in_use' }), this.options);
    const refused = typeof change.publicName === 'string' ? nameRefusal(change.publicName) : null;
    if (refused)
      return fakeFailure(
        new ApiError(422, { violations: [{ field: 'publicName', code: refused }] }),
        this.options,
      );
    const texts = {
      ...item,
      ...('key' in change ? { key: change.key ?? null } : {}),
      alt: mergeLanguages(item.alt, change.alt),
      title: mergeLanguages(item.title, change.title),
      caption: mergeLanguages(item.caption ?? {}, change.caption),
      ...('folderId' in change ? { folderId: change.folderId ?? null } : {}),
      version: item.version + 1,
    };
    // The stored name is the one the request holds; `null` takes it away, also from a public file.
    const publicName = change.publicName === undefined ? item.publicName : change.publicName;
    const changed: MediaAsset = {
      ...texts,
      publicName,
      publicUrl: item.publicUrl === null ? null : releasedAddress({ ...texts, publicName }),
    };
    this.items = this.items.map(candidate => (candidate.id === id ? changed : candidate));
    return fakeResponse(this.present(changed), this.options);
  }

  public release(
    id: string,
    version: number,
    released: boolean,
    name?: string,
  ): Observable<MediaAsset> {
    const refusal = this.refusal('media.publish');
    if (refusal !== null) return fakeFailure(refusal, this.options);
    const item = this.items.find(candidate => candidate.id === id);
    if (!item) return fakeFailure(new ApiError(404), this.options);
    if (item.trashed)
      return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
    if (item.version !== version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (
      released &&
      (item.status !== 'ready' ||
        (item.kind === 'image'
          ? !item.variants.length
          : !Object.values(item.title).some(value => value?.trim())))
    )
      return fakeFailure(new ApiError(422), this.options);
    // No release writes an alt text (issue 2598): an image without one is refused, as by the server.
    if (
      released &&
      item.kind === 'image' &&
      !Object.values(item.alt).some(text => (text ?? '').trim() !== '')
    )
      return fakeFailure(
        new ApiError(422, { violations: [{ field: 'alt', code: 'alt_missing' }] }),
        this.options,
      );
    const refused = released && name !== undefined ? nameRefusal(name) : null;
    if (refused)
      return fakeFailure(
        new ApiError(422, { violations: [{ field: 'publicName', code: refused }] }),
        this.options,
      );
    // Like the server: no name is made up. A file without one takes the name the request carries, else none.
    const publicName = item.publicName ?? (released ? (name ?? null) : null);
    const changed: MediaAsset = {
      ...item,
      releaseState: released ? 'public' : 'protected',
      releaseCurrent: released,
      releaseRevision: item.releaseRevision + 1,
      publicName,
      publicUrl: released
        ? releasedAddress({ ...item, publicName, releaseRevision: item.releaseRevision + 1 })
        : null,
      version: item.version + 1,
    };
    this.items = this.items.map(candidate => (candidate.id === id ? changed : candidate));
    return fakeResponse(changed, this.options);
  }

  public regenerate(id: string, version: number): Observable<MediaAsset> {
    const refusal = this.refusal('media.update');
    if (refusal !== null) return fakeFailure(refusal, this.options);
    const item = this.items.find(candidate => candidate.id === id);
    if (!item) return fakeFailure(new ApiError(404), this.options);
    if (item.trashed)
      return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
    if (item.version !== version || item.status === 'processing')
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    // The fake build has no retained original or converter and must not claim a completed conversion.
    const changed: MediaAsset = {
      ...item,
      version: version + 1,
      regeneration: { status: 'failed', attempts: 1, error: 'original_missing' },
    };
    this.items = this.items.map(candidate => (candidate.id === id ? changed : candidate));
    return fakeResponse(changed, this.options);
  }

  public trash(id: string, options: MediaDelete): Observable<MediaLifecycle> {
    return this.lifecycle(id, options, true);
  }

  public restore(id: string, version: number): Observable<MediaLifecycle> {
    return this.lifecycle(id, { version }, false);
  }

  private lifecycle(
    id: string,
    options: MediaDelete,
    trashed: boolean,
  ): Observable<MediaLifecycle> {
    const refusal = this.refusal('media.delete');
    if (refusal) return fakeFailure(refusal, this.options);
    const item = this.items.find(row => row.id === id);
    if (!item) return fakeFailure(new ApiError(404), this.options);
    if ((item.trashed === true) === trashed)
      return fakeResponse(this.lifecycleReply(item), this.options);
    if (item.version !== options.version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (trashed && this.used(id) && !(options.confirm && options.usageRevision === this.revision()))
      return fakeFailure(
        new ApiError(409, {
          code: 'in_use',
          media: { items: this.usageItems(id), revision: this.revision() },
        }),
        this.options,
      );
    const changed = this.lifecycleItem(item, trashed);
    this.items = this.items.map(row => (row.id === id ? changed : row));
    return fakeResponse(this.lifecycleReply(changed), this.options);
  }

  private lifecycleReply(item: MediaAsset): MediaLifecycle {
    const state = { id: item.id, version: item.version, trashed: item.trashed === true };
    return this.refusal('media.read') === null ? { ...this.present(item), ...state } : state;
  }

  private lifecycleItem(item: MediaAsset, trashed: boolean): MediaAsset {
    return {
      ...item,
      trashed,
      version: item.version + 1,
      releaseState: 'protected',
      releaseCurrent: false,
      publicUrl: null,
      releaseRevision: item.releaseRevision + 1,
      folderId:
        item.folderId && this.directories.some(row => row.id === item.folderId)
          ? item.folderId
          : null,
    };
  }

  private present(item: MediaAsset): MediaAsset {
    const shown = { ...item, publicNameSuggestion: suggestedName(item) };
    return item.trashed ? { ...shown, originalUrl: null, publicUrl: null } : shown;
  }

  public remove(id: string, options: MediaDelete): Observable<void> {
    const refusal = this.refusal('media.delete');
    if (refusal !== null) return fakeFailure(refusal, this.options);
    if (!this.items.some(item => item.id === id))
      return fakeFailure(new ApiError(404), this.options);
    if (this.items.find(item => item.id === id)?.version !== options.version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (!this.items.find(item => item.id === id)?.trashed)
      return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
    if (this.used(id) && !(options.confirm && options.usageRevision === this.revision()))
      return fakeFailure(
        new ApiError(409, {
          code: 'in_use',
          media: { items: this.usageItems(id), revision: this.revision() },
        }),
        this.options,
      );
    this.items = this.items.filter(item => item.id !== id);
    return fakeResponse(undefined, this.options);
  }

  public usages(id: string): Observable<MediaUsages> {
    const refusal = this.refusal('media.read');
    if (refusal) return fakeFailure(refusal, this.options);
    if (!this.items.some(item => item.id === id))
      return fakeFailure(new ApiError(404), this.options);
    return fakeResponse(
      {
        items: this.usageItems(id),
        revision: this.revision(),
      },
      this.options,
    );
  }
  public folders(query: MediaQuery = {}): Observable<MediaFolderPage> {
    const refusal = this.refusal('media.read');
    if (refusal) return fakeFailure(refusal, this.options);
    const matches = this.directories.filter(
      row =>
        (query.scope === 'all' ||
          row.parentId === (query.folder && query.folder !== 'root' ? query.folder : null)) &&
        row.name.toLowerCase().includes((query.q ?? '').toLowerCase()),
    );
    const limit = query.limit ?? 100;
    const page = query.page ?? 1;
    return fakeResponse(
      {
        items: matches
          .slice((page - 1) * limit, page * limit)
          .map(row => ({ ...row, revision: this.folderRevision })),
        total: matches.length,
        page,
        pages: Math.ceil(matches.length / limit),
        revision: this.folderRevision,
      },
      this.options,
    );
  }
  public folder(id: string): Observable<MediaFolder> {
    const refusal = this.refusal('media.read');
    if (refusal) return fakeFailure(refusal, this.options);
    const folder = this.directories.find(row => row.id === id);
    return folder
      ? fakeResponse({ ...folder, revision: this.folderRevision }, this.options)
      : fakeFailure(new ApiError(404), this.options);
  }
  public createFolder(name: string, parentId: string | null): Observable<MediaFolder> {
    const refusal = this.refusal('media.update');
    if (refusal) return fakeFailure(refusal, this.options);
    if (parentId && !this.directories.some(row => row.id === parentId))
      return fakeFailure(new ApiError(404), this.options);
    if (
      this.directories.some(
        row => row.parentId === parentId && row.name.toLowerCase() === name.trim().toLowerCase(),
      )
    )
      return fakeFailure(new ApiError(409, { code: 'name_conflict' }), this.options);
    const parent = this.directories.find(row => row.id === parentId);
    const id = `00000000-0000-4000-8000-${String(this.sequence++).padStart(12, '0')}`;
    const folder: MediaFolder = {
      id,
      parentId,
      name: name.trim(),
      version: 1,
      revision: ++this.folderRevision,
      createdAt: new Date().toISOString(),
      breadcrumbs: [...(parent?.breadcrumbs ?? []), { id, name: name.trim() }],
    };
    this.directories.push(folder);
    return fakeResponse(folder, this.options);
  }
  public renameFolder(id: string, version: number, name: string): Observable<MediaFolder> {
    const refusal = this.refusal('media.update');
    if (refusal) return fakeFailure(refusal, this.options);
    const folder = this.directories.find(row => row.id === id);
    if (!folder) return fakeFailure(new ApiError(404), this.options);
    if (folder.version !== version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (
      this.directories.some(
        row =>
          row.id !== id &&
          row.parentId === folder.parentId &&
          row.name.toLowerCase() === name.trim().toLowerCase(),
      )
    )
      return fakeFailure(new ApiError(409, { code: 'name_conflict' }), this.options);
    const changed = { ...folder, name: name.trim(), version: version + 1 };
    ++this.folderRevision;
    this.directories = this.directories.map(row => ({
      ...(row.id === id ? changed : row),
      breadcrumbs: row.breadcrumbs.map(crumb =>
        crumb.id === id ? { id, name: changed.name } : crumb,
      ),
    }));
    return this.folder(id);
  }
  public moveFolder(id: string, change: MediaFolderMove): Observable<MediaFolder> {
    const refusal = this.refusal('media.update');
    if (refusal) return fakeFailure(refusal, this.options);
    const folder = this.directories.find(row => row.id === id);
    const target = this.directories.find(row => row.id === change.targetId);
    if (!folder || (change.targetId !== null && !target))
      return fakeFailure(new ApiError(404), this.options);
    if (change.revision !== this.folderRevision)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (
      target?.breadcrumbs.some(crumb => crumb.id === id) ||
      (!target && change.position !== 'inside')
    )
      return fakeFailure(new ApiError(422), this.options);
    const parentId =
      change.position === 'inside' ? (target?.id ?? null) : (target?.parentId ?? null);
    if (
      this.directories.some(
        row =>
          row.id !== id &&
          row.parentId === parentId &&
          row.name.toLowerCase() === folder.name.toLowerCase(),
      )
    )
      return fakeFailure(new ApiError(409, { code: 'name_conflict' }), this.options);
    const parent = this.directories.find(row => row.id === parentId);
    const prefix = [...(parent?.breadcrumbs ?? []), { id, name: folder.name }];
    const changed = { ...folder, parentId, version: folder.version + 1, breadcrumbs: prefix };
    this.directories = this.directories
      .filter(row => row.id !== id)
      .map(row => {
        const at = row.breadcrumbs.findIndex(crumb => crumb.id === id);
        return at < 0
          ? row
          : { ...row, breadcrumbs: [...prefix, ...row.breadcrumbs.slice(at + 1)] };
      });
    const at = target ? this.directories.findIndex(row => row.id === target.id) : -1;
    this.directories.splice(
      change.position === 'inside' || at < 0
        ? this.directories.length
        : at + (change.position === 'after' ? 1 : 0),
      0,
      changed,
    );
    ++this.folderRevision;
    return this.folder(id);
  }
  public folderDeletionPreview(id: string, version: number): Observable<MediaFolderDeletion> {
    const refusal = this.refusal('media.read');
    if (refusal) return fakeFailure(refusal, this.options);
    return this.folderDeletion(id, { version }, true).pipe(
      map(preview => {
        if (!preview) throw new Error('Missing folder deletion preview');
        return preview;
      }),
    );
  }
  public removeFolder(
    id: string,
    options: MediaFolderDelete,
  ): Observable<MediaFolderDeletion | void> {
    const refusal = this.refusal('media.delete');
    return refusal ? fakeFailure(refusal, this.options) : this.folderDeletion(id, options);
  }
  private folderDeletion(
    id: string,
    options: MediaFolderDelete,
    previewOnly = false,
  ): Observable<MediaFolderDeletion | void> {
    const folder = this.directories.find(row => row.id === id);
    if (!folder) return fakeFailure(new ApiError(404), this.options);
    if (folder.version !== options.version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    const subtree = this.directories.filter(row => row.breadcrumbs.some(crumb => crumb.id === id));
    const ids = new Set(subtree.map(row => row.id));
    const assets = this.items.filter(row => row.folderId && ids.has(row.folderId));
    const preview: MediaFolderDeletion = {
      folderCount: ids.size,
      assetCount: assets.filter(row => !row.trashed).length,
      trashedCount: assets.filter(row => row.trashed).length,
      usedCount: assets.filter(row => !row.trashed && this.used(row.id)).length,
      contentRevision: this.revision(),
      assets: assets
        .filter(row => !row.trashed && this.used(row.id))
        .map(row => ({
          id: row.id,
          items: this.usageItems(row.id),
        })),
    };
    if (previewOnly) return fakeResponse(preview, this.options);
    if (options.recursive && options.confirm && options.contentRevision !== this.revision())
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if ((ids.size > 1 || assets.length) && !(options.recursive && options.confirm))
      return fakeFailure(
        new ApiError(409, {
          code: 'folder_not_empty',
          media: { contentRevision: this.revision(), assetCount: preview.assetCount },
        }),
        this.options,
      );
    this.items = this.items.map(row =>
      row.folderId && ids.has(row.folderId)
        ? {
            ...row,
            folderId: null,
            formerFolderName: this.directories.find(folder => folder.id === row.folderId)?.name,
            trashed: true,
            releaseState: 'protected',
            publicUrl: null,
            originalUrl: null,
            version: row.version + 1,
          }
        : row,
    );
    ++this.folderRevision;
    this.directories = this.directories.filter(row => !ids.has(row.id));
    return fakeResponse(options.recursive ? preview : undefined, this.options);
  }
  public bulkItems(change: MediaBulkItems): Observable<MediaBulkItemsResult> {
    const permission = {
      release: 'media.publish',
      move: 'media.update',
      delete: 'media.delete',
      trash: 'media.delete',
      restore: 'media.delete',
      name: 'media.update',
    }[change.action];
    const refusal = this.refusal(permission);
    if (refusal) return fakeFailure(refusal, this.options);
    if (change.items.length < 1 || change.items.length > 200)
      return fakeFailure(new ApiError(422), this.options);
    const results = change.items.map((requested): MediaBulkEntry => {
      const item = this.items.find(row => row.id === requested.id);
      if (!item)
        return change.action === 'delete'
          ? { id: requested.id, status: 'unchanged', code: 'gone' }
          : { id: requested.id, status: 'failed', code: 'not_found' };
      if (change.action === 'trash' || change.action === 'restore') {
        const trashed = change.action === 'trash';
        if ((item.trashed === true) === trashed)
          return { id: item.id, status: 'unchanged', item: this.present(item) };
        if (item.version !== requested.version)
          return { id: item.id, status: 'failed', code: 'version_conflict' };
        if (trashed && this.used(item.id)) return { id: item.id, status: 'failed', code: 'in_use' };
        const changed = this.lifecycleItem(item, trashed);
        this.items = this.items.map(row => (row.id === item.id ? changed : row));
        return { id: item.id, status: 'ok', item: this.present(changed) };
      }
      if ((change.action === 'delete') !== (item.trashed === true))
        return { id: item.id, status: 'failed', code: 'state_conflict' };
      if (change.action === 'release') {
        if (item.releaseState === 'public') return { id: item.id, status: 'unchanged', item };
        const refused = requested.name === undefined ? null : nameRefusal(requested.name);
        if (refused) return { id: item.id, status: 'failed', code: `name_${refused}` };
        if (item.status !== 'ready') return { id: item.id, status: 'failed', code: 'not_ready' };
        if (!Object.values(item.alt).some(text => (text ?? '').trim() !== ''))
          return { id: item.id, status: 'failed', code: 'alt_missing' };
      }
      if (change.action === 'move') {
        if (change.folderId && !this.directories.some(row => row.id === change.folderId))
          return { id: item.id, status: 'failed', code: 'folder_not_found' };
        if ((item.folderId ?? null) === (change.folderId ?? null))
          return {
            id: item.id,
            status: 'unchanged',
            item,
            previousFolderId: item.folderId ?? null,
          };
      }
      // A file that has a name keeps it; a file without one gets the name the editor was shown, also a public file.
      if (change.action === 'name' && item.publicName)
        return { id: item.id, status: 'unchanged', item };
      if (item.version !== requested.version)
        return { id: item.id, status: 'failed', code: 'version_conflict' };
      if (change.action === 'name') {
        const refused = nameRefusal(requested.name ?? '');
        if (refused) return { id: item.id, status: 'failed', code: `name_${refused}` };
        const named: MediaAsset = {
          ...item,
          publicName: requested.name ?? null,
          version: item.version + 1,
        };
        const changed = {
          ...named,
          publicUrl: item.publicUrl === null ? null : releasedAddress(named),
        };
        this.items = this.items.map(row => (row.id === item.id ? changed : row));
        return { id: item.id, status: 'ok', item: this.present(changed) };
      }
      if (change.action === 'delete') {
        if (this.used(item.id)) return { id: item.id, status: 'failed', code: 'in_use' };
        this.items = this.items.filter(row => row.id !== item.id);
        return { id: item.id, status: 'ok' };
      }
      const changed: MediaAsset =
        change.action === 'release'
          ? {
              ...item,
              releaseState: 'public',
              releaseCurrent: true,
              releaseRevision: item.releaseRevision + 1,
              publicName: item.publicName ?? requested.name ?? null,
              publicUrl: releasedAddress({
                ...item,
                publicName: item.publicName ?? requested.name ?? null,
              }),
              version: item.version + 1,
            }
          : { ...item, folderId: change.folderId ?? null, version: item.version + 1 };
      this.items = this.items.map(row => (row.id === item.id ? changed : row));
      return {
        id: item.id,
        status: 'ok',
        item: changed,
        ...(change.action === 'move' ? { previousFolderId: item.folderId ?? null } : {}),
      };
    });
    const count = (status: MediaBulkEntry['status']): number =>
      results.filter(row => row.status === status).length;
    return fakeResponse(
      {
        results:
          this.refusal('media.read') === null
            ? results
            : results.map(row => {
                return {
                  id: row.id,
                  status: row.status,
                  ...(row.code ? { code: row.code } : {}),
                  ...(row.item
                    ? {
                        item: {
                          id: row.item.id,
                          version: row.item.version,
                          trashed: row.item.trashed === true,
                        },
                      }
                    : {}),
                };
              }),
        summary: { ok: count('ok'), unchanged: count('unchanged'), failed: count('failed') },
      },
      this.options,
    );
  }
  public bulk(change: MediaBulk): Observable<MediaBulkResult> {
    const refusal = this.refusal(change.action === 'move' ? 'media.update' : 'media.delete');
    if (refusal) return fakeFailure(refusal, this.options);
    if (
      change.action === 'move' &&
      change.folderId &&
      !this.directories.some(row => row.id === change.folderId)
    )
      return fakeFailure(new ApiError(404), this.options);
    const rows = change.ids.map(id => this.items.find(row => row.id === id));
    if (rows.some(row => !row || row.version !== change.versions[row.id]))
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    const assets = this.items.filter(row => change.ids.includes(row.id));
    if (change.action === 'delete') {
      if (assets.some(item => !item.trashed))
        return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
      if (!(change.confirm && change.usageRevision === this.revision()))
        return fakeFailure(
          new ApiError(409, {
            code: 'in_use',
            media: {
              usageRevision: this.revision(),
              assets: assets.map(row => ({
                id: row.id,
                items: this.usageItems(row.id),
                revision: this.revision(),
              })),
            },
          }),
          this.options,
        );
      this.items = this.items.filter(row => !change.ids.includes(row.id));
      return fakeResponse({ items: [], previousFolders: [] }, this.options);
    }
    if (assets.some(item => item.trashed))
      return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
    const previousFolders = assets.map(row => ({ id: row.id, folderId: row.folderId ?? null }));
    const items = assets.map(row => ({
      ...row,
      folderId: change.folderId ?? null,
      version: row.version + 1,
    }));
    this.items = this.items.map(row => items.find(item => item.id === row.id) ?? row);
    return fakeResponse({ items, previousFolders }, this.options);
  }
  private revision(): string {
    return this.items
      .map(row => row.version)
      .concat(this.directories.map(row => row.version))
      .reduce((sum, version) => sum + version, 0)
      .toString(16)
      .padStart(64, '0');
  }
  private used(id: string): boolean {
    return id === FAKE_MEDIA[0]?.id;
  }
  private usageItems(id: string): MediaUsages['items'] {
    const me = fakeSignedIn(this.storage);
    return this.used(id) &&
      me?.permissions.includes('media.read') &&
      me.permissions.includes('blog.read')
      ? [
          {
            type: 'blog_post',
            id: FAKE_MEDIA[0]?.id ?? '',
            label: 'Demo post',
            href: '/admin/blog/' + (FAKE_MEDIA[0]?.id ?? ''),
          },
        ]
      : [];
  }

  private refusal(action: string): ApiError | null {
    const me = fakeSignedIn(this.storage);
    return me === null
      ? new ApiError(401)
      : !me.permissions.includes(action)
        ? new ApiError(403)
        : this.options.failWith === null
          ? null
          : new ApiError(this.options.failWith);
  }
}

/**
 * The name proposed for a file that has none (issue 2596). The server takes it from the edited title, the alt text
 * or the key; the fake takes the words of the first title, else `image` or `document`. It is a stand-in, not the rule.
 * A release stores it only when the request sends it back.
 */
function suggestedName(item: MediaAsset): string {
  const title = Object.values(item.title).find(text => text.trim() !== '') ?? '';
  const name = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '');
  return name || item.kind;
}

/** The address of a released image: with its name in front of the width, without a name the width alone. */
function releasedAddress(item: MediaAsset): string {
  if (item.kind === 'document') {
    const extension =
      item.mime === 'application/zip' ? 'zip' : item.mime === 'application/gzip' ? 'tgz' : 'pdf';
    return `/media/${item.id}/d1-${item.releaseRevision.toString(16).padStart(64, '0')}/${item.publicName ?? 'document'}.${extension}`;
  }
  const name = item.publicName ? `${item.publicName}-` : '';
  return `/media/${item.id}/v1-${'a'.repeat(64)}/${name}2400.webp`;
}

/**
 * Why the server would refuse a name. The form is the real check; the telephone number is a stand-in for the server's
 * `ContentContacts`: a group of digits that starts with a zero and has seven more.
 */
function nameRefusal(name: string): 'invalid' | 'contact_data' | null {
  if (!mediaPublicNameValid(name)) return 'invalid';
  return /(?:^|-)0[1-9](?:-?[0-9]){6,}(?:-|$)/.test(name) ? 'contact_data' : null;
}

function mergeLanguages(current: MediaAsset['alt'], change: MediaChange['alt']): MediaAsset['alt'] {
  const result: Partial<Record<Locale, string>> = { ...current };
  for (const [locale, value] of Object.entries(change ?? {})) {
    if (value === null) delete result[locale as Locale];
    else result[locale as Locale] = value;
  }
  return result;
}
