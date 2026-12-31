import { type PublicNavigationEntry } from '@basic/api';

import { navigationLinks } from './navigation-links';

const row = (change: Partial<PublicNavigationEntry> = {}): PublicNavigationEntry => ({
  labels: { en: 'Blog', de: 'News' },
  path: 'blog',
  paths: null,
  external: false,
  newTab: false,
  children: [],
  ...change,
});

describe('operator navigation targets', () => {
  it('keeps a content-set overview address as its footer key when the default language is absent', () => {
    expect(
      navigationLinks([row({ path: '', paths: { de: '/de/news' } })], 'de', 'en', '/de')[0],
    ).toMatchObject({ key: 'news', href: '/de/news' });
  });
  it('keeps Contact active on its thanks page while Home and managed listings remain exact', () => {
    const items = navigationLinks(
      [row({ path: '' }), row({ path: 'contact' }), row({ paths: { en: '/en/contact' } })],
      'en',
      'en',
      '/en/contact/thanks',
    );
    expect(items.map(item => item.current)).toEqual([false, true, false]);
  });
  it('prefers the exact managed child over a literal section alias elsewhere in the menu', () => {
    const items = navigationLinks(
      [
        row({ path: '/en/news' }),
        row({ paths: { en: '/en/blog' } }),
        row({ paths: { en: '/en/news/top-news' } }),
      ],
      'en',
      'en',
      '/en/news/top-news',
    );
    expect(items.map(item => item.current)).toEqual([false, false, true]);
  });
  it('localizes internal pages and preserves query and fragment', () => {
    expect(
      navigationLinks(
        [row({ path: '/en/contact?topic=a%26b#form' })],
        'de',
        'en',
        '/de/kontakt',
      )[0],
    ).toMatchObject({ href: '/de/kontakt?topic=a%26b#form', label: 'News', current: true });
    expect(
      navigationLinks([row({ path: 'privacy' })], 'fr', 'de', '/fr/confidentialite')[0],
    ).toMatchObject({ href: '/fr/confidentialite', label: 'News', current: true });
  });
  it('uses translated category paths and does not invent a missing translation', () => {
    const category = row({ paths: { de: '/de/blog/category/thema' } });
    expect(navigationLinks([category], 'en', 'en', '/en')).toEqual([]);
    expect(navigationLinks([category], 'de', 'en', '/de/blog/category/thema')[0]?.href).toBe(
      '/de/blog/category/thema',
    );
  });
  it('keys an entry by its default-language path without the language prefix', () => {
    const page = row({ paths: { en: '/en/about/team', de: '/de/ueber-uns/team' } });

    expect(navigationLinks([page], 'de', 'en', '/de')[0]?.key).toBe('about/team');
    expect(
      navigationLinks([row({ path: 'https://example.org', external: true })], 'en', 'en', '/en')[0]
        ?.key,
    ).toBeUndefined();
  });
  it('keeps external addresses and marks only the most specific linked item current', () => {
    const [blog, external] = navigationLinks(
      [
        row({ children: [row({ paths: { de: '/de/blog/category/thema' } })] }),
        row({ path: 'https://example.org/news?q=1', external: true, newTab: true }),
      ],
      'de',
      'en',
      '/de/blog/category/thema',
    );
    expect(blog?.current).toBe(false);
    expect(blog?.children?.[0]?.current).toBe(true);
    expect(external).toMatchObject({
      href: 'https://example.org/news?q=1',
      external: true,
      newTab: true,
      current: false,
    });
  });
  it('keeps an intentionally empty menu empty', () => {
    expect(navigationLinks([], 'de', 'en', '/de')).toEqual([]);
  });
  it('drops a Group without a published child', () => {
    const result = navigationLinks(
      [
        row({ labels: { de: 'Leer' }, group: true, path: '', children: [] }),
        row({ paths: { de: '/de/blog' } }),
      ],
      'de',
      'en',
      '/de',
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.href).toBe('/de/blog');
  });
  it('links a Group that uses its name in the address in the languages it is named in', () => {
    const child = row({ labels: { de: 'Top News' }, paths: { de: '/de/news/top-news' } });
    const result = navigationLinks(
      [
        row({
          labels: { de: 'Redaktion' },
          group: true,
          paths: { de: '/de/news' },
          children: [child],
        }),
        row({
          labels: { de: 'Team', en: 'Team' },
          group: true,
          paths: { en: '/en/team' },
          children: [child],
        }),
      ],
      'de',
      'en',
      '/de/news',
    );
    expect(result[0]).toMatchObject({
      group: false,
      href: '/de/news',
      linkParent: true,
      current: true,
    });
    // named only in English: in German it stays a toggle without a page
    expect(result[1]).toMatchObject({ group: true, href: '', linkParent: false, current: false });
  });
  it('keeps Groups URL-less and assigns an intentional duplicate destination once per menu', () => {
    const destination = row({ labels: { de: 'Top News' }, paths: { de: '/de/news/top-news' } });
    const result = navigationLinks(
      [
        row({ labels: { de: 'Redaktion' }, group: true, path: '', children: [destination] }),
        destination,
        row({ paths: { de: '/de/blog' } }),
      ],
      'de',
      'en',
      '/de/news/top-news',
    );
    expect(result[0]).toMatchObject({ group: true, href: '', current: false });
    expect(result[0]?.children?.[0]).toMatchObject({ href: '/de/news/top-news', current: true });
    expect(result[1]?.current).toBe(false);
    expect(result[2]?.current).toBe(false);
    expect(navigationLinks([destination], 'de', 'en', '/de/news/top-news')[0]?.current).toBe(true);
  });
});
