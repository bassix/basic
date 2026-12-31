import { type Locale } from '@basic/i18n';

/** One block as the public site gets it (R-32-50): the shape the public block renderer takes. */
export interface PreviewBlock {
  readonly id: string;
  readonly type: string;
  readonly variant?: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface PublicTeaserMedia {
  readonly alt: string;
  readonly variants: readonly {
    readonly url: string;
    readonly width: number;
    readonly height: number;
    readonly mime: string;
  }[];
}

export interface PublicPostTag {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly href: string | null;
}

export interface PageSummary {
  readonly id: string;
  readonly locale: Locale;
  readonly title: string;
  readonly slug: string;
  readonly excerpt: string;
  /** The content type: `post` is an article with a publication date, `page` an ordinary Page (issue 1424). */
  readonly kind: 'page' | 'post';
  readonly publishedAt: string | null;
  readonly teaserMediaId: string | null;
  readonly teaserMedia: PublicTeaserMedia | null;
  readonly categoryIds: readonly string[];
  readonly categories?: readonly {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly href?: string | null;
  }[];
  readonly tags?: readonly PublicPostTag[];
  readonly tagIds?: readonly string[];
  readonly seo: {
    /** An unavailable owned head image still suppresses the site's default share image. */
    readonly hasHeadImage?: boolean;
    readonly title: string;
    readonly description: string;
    readonly noindex: boolean;
    readonly nofollow: boolean;
  };
}

export interface PageDetail extends PageSummary {
  readonly teaserCaption?: string | null;
  readonly bodyHtml: string;
  /** The structured blocks of a Page (issue 936); `bodyHtml` stays next to them for one release. Absent on a post. */
  readonly blocks?: readonly PreviewBlock[];
  readonly alternates: readonly {
    readonly locale: Locale;
    readonly slug: string;
    readonly path: string;
  }[];
}
