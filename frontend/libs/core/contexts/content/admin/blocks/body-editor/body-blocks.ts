import { type MediaAsset, mediaLabel } from '@basic/contexts/media';
import { type Locale } from '@basic/i18n';

export interface BodyImageDraft {
  readonly id: string;
  readonly darkId?: string;
  /** Picker display text only; the serialized body record never copies a library title. */
  readonly label?: string;
  readonly alt: string;
  readonly libraryAlt: string;
  /** An existing explicit override stays explicit even when it equals today's library metadata. */
  readonly keepAlt?: boolean;
  readonly caption: string;
  readonly align: 'full' | 'left' | 'right';
  readonly link: string;
}

export interface BodyInsertion {
  readonly source: string;
  readonly caret: number;
}

export function bodyImageDraft(asset: MediaAsset, locale: Locale): BodyImageDraft {
  // The alt text of the library, or none: the words of a file name are never copied into a content (issue 2598).
  const libraryAlt = asset.alt[locale] ?? '';
  return {
    id: asset.id,
    label: mediaLabel(asset, locale),
    alt: libraryAlt,
    libraryAlt,
    caption: '',
    align: 'full',
    link: '',
  };
}

function boundedText(value: string, limit: number): boolean {
  return (
    [...value].length <= limit &&
    [...value].every(character => {
      const point = character.codePointAt(0) ?? 0;
      return point >= 32 && point !== 127;
    })
  );
}

interface BodyImageData {
  readonly id: string;
  readonly darkId?: string;
  readonly align: 'full' | 'left' | 'right';
  readonly alt?: string;
  readonly caption?: string;
  readonly link?: string;
}

export const BODY_GALLERY_MAX = 20;

const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One positive placement shared by individual images and galleries, matching docs/blog-body-media.md. */
function bodyImageData(draft: BodyImageDraft): BodyImageData | null {
  if (
    !MEDIA_ID.test(draft.id) ||
    (draft.darkId !== undefined && !MEDIA_ID.test(draft.darkId)) ||
    !['full', 'left', 'right'].includes(draft.align) ||
    !boundedText(draft.alt, 1000) ||
    !boundedText(draft.caption, 2000)
  )
    return null;

  let link: string | undefined;
  if (draft.link.trim() !== '') {
    try {
      const url = new URL(draft.link.trim());
      if (url.protocol !== 'https:' || !boundedText(url.href, 2048)) return null;
      link = url.href;
    } catch {
      return null;
    }
  }

  return {
    id: draft.id.toLowerCase(),
    align: draft.align,
    ...(draft.darkId === undefined ? {} : { darkId: draft.darkId.toLowerCase() }),
    // Unchanged alt stays live in the library; an explicit empty override remains meaningful.
    ...(draft.keepAlt !== true && draft.alt === draft.libraryAlt ? {} : { alt: draft.alt }),
    ...(draft.caption.trim() === '' ? {} : { caption: draft.caption }),
    ...(link === undefined ? {} : { link }),
  };
}

/** The positive bx-image wire format; no raw HTML or implicit library captions. */
export function bodyImageBlock(draft: BodyImageDraft): string | null {
  const image = bodyImageData(draft);
  return image === null ? null : `\`\`\`bx-image\n${JSON.stringify(image)}\n\`\`\``;
}

/** Picker order is display order. Gallery placements are full-width cells of the existing responsive grid. */
export function bodyGalleryBlock(drafts: readonly BodyImageDraft[]): string | null {
  if (drafts.length === 0 || drafts.length > BODY_GALLERY_MAX) return null;
  const items: BodyImageData[] = [];
  for (const draft of drafts) {
    if (draft.align !== 'full') return null;
    const image = bodyImageData(draft);
    if (image === null) return null;
    items.push(image);
  }
  return `\`\`\`bx-gallery\n${JSON.stringify({ items })}\n\`\`\``;
}

export interface BodyGallery {
  readonly start: number;
  readonly end: number;
  readonly items: readonly BodyImageDraft[];
}

function galleryItems(value: unknown): readonly BodyImageDraft[] | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).join() !== 'items' || !Array.isArray(record['items'])) return null;
  const items: BodyImageDraft[] = [];
  for (const row of record['items'] as unknown[]) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
    const data = row as Record<string, unknown>;
    if (
      Object.keys(data).some(
        key => !['id', 'darkId', 'alt', 'caption', 'align', 'link'].includes(key),
      ) ||
      typeof data['id'] !== 'string' ||
      ('darkId' in data && typeof data['darkId'] !== 'string') ||
      ['alt', 'caption', 'link'].some(key => key in data && typeof data[key] !== 'string') ||
      ('align' in data && data['align'] !== 'full')
    )
      return null;
    items.push({
      id: data['id'],
      ...('darkId' in data ? { darkId: data['darkId'] as string } : {}),
      alt: (data['alt'] as string | undefined) ?? '',
      libraryAlt: '',
      keepAlt: 'alt' in data,
      caption: (data['caption'] as string | undefined) ?? '',
      link: (data['link'] as string | undefined) ?? '',
      align: 'full',
    });
  }
  return bodyGalleryBlock(items) === null ? null : items;
}

/** Edit only standalone valid gallery fences. Examples inside other fences stay untouched. */
export function bodyGalleries(source: string): readonly BodyGallery[] {
  const result: BodyGallery[] = [];
  let fence: {
    marker: string;
    length: number;
    start: number;
    content: number;
    gallery: boolean;
  } | null = null;
  for (const line of source.matchAll(/[^\n]*(?:\n|$)/g)) {
    if (line[0] === '') continue;
    const text = line[0].replace(/\r?\n$/, '');
    if (fence === null) {
      const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
      if (opening?.[1] === undefined) continue;
      const marker = opening[1][0] ?? '`';
      const info = (opening[2] ?? '').trim();
      if (marker === '`' && info.includes('`')) continue;
      fence = {
        marker,
        length: opening[1].length,
        start: line.index,
        content: line.index + line[0].length,
        gallery: info === 'bx-gallery' && text.startsWith(marker),
      };
    } else {
      const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(text)?.[1];
      if (closing?.[0] !== fence.marker || closing.length < fence.length) continue;
      if (fence.gallery) {
        try {
          const value: unknown = JSON.parse(source.slice(fence.content, line.index));
          const items = galleryItems(value);
          if (items !== null)
            result.push({ start: fence.start, end: line.index + text.length, items });
        } catch {
          // Malformed source remains available in the Markdown control, never partially rewritten.
        }
      }
      fence = null;
    }
  }
  return result;
}

/** Replaces exactly the selected fence, keeping all surrounding source and other gallery identities. */
export function replaceBodyGallery(
  source: string,
  gallery: BodyGallery,
  block: string,
): BodyInsertion {
  return {
    source: source.slice(0, gallery.start) + block + source.slice(gallery.end),
    caret: gallery.start + block.length,
  };
}

/** Inserts at the native UTF-16 caret; even a selected range keeps all its original text. */
export function insertBodyBlock(source: string, caret: number, block: string): BodyInsertion {
  const position = Number.isFinite(caret)
    ? Math.min(source.length, Math.max(0, Math.trunc(caret)))
    : source.length;
  const before = source.slice(0, position);
  const after = source.slice(position);
  const prefix =
    before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const insertion = `${prefix}${block}\n\n`;
  return { source: before + insertion + after, caret: before.length + insertion.length };
}

/** Puts inline text in place of the selection, or at the caret when nothing is selected. */
export function insertBodyText(
  source: string,
  start: number,
  end: number,
  text: string,
): BodyInsertion {
  const clamp = (value: number): number =>
    Number.isFinite(value)
      ? Math.min(source.length, Math.max(0, Math.trunc(value)))
      : source.length;
  const from = Math.min(clamp(start), clamp(end));
  const to = Math.max(clamp(start), clamp(end));
  // Behind an exclamation mark a link would be read as an image, and its words would be lost.
  const inline = text.startsWith('[') && source[from - 1] === '!' ? ` ${text}` : text;
  return { source: source.slice(0, from) + inline + source.slice(to), caret: from + inline.length };
}
