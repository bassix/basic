import { serverBlogFeed } from './server-blog-feed';

describe('serverBlogFeed', () => {
  const original = globalThis.fetch;
  const fetchMock = jest.fn();
  const feed = { locale: 'de', href: 'https://public.invalid/de/blog/feed.xml', items: [] };

  beforeEach(() => {
    globalThis.fetch = fetchMock;
    fetchMock.mockReset();
  });
  afterEach(() => {
    globalThis.fetch = original;
  });

  it('requires the configured backend and never falls back to a request host', async () => {
    expect(await serverBlogFeed(undefined, 'de')).toEqual({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('encodes the subtree query and sends only anonymous uncached JSON requests to that backend', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(feed) })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ siteName: 'Synthetic publisher' }),
      });

    expect(await serverBlogFeed('http://backend/', 'de', 'eltern/kind')).toEqual({
      status: 200,
      feed,
      publisher: 'Synthetic publisher',
    });
    expect(fetchMock.mock.calls).toEqual([
      [
        'http://backend/api/blog/feed/de?category=eltern%2Fkind',
        expect.objectContaining({
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          redirect: 'error',
        }),
      ],
      ['http://backend/api/site', expect.any(Object)],
    ]);
  });

  it('starts both v3 reads before either resolves', async () => {
    let finishFeed: (value: unknown) => void = () => undefined;
    let finishSite: (value: unknown) => void = () => undefined;
    fetchMock
      .mockReturnValueOnce(new Promise(resolve => (finishFeed = resolve)))
      .mockReturnValueOnce(new Promise(resolve => (finishSite = resolve)));
    const result = serverBlogFeed('http://backend', 'de');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://backend/api/blog/feed/de',
      expect.any(Object),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'http://backend/api/site', expect.any(Object));
    finishFeed({ ok: true, json: () => Promise.resolve(feed) });
    finishSite({ ok: true, json: () => Promise.resolve({ siteName: 'Synthetic' }) });
    expect(await result).toEqual({ status: 200, feed, publisher: 'Synthetic' });
  });

  it('passes a former listing response to the website without following redirects', async () => {
    fetchMock
      .mockResolvedValueOnce({ status: 404 })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ contentModel: 'v4' }) })
      .mockResolvedValueOnce({
        ok: true,
        headers: {
          get: (name: string) => (name === 'Content-Location' ? '/de/new/feed.xml' : null),
        },
        text: () => Promise.resolve('<feed/>'),
      });
    expect(await serverBlogFeed('http://backend', 'de', 'old')).toEqual({
      status: 200,
      atom: '<feed/>',
      redirectPath: '/de/new/feed.xml',
    });
  });

  it('reads v4 Atom from the neutral API using the listing address', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ contentModel: 'v4' }),
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      text: () => Promise.resolve('<feed>v4</feed>'),
    });
    expect(await serverBlogFeed('http://backend', 'de', 'journal/nested')).toEqual({
      status: 200,
      atom: '<feed>v4</feed>',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      'http://backend/api/feed?locale=de&listing=journal%2Fnested',
      expect.any(Object),
    );
  });

  it.each([404, 410, 500])('keeps feed status %s distinct from an outage', async status => {
    fetchMock.mockResolvedValueOnce({ ok: false, status });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ siteName: 'Synthetic' }),
    });
    expect(await serverBlogFeed('http://backend', 'de', 'missing')).toEqual({
      status: status === 500 ? 503 : status,
    });
  });

  it.each([200, 404, 410, 500])(
    'keeps v3 feed status %s when the site read fails',
    async status => {
      fetchMock.mockResolvedValueOnce({ ok: status === 200, status });
      fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
      expect(await serverBlogFeed('http://backend', 'de')).toEqual({
        status: status === 404 || status === 410 ? status : 503,
      });
    },
  );

  it('fails closed on an upstream exception', async () => {
    fetchMock.mockRejectedValue(new Error('synthetic upstream failure'));
    expect(await serverBlogFeed('http://backend', 'de')).toEqual({ status: 503 });
  });
});
