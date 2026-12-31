import {
  type AdminNavigationEntry,
  type GroupAddress,
  type ManagedPage,
  type ManagedPageChange,
  type NavigationChange,
} from '@basic/api';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

type Slugs = Record<Locale, { readonly slug: string; readonly automatic: boolean }>;
export interface PagesModel {
  readonly kind: 'page' | 'listing' | 'group' | 'link';
  readonly slugs: Slugs;
  readonly contentMode: ManagedPageChange['contentMode'];
  readonly sourcePageId: string;
  readonly contentId: string;
  readonly members: readonly string[];
  readonly listing: 'blog' | 'news';
  readonly includeSubListings: boolean;
  readonly published: boolean;
  /** Group: "use name in the address" (issue 844, comment 27357) with what the address shows. */
  readonly useName: boolean;
  readonly mode: GroupAddress['mode'];
  readonly depth: GroupAddress['depth'];
}
export function pagesModel(entry: AdminNavigationEntry | null, page?: ManagedPage): PagesModel {
  const group = entry?.address ?? null;
  const slugSource = page?.slugs ?? group?.slugs ?? {};
  const slugs: Record<string, { readonly slug: string; readonly automatic: boolean }> = {};
  for (const [locale, item] of Object.entries(slugSource)) {
    if (item && typeof item.slug === 'string') {
      slugs[locale] = { slug: item.slug, automatic: item.automatic ?? true };
    }
  }
  for (const locale of SUPPORTED_LOCALES) {
    slugs[locale] ??= { slug: '', automatic: true };
  }
  return {
    kind:
      page?.kind ?? (entry === null ? 'page' : entry.target.type === 'group' ? 'group' : 'link'),
    slugs: slugs as Slugs,
    contentMode: 'new',
    sourcePageId: '',
    contentId: page?.contentId ?? '',
    members: page?.members ?? [],
    listing: page?.listing ?? 'blog',
    includeSubListings: page?.includeSubListings ?? true,
    published: page?.published ?? false,
    // a new Group and a Group that has an address read On; a legacy Group without one reads Off
    useName: entry === null ? true : group?.enabled === true,
    mode: group?.mode ?? 'redirect_first_child',
    depth: group?.depth ?? 'first_level',
  };
}
/** Switching an entry to a Group turns the address on, like a new Group; a saved Group keeps its own setting. */
export function convertedKind(
  model: PagesModel,
  kind: PagesModel['kind'],
  entry: AdminNavigationEntry | null,
): PagesModel {
  const becomesGroup = kind === 'group' && model.kind !== 'group';
  const wasGroup = entry?.target.type === 'group';
  return {
    ...model,
    kind,
    ...(becomesGroup && !wasGroup ? { useName: true } : {}),
  };
}
/** The address body for a Group; the slug rows follow the labels, the same rule as page slugs. */
export function groupAddress(
  model: PagesModel,
  locales: readonly string[],
): NonNullable<NavigationChange['address']> {
  return {
    enabled: model.useName,
    slugs: Object.fromEntries(
      locales.map(locale => [
        locale,
        model.slugs[locale as Locale] ?? { slug: '', automatic: true },
      ]),
    ),
    mode: model.mode,
    depth: model.depth,
  };
}
/** A draft for "new content" made in the structure: titled after the entry, written later in the Content area. */
export function newContentDraft(
  labels: Readonly<Record<string, string>>,
  id: string,
): NonNullable<NavigationChange['content']> {
  return {
    kind: 'page',
    status: 'draft',
    publishedAt: null,
    teaserMediaId: null,
    translations: Object.entries(labels).map(([locale, title]) => ({
      locale: locale as Locale,
      title,
      slug: 'content-' + id,
      excerpt: '',
      // the content API requires a text; the draft starts with the name and is written in Content
      bodyMarkdown: title,
      seoTitle: null,
      metaDescription: null,
      noindex: false,
      nofollow: false,
    })),
  };
}
