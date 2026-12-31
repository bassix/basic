import { type Locale } from '@basic/i18n';

/** Positive public projection consumed only by the website's Atom renderer. */
export interface BlogAtomFeed {
  readonly locale: Locale;
  readonly href: string;
  readonly category?: {
    readonly id: string;
    readonly name: string;
    readonly href: string;
    readonly redirectPath?: string | null;
  } | null;
  readonly updatedAt: string;
  readonly items: readonly {
    readonly id: string;
    readonly url: string;
    readonly title: string;
    readonly summary: string;
    readonly publishedAt: string;
    readonly updatedAt: string;
  }[];
}

interface FeedAvailable {
  readonly status: 200;
  readonly feed: BlogAtomFeed;
  readonly publisher: string;
}

interface FeedUnavailable {
  readonly status: 404 | 410 | 503;
}

export type BlogFeedResult =
  | FeedAvailable
  | FeedUnavailable
  | { readonly status: 200; readonly atom: string; readonly redirectPath?: string };

/** No visitor headers or request-origin fallback; publication visibility is checked on every request. */
export async function serverBlogFeed(
  base: string | undefined,
  locale: Locale,
  category?: string,
): Promise<BlogFeedResult> {
  if (!base) return { status: 503 };

  const options: RequestInit = {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  };
  const query = category === undefined ? '' : `?${new URLSearchParams({ category })}`;
  const origin = base.replace(/\/+$/, '');

  try {
    const [legacy, site] = await Promise.all([
      fetch(`${origin}/api/blog/feed/${locale}${query}`, options),
      fetch(`${origin}/api/site`, options),
    ]);
    const brand = site.ok
      ? ((await site.json().catch(() => null)) as {
          readonly siteName?: unknown;
          readonly contentModel?: string;
        } | null)
      : null;
    const v4 = brand?.contentModel === 'v4';
    const response = v4
      ? await fetch(
          `${origin}/api/feed?${new URLSearchParams({ locale, listing: category ?? 'blog' })}`,
          options,
        )
      : legacy;

    if (response.status === 404 || response.status === 410) return { status: response.status };
    if (!response.ok || !brand) return { status: 503 };
    if (v4) {
      const redirectPath = response.headers.get('Content-Location');
      return {
        status: 200,
        atom: await response.text(),
        ...(redirectPath === null ? {} : { redirectPath }),
      };
    }

    const feed = (await response.json()) as BlogAtomFeed;

    return {
      status: 200,
      feed,
      publisher: typeof brand.siteName === 'string' ? brand.siteName : '',
    };
  } catch {
    return { status: 503 };
  }
}
