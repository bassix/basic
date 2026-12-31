import { type InputSignal } from '@angular/core';

/** One block of a page as the API delivers it (R-32-50): only the fields its type declares, in the page language. */
export interface PublicBlock {
  readonly id: string;
  readonly type: string;
  /** The closed `variant` choice of the type (never a style), when it has one. */
  readonly variant?: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

/** The public rendering of a Markdown field: HTML that the backend sanitised (R-95-71). */
export interface BlockHtml {
  readonly html: string;
}

/** An image the media library released: its renditions and the alt text of the language. */
export interface BlockImage {
  readonly alt: string;
  readonly variants: readonly {
    readonly url: string;
    readonly width: number;
    readonly height: number;
    readonly mime: string;
  }[];
}

/**
 * The contract of a block component, core or build-out: one required `block` input, nothing else. The component
 * reads `block.fields` and renders them through design-system parts; it never renders stored HTML except through
 * `bx-rich-text` for a Markdown field, and it takes a link only through `blockHref`.
 */
export interface BlockComponent {
  readonly block: InputSignal<PublicBlock>;
}

/**
 * The link rule of blocks (R-32-61), the second line of defence after the server: `/path` (one leading slash, no
 * backslash, no whitespace or control character) or `https://`. Anything else, including `javascript:`, `data:`,
 * `http:` and `//host`, becomes `null`.
 */
export function blockHref(value: unknown): string | null {
  if (typeof value !== 'string' || /[\s\\@]/.test(value) || hasControlCharacter(value)) {
    return null;
  }

  return /^\/(?![/])/.test(value) || /^https:\/\/./i.test(value) ? value : null;
}

/** True for an absolute `https://` link, whatever the case of the scheme (`HTTPS://` is valid, R-32-61); such a link gets `rel="noopener noreferrer"`. */
export const isExternalHref = (href: string | null | undefined): boolean =>
  typeof href === 'string' && /^https:\/\//i.test(href);

const hasControlCharacter = (value: string): boolean =>
  Array.from(value).some(char => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);

export const blockText = (block: PublicBlock, name: string): string => {
  const value = block.fields[name];

  return typeof value === 'string' ? value : '';
};

/** The closed `width` choice of a type: `wide` sits in the wide content column, anything else in the reading column. */
export const blockWide = (block: PublicBlock): boolean => block.fields['width'] === 'wide';

export const blockHtml = (block: PublicBlock, name: string): string => {
  const value = block.fields[name] as BlockHtml | null | undefined;

  return typeof value?.html === 'string' ? value.html : '';
};

export const blockImage = (block: PublicBlock, name: string): BlockImage | null => {
  const value = block.fields[name] as BlockImage | null | undefined;

  return value !== null &&
    value !== undefined &&
    Array.isArray(value.variants) &&
    value.variants.length > 0
    ? value
    : null;
};

/** A `page` field: address and name of a managed Page in the page language; `null` while it is not public. */
export const blockPage = (
  block: PublicBlock,
  name: string,
): { readonly href: string; readonly title: string } | null => {
  const value = block.fields[name] as { href?: unknown; title?: unknown } | null | undefined;
  const href = blockHref(value?.href);

  return href !== null && typeof value?.title === 'string' ? { href, title: value.title } : null;
};

/** The records of an `items` field; anything that is not a record is dropped. */
export const blockItems = (
  block: PublicBlock,
  name: string,
): readonly Readonly<Record<string, unknown>>[] => {
  const value = block.fields[name];

  return Array.isArray(value)
    ? value.filter(
        (item): item is Readonly<Record<string, unknown>> =>
          typeof item === 'object' && item !== null,
      )
    : [];
};

/** The image of a record of an `items` field (a gallery entry), by the same rule as `blockImage`. */
export const itemImage = (
  item: Readonly<Record<string, unknown>>,
  name: string,
): BlockImage | null => {
  const value = item[name] as BlockImage | null | undefined;

  return value !== null &&
    value !== undefined &&
    Array.isArray(value.variants) &&
    value.variants.length > 0
    ? value
    : null;
};

/**
 * The embed allowlist (R-32-60), the second line of defence after the server: the player address of a listed
 * provider and nothing else. The origins must also be listed in `CSP_FRAME_SRC`, or the browser refuses the frame.
 */
export const EMBED_ADDRESS =
  /^https:\/\/(?:www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}|player\.vimeo\.com\/video\/[0-9]{1,12})$/;

export const blockEmbed = (block: PublicBlock, name: string): string | null => {
  const value = block.fields[name];

  return typeof value === 'string' && EMBED_ADDRESS.test(value) ? value : null;
};

/** One picture element's data from a released image: the largest fallback, the renditions per type, the alt text. */
export interface BlockPicture {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  /** The largest public rendition, for a viewer; never the original. */
  readonly largest: string;
  readonly ratio?: string;
  readonly sources: readonly {
    readonly mime: string;
    readonly srcset: string;
    readonly media?: string;
  }[];
}

export function blockPicture(media: BlockImage | null, alt: string): BlockPicture | null {
  const variants = media?.variants ?? [];
  const fallback =
    variants.find(item => item.mime === 'image/jpeg' || item.mime === 'image/png') ?? variants[0];

  return media === null || fallback === undefined
    ? null
    : {
        url: fallback.url,
        width: fallback.width,
        height: fallback.height,
        alt: alt || media.alt,
        largest: variants.reduce((best, item) => (item.width > best.width ? item : best), fallback)
          .url,
        sources: [...new Set(variants.map(item => item.mime))].map(mime => ({
          mime,
          srcset: variants
            .filter(item => item.mime === mime)
            .map(item => `${item.url} ${item.width}w`)
            .join(', '),
        })),
      };
}
