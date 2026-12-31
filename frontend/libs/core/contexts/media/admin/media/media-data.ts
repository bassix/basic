import { type MediaAsset, type MediaKind, toApiError } from '@basic/api';
import type { BadgeTone } from '@basic/components';
import { DEFAULT_LOCALE, type Locale } from '@basic/i18n';
import { type MonoTypeOperatorFunction, retry, throwError, timer } from 'rxjs';

export const MEDIA_STATE_TONES = {
  ready: 'success',
  processing: 'info',
  failed: 'error',
  queued: 'info',
  succeeded: 'success',
  interrupted: 'warning',
} as const satisfies Readonly<Record<string, BadgeTone>>;

export const MEDIA_FOLDER_ACTIONS = [
  { action: 'move', key: 'media.folderMove.action', permission: 'media.update' },
  { action: 'rename', key: 'media.renameFolder', permission: 'media.update' },
  { action: 'delete', key: 'media.deleteFolder', permission: 'media.delete' },
] as const;
export type MediaFolderAction = (typeof MEDIA_FOLDER_ACTIONS)[number]['action'];
export interface FolderActionRequest {
  readonly id: string;
  readonly action: MediaFolderAction;
}

/**
 * The public address the server gave, with another name in it: the preview of a rename. Everything but the name
 * (id, profile, width, extension) is taken from the address as it is. Without a name the address is the plain one,
 * `1600.webp` for an image and `document.pdf` for a document. An address of another shape is returned unchanged.
 */
export function mediaAddressWithName(url: string, name: string): string {
  const cut = url.lastIndexOf('/') + 1;
  const last = url.slice(cut);
  const image = /^(?:[a-z0-9-]+-)?(\d+\.webp)$/.exec(last);
  if (image) return url.slice(0, cut) + (name === '' ? '' : `${name}-`) + image[1];
  const document = /^[a-z0-9-]+((?:\.[a-z0-9]+)+)$/.exec(last);
  return document ? url.slice(0, cut) + (name || 'document') + document[1] : url;
}

/** Localized metadata is limited to 500 characters by the media API. */
export function mediaDefaultTitle(filename: string | null | undefined): string {
  const stem = (filename ?? '')
    .replace(/\.[^.]*$/, '')
    .replace(/[_.-]+/g, ' ')
    .trim();
  return Array.from(stem).slice(0, 500).join('').trim();
}

/**
 * What the form offers as the alt text of an image that has none in this language (issue 2598): the title of the
 * language, else the words of the uploaded file name. It is a suggestion; nothing stores or sends it until an editor
 * takes it.
 */
export function mediaAltSuggestion(item: MediaAsset, locale: Locale): string {
  const title = item.title[locale]?.trim() ?? '';
  return title === '' ? mediaDefaultTitle(item.filename) : title;
}

const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A link to a document of the library by its id (issue 2598): `[label](media:<id>)`, for the text of a content or a
 * newsletter. The server exchanges the target for the current public address, so the text follows a rename and a later
 * release. The label is plain text: what Markdown would read as markup or as the end of the link text is escaped.
 */
export function mediaDocumentLink(id: string, label: string): string | null {
  if (!MEDIA_ID.test(id)) return null;
  const text = label
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\[\]*_`<>|~&]/g, '\\$&');
  return text === '' ? null : `[${text}](media:${id.toLowerCase()})`;
}

/**
 * The words of a selection that becomes a document link (issue 2598): the label alone when the selection is exactly
 * one Markdown link, so its address is not shown to visitors.
 */
export function mediaSelectionText(selection: string): string {
  const link =
    /^\s*\[((?:\\.|[^\\[\]])*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+(?:"[^"]*"|'[^']*'))?\)\s*$/.exec(
      selection,
    );
  return link === null ? selection : (link[1] ?? '').replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** The title a release of a document makes public with it (issue 2598), in every language it is written in. */
export function mediaPublicTitle(asset: {
  readonly kind: string;
  readonly releaseState?: string;
  readonly title: Readonly<Record<string, string | null | undefined>>;
}): string {
  if (asset.kind !== 'document' || asset.releaseState === 'public') return '';
  const titles = Object.values(asset.title).map(title => (title ?? '').trim());
  return [...new Set(titles.filter(title => title !== ''))].join(' · ');
}

/** Whether an alt text only repeats the uploaded file name, as every upload wrote it before issue 2598. */
export function mediaAltIsFileName(alt: string, filename: string | null | undefined): boolean {
  const words = (text: string): string =>
    text
      .replace(/[\s_.-]+/g, ' ')
      .trim()
      .toLowerCase();
  const name = words(mediaDefaultTitle(filename));
  return name !== '' && words(alt) === name;
}

export function mediaLabel(
  item: MediaAsset,
  locale: Locale,
  defaultLocale: Locale = DEFAULT_LOCALE,
): string {
  return (
    [item.title[locale], item.title[defaultLocale], mediaDefaultTitle(item.filename)].find(
      value => value !== undefined && value !== null && value.trim() !== '',
    ) ?? ''
  );
}

/** The short name of a document type for its tile (`PDF`); other types show their subtype in capitals. */
export function mediaTypeLabel(item: MediaAsset): string {
  return (item.mime?.split('/').at(-1) ?? '').toUpperCase();
}

/** What the library accepts (R-35-04): three image types and PDF; the server checks the content again. */
const MEDIA_UPLOAD_TYPES: Readonly<Record<MediaKind, readonly string[]>> = {
  image: ['image/jpeg', 'image/png', 'image/webp'],
  document: ['application/pdf'],
};
const MEDIA_UPLOAD_BYTES = 20 * 1024 * 1024;

/** The types an upload takes: those of one kind in a picker, all of them in the library. */
export function mediaUploadTypes(kind?: MediaKind): readonly string[] {
  return kind ? MEDIA_UPLOAD_TYPES[kind] : Object.values(MEDIA_UPLOAD_TYPES).flat();
}

/** The kind a chosen file has by its type, before the server knows it. */
export function mediaFileKind(file: File): MediaKind {
  return MEDIA_UPLOAD_TYPES.document.includes(file.type) ? 'document' : 'image';
}

/** The message key why a file is not even sent, or `undefined` if it may be. */
export function uploadProblem(file: File, kind?: MediaKind): string | undefined {
  if (!mediaUploadTypes(kind).includes(file.type)) return 'media.error.type';
  return file.size > MEDIA_UPLOAD_BYTES ? 'media.error.tooLarge' : undefined;
}

/**
 * The texts under `media` that have a sister for one kind (issue 2743): `media.document` for a document, because the
 * texts of the library speak of images, and `media.image` where the library names both kinds.
 */
export const MEDIA_KIND_TEXTS: Readonly<Record<MediaKind, readonly string[]>> = {
  document: [
    'caption',
    'captionHelp',
    'confirmDelete',
    'copied',
    'copyPublicUrl',
    'deleteChanged',
    'details',
    'drop',
    'duplicate.heading',
    'duplicate.inTrash',
    'duplicate.skipHelp',
    'empty',
    'emptyFolderHelp',
    'emptyHelp',
    'error.invalid',
    'error.load',
    'error.type',
    'imageDeleted',
    'move',
    'moved',
    'noResults',
    'pick.unreleasedHint',
    'previewAccess',
    'previewAccessHelp',
    'previewReleased',
    'previewRevoked',
    'protectedPreview',
    'publicPreview',
    'queue.ready',
    'readyOnly',
    'releaseConflictHelp',
    'releaseDirtyHelp',
    'releaseOption.all',
    'releaseOption.released',
    'releaseOption.unreleased',
    'releasePreview',
    'revokePreview',
    'revokePreviewHelp',
    'saved',
    'search',
    'status.processing',
    'status.ready',
    'unused',
    'upload',
    'uploadHelp',
    'uploaded',
    'usedIn',
    'viewer.close',
    'viewer.loading',
    'viewer.next',
    'viewer.previous',
  ],
  image: ['drop', 'error.type', 'upload', 'uploadHelp'],
};

/** The key of a text for a kind of file; `undefined` is the library, which lists both. Other keys stay as they are. */
export function mediaKindText(key: string, kind: MediaKind | undefined): string {
  const name = key.replace(/^media\./, '');
  return kind && MEDIA_KIND_TEXTS[kind].includes(name) ? `media.${kind}.${name}` : key;
}

/** Only generated image variants are displayed, never an original/private path. */
export function mediaThumbnail(item: MediaAsset, width = 640): string | null {
  if (item.status !== 'ready') return null;
  const variants = item.variants
    .filter(candidate => ['image/webp', 'image/jpeg', 'image/png'].includes(candidate.mime))
    .sort((a, b) => a.width - b.width);
  return (variants.find(candidate => candidate.width >= width) ?? variants.at(-1))?.url ?? null;
}

/** Width descriptors use actual generated pixels; the browser chooses for its rendered size/DPR. */
export function mediaSourceSet(item: MediaAsset): string | null {
  if (item.status !== 'ready') return null;
  const variants = item.variants.filter(candidate => candidate.mime === 'image/webp');
  return variants.length
    ? variants
        .sort((a, b) => a.width - b.width)
        .map(item => `${item.url} ${item.width}w`)
        .join(', ')
    : null;
}

export function mediaError(
  error: unknown,
  action: 'load' | 'folders' | 'upload' | 'save' | 'delete',
): string {
  const reading = action === 'load' || action === 'folders';
  const failure = toApiError(error);
  if (failure.status === 401 || failure.status === 403) return 'media.error.forbidden';
  if (failure.code === 'storage_busy') return 'media.error.storageBusy';
  if (failure.code === 'tree_repair_required') return 'media.error.treeRepair';
  if (failure.status === 503 && !reading) return 'media.error.retry';
  if (failure.status === 409)
    return action === 'delete' ? 'media.error.inUse' : 'media.error.conflict';
  if (failure.status === 413) return 'media.error.tooLarge';
  if (failure.status === 415) return 'media.error.type';
  if (failure.status === 422) return 'media.error.invalid';
  if (failure.status === 429) return 'media.error.limited';
  if (failure.status === 507) return 'media.error.capacity';
  if (action === 'folders') return 'media.tree.error';
  return reading ? 'media.error.load' : 'media.error.generic';
}

/** Longest wait the retry honours, so a large `Retry-After` never freezes the gallery. */
const RETRY_AFTER_CAP_SECONDS = 5;

/**
 * Retries a request once after a retryable 503 (the subtree listing while a folder move runs), waiting the
 * `Retry-After` seconds of the answer; every other failure, and a second 503, reaches the caller unchanged.
 */
export function retryOnceAfterUnavailable<T>(): MonoTypeOperatorFunction<T> {
  return retry({
    count: 1,
    delay: (error: unknown) => {
      const failure = toApiError(error);
      return failure.status === 503
        ? timer(Math.min(failure.retryAfter ?? 1, RETRY_AFTER_CAP_SECONDS) * 1000)
        : throwError(() => error);
    },
  });
}
