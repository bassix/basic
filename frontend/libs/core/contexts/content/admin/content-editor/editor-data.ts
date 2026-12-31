import {
  type EditorContent,
  type EditorContentChange,
  type EditorPageContent,
  type EditorPageTranslation,
  type PageBlock,
} from '@basic/api';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

export interface WorkingContent extends EditorPageContent {
  readonly key: string;
  /** The server's usage count does not include a placement attached in this session. */
  readonly attached?: boolean;
  readonly mode: 'existing' | 'new' | 'copy';
  readonly blocks: readonly PageBlock[] | null;
  readonly sourceBlockIds?: ReadonlySet<string>;
  readonly baseline: string | null;
}

export function contentFingerprint(name: string, blocks: readonly PageBlock[]): string {
  return JSON.stringify({ name, blocks });
}

export function workingContent(row: EditorPageContent): WorkingContent {
  return { ...row, key: row.contentId, mode: 'existing', blocks: null, baseline: null };
}

export function loadContent(row: WorkingContent, content: EditorContent): WorkingContent {
  return {
    ...row,
    ...content,
    contentId: content.id,
    key: row.key,
    position: row.position,
    blocks: content.blocks,
    sourceBlockIds: new Set(content.blocks.flatMap(block => (block.id ? [block.id] : []))),
    baseline: contentFingerprint(content.name, content.blocks),
  };
}

export function changedContent(row: WorkingContent): boolean {
  return (
    row.mode !== 'existing' ||
    (row.blocks !== null && row.baseline !== contentFingerprint(row.name, row.blocks))
  );
}

/** A copy carries the local edits; the original is never included as a changed content. */
export function contentChange(row: WorkingContent): EditorContentChange {
  if (row.mode === 'new') {
    return { new: { name: row.name, type: 'section', blocks: row.blocks ?? [] } };
  }
  if (row.mode === 'copy') {
    const blocks = (row.blocks ?? []).map(block => {
      const { id, ...fields } = block;
      return id && row.sourceBlockIds?.has(id) === false ? fields : block;
    });
    return { copyOf: row.contentId, name: row.name, blocks };
  }
  return changedContent(row)
    ? { contentId: row.contentId, version: row.version, name: row.name, blocks: row.blocks ?? [] }
    : { contentId: row.contentId };
}

export function emptyTranslation(locale: Locale): EditorPageTranslation {
  return {
    locale,
    title: '',
    slug: '',
    slugAutomatic: true,
    excerpt: '',
    seoTitle: '',
    metaDescription: '',
    noindex: false,
    nofollow: false,
  };
}

/** Something was entered or chosen in a language that may still lack its title. */
export function hasEntries(row: EditorPageTranslation): boolean {
  return (
    row.noindex ||
    row.nofollow ||
    [row.slug, row.excerpt, row.teaserCaption, row.eyebrow, row.seoTitle, row.metaDescription].some(
      value => !!value,
    )
  );
}

export function translationModel(
  rows: readonly EditorPageTranslation[],
): Record<Locale, EditorPageTranslation> {
  return Object.fromEntries(
    SUPPORTED_LOCALES.map(locale => [
      locale,
      rows.find(row => row.locale === locale) ?? emptyTranslation(locale),
    ]),
  ) as Record<Locale, EditorPageTranslation>;
}

/** Save only working fields; computed addresses stay server-owned and optional text survives unrelated edits. */
export function pageTranslationChange(row: EditorPageTranslation): EditorPageTranslation {
  return {
    locale: row.locale,
    title: row.title,
    slug: row.slug,
    slugAutomatic: row.slugAutomatic,
    excerpt: row.excerpt,
    eyebrow: row.eyebrow,
    teaserCaption: row.teaserCaption,
    seoTitle: row.seoTitle,
    metaDescription: row.metaDescription,
    noindex: row.noindex,
    nofollow: row.nofollow,
  };
}

export function moveContent(
  rows: readonly WorkingContent[],
  key: string,
  direction: -1 | 1,
): readonly WorkingContent[] {
  const index = rows.findIndex(row => row.key === key);
  const target = index + direction;
  const from = rows[index];
  const to = rows[target];
  if (from === undefined || to === undefined) return rows;
  return rows.map((row, at) => ({
    ...(at === index ? to : at === target ? from : row),
    position: at,
  }));
}

/** Both Structure paths and editor parent paths include the locale already. */
export function editorAddress(row: EditorPageTranslation, home: boolean, slug: string): string {
  const parent = (row.parentPath ?? '').split('/').filter(Boolean);
  if (parent[0] === row.locale) parent.shift();
  return '/' + [row.locale, ...parent, ...(home ? [] : [slug])].filter(Boolean).join('/');
}
