import {
  type BlogAtomFeed,
  type BlogFeedResult,
  type serverBlogFeed,
} from '@basic/contexts/blog/api';
import { type NextFunction, type Request, type Response } from 'express';

import { blogFeed } from './blog-feed';

const FEED: BlogAtomFeed = {
  locale: 'de',
  href: 'https://public.invalid/de/blog/feed.xml',
  category: null,
  updatedAt: '1970-01-01T00:00:00+00:00',
  items: [],
};

async function run(
  url: string,
  result: BlogFeedResult = { status: 200, feed: FEED, publisher: 'Synthetic publisher' },
  method = 'GET',
): Promise<{
  headers: Record<string, string>;
  body: string;
  status: number;
  next: boolean;
  redirect: string | null;
  read: jest.Mock;
}> {
  const state = {
    headers: {} as Record<string, string>,
    body: '',
    status: 200,
    next: false,
    redirect: null as string | null,
  };
  const req = {
    path: url.split('?')[0],
    originalUrl: url,
    method,
    headers: { host: 'untrusted.invalid', cookie: 'synthetic-private-session' },
  } as unknown as Request;
  const res = {
    setHeader: (key: string, value: string) => {
      state.headers[key] = value;
    },
    status: (code: number) => {
      state.status = code;
      return res;
    },
    type: (value: string) => {
      state.headers['Content-Type'] = value;
      return res;
    },
    send: (body: string) => {
      state.body = body;
      return res;
    },
    set statusCode(code: number) {
      state.status = code;
    },
    end: () => {
      state.redirect = state.headers['Location'] ?? null;
    },
  } as unknown as Response;
  const read = jest.fn().mockResolvedValue(result);
  const next: NextFunction = () => {
    state.next = true;
  };

  await blogFeed(read as typeof serverBlogFeed)(req, res, next);

  return { ...state, read };
}

describe('blogFeed', () => {
  it.each(['GET', 'HEAD'])('redirects an old listing feed on %s', async method => {
    const result = await run(
      '/de/old/feed.xml',
      { status: 200, atom: '<feed/>', redirectPath: '/de/news/new/feed.xml' },
      method,
    );
    expect(result.status).toBe(301);
    expect(result.redirect).toBe('/de/news/new/feed.xml');
    expect(result.headers['Cache-Control']).toBe('private, no-store');
    expect(result.body).toBe('');
  });

  it.each([
    '//outside.invalid',
    'https://outside.invalid',
    '/de/\\outside',
    '/de/%2f/feed.xml',
    '/en/news/feed.xml',
    '/de/old/feed.xml',
    '/de/news/feed.xml\n',
  ])('refuses unsafe or looping feed target %s', async redirectPath => {
    const result = await run('/de/old/feed.xml', { status: 200, atom: '<feed/>', redirectPath });
    expect(result.status).toBe(503);
    expect(result.redirect).toBeNull();
  });

  it('serves the v4 listing feed at the existing public address with revalidation', async () => {
    const atom =
      '<feed xmlns="http://www.w3.org/2005/Atom"><id>https://public.invalid/api/feed</id></feed>';
    const result = await run('/de/journal/feed.xml', { status: 200, atom });
    expect(result.status).toBe(200);
    expect(result.body).toBe(atom);
    expect(result.headers['Cache-Control']).toBe('public, max-age=60, no-cache');
    expect(result.headers['ETag']).toMatch(/^"[a-f0-9]{64}"$/);
    expect(result.read).toHaveBeenCalledWith(process.env['SSR_API_BASE_URL'], 'de', 'journal');
  });

  it('serves anonymous localized Atom with configured-origin links and revalidation', async () => {
    const result = await run('/de/blog/feed.xml');

    expect(result.status).toBe(200);
    expect(result.headers['Content-Type']).toBe('application/atom+xml');
    expect(result.headers['Cache-Control']).toBe('public, max-age=60, no-cache');
    expect(result.headers['ETag']).toMatch(/^"[a-f0-9]{64}"$/);
    expect(result.body).toContain('https://public.invalid/de/blog/feed.xml');
    expect(result.body).not.toContain('untrusted.invalid');
    expect(result.body).not.toContain('synthetic-private-session');
    expect(result.body).toContain('Geschichten, Neuigkeiten und Anleitungen.');
    expect(result.read).toHaveBeenCalledWith(process.env['SSR_API_BASE_URL'], 'de', undefined);
  });

  it.each(['/xx/blog/feed.xml', '/de/blog/article', '/de/blog/feed.xml/extra'])(
    'leaves %s to routing',
    async url => {
      const result = await run(url);

      expect(result.next).toBe(true);
      expect(result.read).not.toHaveBeenCalled();
    },
  );

  it('leaves mutations alone and prepares the same representation for HEAD', async () => {
    expect((await run('/de/blog/feed.xml', undefined, 'POST')).next).toBe(true);
    expect((await run('/de/blog/feed.xml', undefined, 'HEAD')).headers['ETag']).toBe(
      (await run('/de/blog/feed.xml')).headers['ETag'],
    );
  });

  it.each([
    '?category=',
    '?category=a&category=b',
    '?category=../private',
    '?category=a%00b',
    `?category=${'a'.repeat(16385)}`,
  ])('rejects malformed category input %s before requesting data', async query => {
    const result = await run(`/de/blog/feed.xml${query}`);

    expect(result.status).toBe(404);
    expect(result.headers['Cache-Control']).toBe('private, no-store');
    expect(result.read).not.toHaveBeenCalled();
  });

  it.each([404, 503] as const)('keeps upstream status %s generic and uncached', async status => {
    const result = await run('/de/blog/feed.xml?category=parent/child', { status });

    expect(result.status).toBe(status);
    expect(result.headers['Cache-Control']).toBe('private, no-store');
    expect(result.read).toHaveBeenCalledWith(process.env['SSR_API_BASE_URL'], 'de', 'parent/child');
    expect(result.body).toBe(status === 404 ? 'Not Found' : 'Service Unavailable');
  });

  it('redirects a historical category directly to its live relative feed target', async () => {
    const result = await run('/de/blog/feed.xml?category=old', {
      status: 200,
      publisher: 'Synthetic',
      feed: {
        ...FEED,
        href: `${FEED.href}?category=parent%2Fnew`,
        category: {
          id: 'synthetic',
          name: 'New',
          href: '/de/blog/category/parent/new',
          redirectPath: '/de/blog/category/parent/new',
        },
      },
    });

    expect(result.status).toBe(301);
    expect(result.redirect).toBe('/de/blog/feed.xml?category=parent%2Fnew');
  });

  it('keeps a deleted feed Gone instead of reporting an upstream outage', async () => {
    const result = await run('/de/former/feed.xml', { status: 410 });
    expect(result.status).toBe(410);
    expect(result.headers['Cache-Control']).toBe('private, no-store');
  });

  it('does not expose unexpected upstream data when rendering fails', async () => {
    const result = await run('/de/blog/feed.xml', {
      status: 200,
      publisher: 'Synthetic',
      feed: {} as BlogAtomFeed,
    });

    expect(result.status).toBe(503);
    expect(result.body).toBe('Service Unavailable');
    expect(result.headers['Cache-Control']).toBe('private, no-store');
  });
});
