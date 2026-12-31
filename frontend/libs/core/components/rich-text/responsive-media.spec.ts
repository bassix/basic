import { responsiveMediaAttribute } from './responsive-media';

describe('opt-in responsive blog image policy', () => {
  it('retains generated relative/HTTPS width candidates and the server sizes', () => {
    for (const tag of ['img', 'source']) {
      expect(
        responsiveMediaAttribute(
          tag,
          'srcset',
          '/media/asset/480.webp 480w, https://example.org/media/asset/960.webp 960w',
        ),
      ).toBe(true);
      expect(responsiveMediaAttribute(tag, 'sizes', '(min-width: 48rem) 22.5rem, 100vw')).toBe(
        true,
      );
      expect(responsiveMediaAttribute(tag, 'sizes', '(min-width: 48rem) 45rem, 100vw')).toBe(true);
      expect(responsiveMediaAttribute(tag, 'sizes', 'auto, (min-width: 48rem) 45rem, 100vw')).toBe(
        true,
      );
      expect(
        responsiveMediaAttribute(tag, 'sizes', 'auto, (min-width: 48rem) 22.5rem, 100vw'),
      ).toBe(true);
    }
  });

  it.each([
    'javascript:alert(1) 480w',
    'data:image/svg+xml,test 480w',
    'http://example.org/image.webp 480w',
    '/media/image.webp 0w',
    '/media/image.webp 2x',
    '/media/image.webp 480w, javascript:alert(1) 960w',
    '',
    Array.from({ length: 33 }, () => '/media/image.webp 480w').join(', '),
  ])('refuses the complete unsafe or malformed candidate list: %s', value => {
    expect(responsiveMediaAttribute('source', 'srcset', value)).toBe(false);
  });

  it('does not expand to script MIME, arbitrary sizes, eager loads or unrelated attributes', () => {
    expect(responsiveMediaAttribute('source', 'type', 'image/webp')).toBe(true);
    expect(responsiveMediaAttribute('source', 'type', 'text/html')).toBe(false);
    expect(responsiveMediaAttribute('img', 'sizes', 'url(https://example.org)')).toBe(false);
    expect(responsiveMediaAttribute('img', 'sizes', 'auto, url(https://example.org)')).toBe(false);
    expect(responsiveMediaAttribute('img', 'loading', 'lazy')).toBe(true);
    expect(responsiveMediaAttribute('img', 'loading', 'eager')).toBe(false);
    expect(responsiveMediaAttribute('img', 'decoding', 'async')).toBe(true);
    expect(responsiveMediaAttribute('img', 'decoding', 'sync')).toBe(false);
    expect(responsiveMediaAttribute('img', 'onerror', 'alert(1)')).toBeUndefined();
    expect(responsiveMediaAttribute('source', 'src', '/media/file')).toBeUndefined();
    expect(responsiveMediaAttribute('a', 'srcset', '/media/file 480w')).toBeUndefined();
  });
});
