import { toApiError } from '@basic/api';
import {
  type AdminBlogPost,
  type BlogPostChange,
  type BlogTranslation,
} from '@basic/contexts/blog/api';
import { publicationTime, publicationTimestamp } from '@basic/contexts/content/publication';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

/** The fields for search engines are text in the form; an empty one is stored as "not set". */
export interface EditedTranslation extends BlogTranslation {
  readonly seoTitle: string;
  readonly metaDescription: string;
}
export interface BlogEditorModel {
  readonly translations: Record<Locale, EditedTranslation>;
  readonly categoryIds: readonly string[];
  readonly tagIds: readonly string[];
  /** Typed tag names that do not exist yet; they are created by the save, never before. */
  readonly newTags: readonly string[];
  readonly teaserMediaId: string | null;
  readonly publishedAtLocal: string;
  readonly visibleFrom: string | null;
  readonly visibleUntil: string | null;
}
/** The publication date of an unpublished post without a date starts as "now" and stays editable (issue 967). */
export function blogModel(post: AdminBlogPost | null, now: Date = new Date()): BlogEditorModel {
  return {
    translations: Object.fromEntries(
      SUPPORTED_LOCALES.map(locale => {
        const row = post?.translations.find(row => row.locale === locale) ?? {
          locale,
          title: '',
          slug: '',
          excerpt: '',
          bodyMarkdown: '',
          noindex: false,
          nofollow: false,
        };
        const { seoTitle = null, metaDescription = null } = row as Partial<BlogTranslation>;
        return [
          locale,
          { ...row, seoTitle: seoTitle ?? '', metaDescription: metaDescription ?? '' },
        ];
      }),
    ) as Record<Locale, EditedTranslation>,
    categoryIds: post?.categoryIds ?? [],
    tagIds: post?.tagIds ?? [],
    newTags: [],
    visibleFrom: post?.visibleFrom ?? null,
    visibleUntil: post?.visibleUntil ?? null,
    teaserMediaId: post?.teaserMediaId ?? null,
    publishedAtLocal: publicationTime(
      post?.publishedAt ?? (post?.status === 'published' ? null : now.toISOString()),
    ),
  };
}
/**
 * Anything entered or chosen starts a translation: the save asks for the title and drops nothing silently. `nofollow`
 * has no field here, so it does not count, but it stays on a translation that stays.
 */
export function hasTranslation(row: BlogTranslation): boolean {
  return (
    row.noindex ||
    [
      row.title,
      row.slug,
      row.excerpt,
      row.teaserCaption,
      row.bodyMarkdown,
      row.seoTitle,
      row.metaDescription,
    ].some(value => (value ?? '') !== '')
  );
}
const stored = (text: string): string | null => (text.trim() === '' ? null : text);
/** `body` is false for a page of blocks: its Markdown body stays empty (R-32-06). */
export function validTranslation(row: BlogTranslation, body = true): boolean {
  return (
    row.title.trim() !== '' &&
    [...row.title].length <= 200 &&
    row.slug.length <= 160 &&
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug) &&
    [...row.excerpt].length <= 300 &&
    [...(row.teaserCaption ?? '')].length <= 2000 &&
    [...(row.seoTitle ?? '')].length <= 200 &&
    [...(row.metaDescription ?? '')].length <= 160 &&
    (!body || row.bodyMarkdown.trim() !== '') &&
    new TextEncoder().encode(row.bodyMarkdown).length <= 262144
  );
}
/** Keep all translations and SEO values: switching a tab never drops another language's content. */
export function blogChange(
  model: BlogEditorModel,
  post: AdminBlogPost | null,
  kind?: 'page' | 'post',
  untouched = '',
  defaultCategory?: string,
): BlogPostChange {
  // The "now" prefill is not a decision: it is stored only once the editor changes it.
  const local =
    untouched !== '' && model.publishedAtLocal === untouched ? '' : model.publishedAtLocal;
  const publishedAt = publicationTimestamp(local, post?.publishedAt ?? null);
  if (publishedAt === undefined) throw new RangeError('Invalid publication time.');
  return {
    ...(post === null ? {} : { version: post.version }),
    ...(post?.kind === undefined && kind === undefined ? {} : { kind: post?.kind ?? kind }),
    status: post?.status ?? 'draft',
    publishedAt,
    visibleFrom: model.visibleFrom,
    visibleUntil: model.visibleUntil,
    teaserMediaId: model.teaserMediaId,
    categoryIds:
      post === null &&
      model.categoryIds.length === 0 &&
      kind === 'post' &&
      defaultCategory !== undefined
        ? [defaultCategory]
        : model.categoryIds,
    tagIds: model.tagIds,
    ...(model.newTags.length === 0 ? {} : { newTags: model.newTags }),
    translations: SUPPORTED_LOCALES.map(locale => model.translations[locale])
      .filter(hasTranslation)
      .map(row => ({
        ...row,
        seoTitle: stored(row.seoTitle),
        metaDescription: stored(row.metaDescription),
      })),
  };
}
export function blogError(error: unknown): string {
  const problem = toApiError(error);
  const status = problem.status;
  if (problem.violations.some(violation => violation.code === 'trash'))
    return 'admin.blog.taxonomy.inTrash';
  return status === 401 || status === 403
    ? 'admin.blog.forbidden'
    : status === 404
      ? 'admin.blog.notFound'
      : status === 409 && problem.code === 'version_conflict'
        ? 'admin.legal.conflict.text'
        : status === 422
          ? 'admin.blog.invalid'
          : 'auth.failed.text';
}
