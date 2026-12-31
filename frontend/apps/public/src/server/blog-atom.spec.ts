import { type BlogAtomFeed } from '@basic/contexts/blog/api';

import { blogAtom } from './blog-atom';

const FEED: BlogAtomFeed = {
  locale: 'de',
  href: 'https://public.invalid/de/blog/feed.xml',
  category: null,
  updatedAt: '2026-11-07T10:00:10+00:00',
  items: [
    {
      id: 'urn:uuid:019a0000-0000-7000-8000-000000000001',
      url: 'https://public.invalid/de/blog/article',
      title: 'Title <&> "quoted"',
      summary: '<script>synthetic</script> & text\u0000\u0001😀',
      publishedAt: '2026-11-07T10:00:10+00:00',
      updatedAt: '2026-11-07T10:00:00+00:00',
    },
  ],
};
const TEXTS = { title: 'Blog', description: 'Synthetic description', publisher: 'Synthetic & Co' };

function parse(feed: BlogAtomFeed = FEED): Document {
  const document = new DOMParser().parseFromString(blogAtom(feed, TEXTS), 'application/xml');

  expect(document.querySelector('parsererror')).toBeNull();
  expect(document.documentElement.namespaceURI).toBe('http://www.w3.org/2005/Atom');

  return document;
}

describe('blogAtom', () => {
  it('accepts the real API projection where null category fields are omitted', () => {
    const { category: _category, ...wire } = FEED;

    expect(parse(wire).querySelector('id')?.textContent).toBe(FEED.href);
  });

  it('emits parseable Atom with safe plain-text summaries and explicit public fields', () => {
    const document = parse({ ...FEED, ...{ internalEmail: 'canary-private@example.invalid' } });

    expect(document.documentElement.getAttribute('xml:lang')).toBe('de');
    expect(document.querySelector('entry title')?.textContent).toBe('Title <&> "quoted"');
    expect(document.querySelector('summary')?.getAttribute('type')).toBe('text');
    expect(document.querySelector('summary')?.textContent).toBe(
      '<script>synthetic</script> & text😀',
    );
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('author name')?.textContent).toBe('Synthetic & Co');
    expect(document.documentElement.outerHTML).not.toContain('canary-private');
    expect(document.querySelector('entry link')?.getAttribute('href')).toBe(FEED.items[0]?.url);
    expect(document.querySelector('link[rel="self"]')?.getAttribute('href')).toBe(FEED.href);
  });

  it('uses persisted dates and clamps the first public revision to scheduled publication', () => {
    const document = parse();

    expect(document.querySelector('entry published')?.textContent).toBe(FEED.items[0]?.publishedAt);
    expect(document.querySelector('entry updated')?.textContent).toBe(FEED.items[0]?.publishedAt);
    expect(document.documentElement.querySelector(':scope > updated')?.textContent).toBe(
      FEED.updatedAt,
    );
  });

  it('keeps category and entry identities through category and post slug changes', () => {
    const category = {
      id: '019a0000-0000-7000-8000-000000000002',
      name: 'Parent & child',
      href: '/de/blog/category/parent/child',
      redirectPath: null,
    };
    const before = parse({ ...FEED, category, href: `${FEED.href}?category=parent%2Fchild` });
    const after = parse({
      ...FEED,
      category: { ...category, name: 'Renamed', href: '/de/blog/category/renamed' },
      href: `${FEED.href}?category=renamed`,
      items: FEED.items.map(item => ({ ...item, url: 'https://public.invalid/de/blog/renamed' })),
    });

    expect(after.querySelector('id')?.textContent).toBe(before.querySelector('id')?.textContent);
    expect(after.querySelector('entry id')?.textContent).toBe(
      before.querySelector('entry id')?.textContent,
    );
    expect(before.querySelector('title')?.textContent).toBe('Blog: Parent & child');
    expect(after.querySelector('link[rel="alternate"]')?.getAttribute('href')).toBe(
      'https://public.invalid/de/blog/category/renamed',
    );
  });

  it('renders an empty feed without inventing request-time revisions or an author profile', () => {
    const xml = blogAtom(
      { ...FEED, items: [], updatedAt: '1970-01-01T00:00:00+00:00' },
      { ...TEXTS, publisher: '' },
    );
    const document = new DOMParser().parseFromString(xml, 'application/xml');

    expect(document.querySelector('entry')).toBeNull();
    expect(document.querySelector('updated')?.textContent).toBe('1970-01-01T00:00:00+00:00');
    expect(document.querySelector('author name')?.textContent).toBe('Blog');
  });
});
