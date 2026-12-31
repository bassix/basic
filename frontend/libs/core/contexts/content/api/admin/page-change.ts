import { type Locale } from '@basic/i18n';

import { type ReleaseMedia } from '../publication-references';

import { type PageBlock } from './block-types';

export interface PageTranslation {
  readonly locale: Locale;
  readonly title: string;
  readonly slug: string;
  readonly excerpt: string;
  readonly teaserCaption?: string | null;
  readonly bodyMarkdown: string;
  readonly seoTitle: string | null;
  readonly metaDescription: string | null;
  readonly noindex: boolean;
  readonly nofollow: boolean;
}
export interface PageContentChange {
  readonly listingId?: string;
  readonly version?: number;
  /** Pages or posts (issue 934); only the Content area sets it, the blog API default is a post. */
  readonly kind?: 'page' | 'post';
  readonly status: 'draft' | 'published';
  readonly publishedAt: string | null;
  readonly visibleFrom?: string | null;
  readonly visibleUntil?: string | null;
  readonly teaserMediaId: string | null;
  readonly categoryIds?: readonly string[];
  readonly tagIds?: readonly string[];
  /** Names of tags that do not exist yet: the server creates them in the same transaction as the save. */
  readonly newTags?: readonly string[];
  readonly translations: readonly PageTranslation[];
  /** Pages only: the complete ordered block list; omitted means unchanged (R-32-01). */
  readonly blocks?: readonly PageBlock[];
  readonly releaseMedia?: readonly ReleaseMedia[];
}
