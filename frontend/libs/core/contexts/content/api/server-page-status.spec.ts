import { serverBlogMissing } from './server-page-status';

describe('serverBlogMissing', () => {
  const original = globalThis.fetch;
  const read = jest.fn();
  beforeEach(() => {
    globalThis.fetch = read;
    read.mockReset();
  });
  afterEach(() => {
    globalThis.fetch = original;
  });

  it.each([200, 404, 410, 503])('uses only a definite missing response (%s)', async status => {
    read.mockResolvedValue({ status });
    expect(await serverBlogMissing('http://backend.invalid/', 'de')).toBe(
      status === 404 || status === 410,
    );
    expect(read).toHaveBeenCalledWith(
      'http://backend.invalid/api/pages/de/blog',
      expect.objectContaining({
        headers: { Accept: 'application/json' },
        redirect: 'error',
        cache: 'no-store',
      }),
    );
  });

  it('keeps the existing redirect on an unavailable backend', async () => {
    read.mockRejectedValue(new Error('offline'));
    expect(await serverBlogMissing('http://backend.invalid', 'en')).toBe(false);
    expect(await serverBlogMissing(undefined, 'en')).toBe(false);
  });
});
