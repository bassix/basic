import { expect } from '@playwright/test';

/** The part of `GET /api/site` that decides which tiles the copied start page has. */
export interface HomeSite {
  readonly blog?: { readonly paths?: Readonly<Record<string, string>> } | null;
}

/** The targets of the tiles in English, in order: the Blog only where the site names its address (issue 2710). */
export function homeTiles(site: HomeSite): string[] {
  const blog = site.blog?.paths?.['en'];

  return [...(blog === undefined ? [] : [blog]), '/en/contact', '/admin/login?lang=en'];
}

// Shared with the generated Acme build's site check. The response is evidence, never the selector.
export function expectHomeContent(
  html: string,
  presentation: boolean,
  model: string | undefined,
  site: HomeSite,
): 'presentation' | 'copied' | 'managed' {
  if (model !== undefined && model !== 'v3' && model !== 'v4') {
    throw new Error('E2E_CONTENT_MODEL must be v3 or v4 when set');
  }

  if (!presentation) {
    expect(html).not.toContain('<bx-starter-start-page');
    if (model === 'v4') {
      expect(html).toContain('<bx-managed-page');
      expect(html).not.toContain('<bx-start-page');
      expect(html).toContain('<p>Welcome to our website.</p>');
      expect(html.match(/<bx-tile[\s>]/g)).toBeNull();
      return 'managed';
    }

    expect(html).toContain('<bx-start-page');
    expect(html.match(/<bx-content-section\b/g)).toHaveLength(3);
    const expected = homeTiles(site);
    expect(html.match(/<bx-tile[\s>]/g)).toHaveLength(expected.length);
    const tiles = html.match(/<bx-tile[\s>][\s\S]*?<\/bx-tile>/g) ?? [];
    expect(tiles.map(tile => /<a\b[^>]*href="([^"]+)"/.exec(tile)?.[1])).toEqual(expected);
    return 'copied';
  }

  expect(html.match(/<bx-content-section\b/g)).toHaveLength(3);
  // the start page of the plain starter is its presentation page: no tiles, the sign-in action and the jump to the
  // picture in the language of the page (#1998)
  expect(html).toContain('<bx-starter-start-page');
  expect(html.match(/<bx-tile[\s>]/g)).toBeNull();
  expect(
    html.match(/<a\b[^>]*class="action[^"]*"[^>]*href="\/admin\/login\?lang=en"/g),
  ).toHaveLength(2);
  expect(html).toMatch(/<a\b[^>]*class="action secondary"[^>]*href="\/en#how-it-fits"/);
  return 'presentation';
}
