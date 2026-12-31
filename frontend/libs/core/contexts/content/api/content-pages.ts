import { type Locale } from '@basic/i18n';

import {
  type ManagedContentPage,
  type ManagedGroupItem,
  type ManagedPublicPage,
  type ManagedPublicPost,
} from './managed-pages';
import { type PageDetail } from './page-types';

export interface PublishedContentPage {
  readonly id: string;
  readonly type: 'page' | 'post' | 'listing' | 'group';
  readonly mode?: 'redirect_first_child' | 'overview';
  readonly depth?: 'first_level' | 'all_levels';
  readonly redirectTo?: string | null;
  readonly children?: readonly (ManagedGroupItem | PublishedPostCard)[];
  readonly total?: number;
  readonly page?: number;
  readonly pages?: number;
  readonly locale: Locale;
  readonly path: string;
  readonly href: string;
  readonly title: string;
  readonly excerpt: string;
  readonly eyebrow?: string;
  readonly teaserCaption?: string;
  readonly seo: PageDetail['seo'] & {
    readonly canonicalPath: string | null;
    readonly previousPath?: string | null;
    readonly nextPath?: string | null;
    readonly alternates: readonly { readonly locale: Locale; readonly path: string }[];
  };
  readonly breadcrumb?: readonly { readonly name: string; readonly href: string }[];
  readonly breadcrumbs: ManagedContentPage['breadcrumbs'];
  readonly teaserMedia: PageDetail['teaserMedia'];
  readonly publishedAt: string | null;
  readonly listingPath?: string | null;
  readonly tag?: {
    readonly alternates: readonly { readonly locale: Locale; readonly path: string }[];
  } | null;
  readonly topics?: readonly (PublishedTerm & {
    readonly kind: 'category' | 'tag';
    readonly path: string;
    readonly count: number;
  })[];
  readonly tags?: readonly PublishedTerm[];
  readonly categories?: readonly PublishedTerm[];
  readonly contents: readonly {
    readonly id: string;
    readonly zone: 'main';
    readonly blocks: NonNullable<PageDetail['blocks']>;
  }[];
}

export interface PublishedTerm {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly path?: string;
}
export interface PublishedPostCard {
  readonly id: string;
  readonly type: 'post';
  readonly locale: Locale;
  readonly path: string;
  readonly title: string;
  readonly excerpt: string;
  readonly publishedAt: string | null;
  readonly teaserMedia: PageDetail['teaserMedia'];
  readonly tags: readonly PublishedTerm[];
  readonly categories: readonly PublishedTerm[];
}

export function postCardView(
  post: PublishedPostCard,
  listingPath: string | null,
): ManagedPublicPost {
  return {
    ...post,
    kind: 'post',
    pageId: post.id,
    slug: post.path.split('/').at(-1) ?? '',
    teaserMediaId: null,
    categoryIds: post.categories.map(term => term.id),
    tags: post.tags.map(term => ({
      ...term,
      href: listingPath ? `${listingPath}/tag/${term.slug}` : null,
    })),
    seo: { title: '', description: '', noindex: false, nofollow: false },
  };
}

/** Feed the accepted page frame and bx-blocks with the published contents in their stored order. */
export function contentPageView(page: PublishedContentPage): ManagedPublicPage {
  if (page.type === 'group') {
    return {
      contentModel: 'v4',
      eyebrow: page.eyebrow,
      id: page.id,
      kind: 'group',
      name: page.title,
      locale: page.locale,
      path: page.path,
      href: page.href,
      alternates: page.seo.alternates,
      breadcrumbs: page.breadcrumbs,
      content: null,
      items: (page.children ?? []).filter((child): child is ManagedGroupItem => 'kind' in child),
      children: [],
      listing: '',
      mode: page.mode ?? 'overview',
      depth: page.depth ?? 'first_level',
      redirectTo: page.redirectTo ?? null,
      total: page.total ?? page.children?.length ?? 0,
      page: page.page ?? 1,
      pages: page.pages ?? 1,
    };
  }
  const blocks = page.contents.flatMap(content => content.blocks);
  const listingPath =
    page.type === 'listing'
      ? page.href.replace(/\/(category|tag)\/.+$/, '')
      : (page.listingPath ?? null);
  if (page.type === 'listing')
    return {
      contentModel: 'v4',
      eyebrow: page.eyebrow,
      id: page.id,
      kind: 'listing',
      redirectTo: page.redirectTo,
      name: page.title,
      locale: page.locale,
      path: page.path,
      href: page.href,
      alternates: page.seo.alternates,
      breadcrumbs: page.breadcrumbs,
      content: null,
      children: [],
      listing: 'blog',
      intro: blocks,
      excerpt: page.excerpt,
      items: (page.children ?? [])
        .filter((child): child is PublishedPostCard => 'type' in child)
        .map(post => postCardView(post, listingPath)),
      total: page.total ?? 0,
      page: page.page ?? 1,
      pages: page.pages ?? 1,
      seo: { ...page.seo, indexable: !page.seo.noindex },
    };
  return {
    contentModel: 'v4',
    eyebrow: page.eyebrow,
    id: page.id,
    kind: 'page',
    redirectTo: page.redirectTo,
    name: page.title,
    locale: page.locale,
    path: page.path,
    href: page.href,
    alternates: page.seo.alternates,
    ...(page.type === 'post' ? { parentName: page.breadcrumbs.at(-2)?.name ?? '' } : {}),
    breadcrumbs:
      page.type === 'post' && page.breadcrumb?.length
        ? [
            ...page.breadcrumbs.slice(0, -1),
            ...page.breadcrumb.map(({ name, href }) => ({ name, path: href })),
            ...page.breadcrumbs.slice(-1),
          ]
        : page.breadcrumbs,
    content: {
      id: page.id,
      locale: page.locale,
      title: page.title,
      slug: page.path.split('/').at(-1) ?? '',
      excerpt: page.excerpt,
      kind: page.type === 'post' ? 'post' : 'page',
      publishedAt: page.publishedAt,
      teaserMediaId: null,
      teaserMedia: page.teaserMedia,
      ...(page.type === 'post' && page.teaserMedia && page.teaserCaption
        ? { teaserCaption: page.teaserCaption }
        : {}),
      categoryIds: (page.categories ?? []).map(term => term.id),
      categories: (page.categories ?? []).map(term => ({
        ...term,
        href: listingPath ? `${listingPath}/category/${term.path ?? term.slug}` : null,
      })),
      tags: (page.tags ?? []).map(term => ({
        ...term,
        href: listingPath ? `${listingPath}/tag/${term.slug}` : null,
      })),
      seo: page.seo,
      bodyHtml: '',
      blocks,
      alternates: page.seo.alternates.map(alternate => ({ ...alternate, slug: '' })),
    },
    items: [],
    children: (page.children ?? []).filter((child): child is ManagedGroupItem => 'kind' in child),
    listing: 'blog',
    total: 0,
    page: 1,
    pages: 1,
  };
}
