import { contentPageView, type PublishedContentPage } from './content-pages';

describe('published v4 page adapter', () => {
  it.each(['page', 'post'] as const)(
    'forwards a former %s address to the shared SSR redirect resolver',
    type => {
      const view = contentPageView({
        id: 'old',
        type,
        locale: 'en',
        path: 'old',
        href: '/en/old',
        title: '',
        excerpt: '',
        redirectTo: '/en/current',
        seo: {
          title: '',
          description: '',
          noindex: true,
          nofollow: true,
          canonicalPath: '/en/current',
          alternates: [],
        },
        breadcrumbs: [],
        teaserMedia: null,
        publishedAt: null,
        contents: [],
      });
      expect(view.redirectTo).toBe('/en/current');
    },
  );
  it('keeps both contents and their blocks in order in the existing page frame', () => {
    const page: PublishedContentPage = {
      id: 'page',
      type: 'page',
      locale: 'en',
      path: '',
      href: '/en',
      title: 'Home',
      excerpt: 'Published introduction',
      seo: {
        title: 'Published SEO',
        description: '',
        noindex: false,
        nofollow: false,
        canonicalPath: '/en',
        alternates: [{ locale: 'de', path: '/de' }],
      },
      breadcrumbs: [
        { name: 'About us', path: '/en/about' },
        { name: 'Home', path: '/en' },
      ],
      children: [
        {
          id: 'child',
          kind: 'page',
          title: 'Child',
          teaser: 'Summary',
          path: '/en/child',
          teaserMedia: null,
        },
      ],
      teaserMedia: null,
      publishedAt: null,
      contents: [
        {
          id: 'first',
          zone: 'main',
          blocks: [{ id: 'a', type: 'text', fields: { body: { html: '<p>First</p>' } } }],
        },
        {
          id: 'shared',
          zone: 'main',
          blocks: [{ id: 'b', type: 'text', fields: { body: { html: '<p>Second</p>' } } }],
        },
      ],
    };
    const view = contentPageView(page);

    const originalDetail =
      '{"id":"page","locale":"en","title":"Home","slug":"","excerpt":"Published introduction",' +
      '"kind":"page","publishedAt":null,"teaserMediaId":null,"teaserMedia":null,"categoryIds":[],' +
      '"categories":[],"tags":[],"seo":{"title":"Published SEO","description":"","noindex":false,' +
      '"nofollow":false,"canonicalPath":"/en","alternates":[{"locale":"de","path":"/de"}]},' +
      '"bodyHtml":"","blocks":[{"id":"a","type":"text","fields":{"body":{"html":"<p>First</p>"}}},' +
      '{"id":"b","type":"text","fields":{"body":{"html":"<p>Second</p>"}}}],' +
      '"alternates":[{"locale":"de","path":"/de","slug":""}]}';
    expect(JSON.stringify(view.content)).toBe(originalDetail);
    expect(view.content?.blocks?.map(block => block.id)).toEqual(['a', 'b']);
    expect(view.content?.title).toBe('Home');
    expect(view.content?.publishedAt).toBeNull();
    expect(view.breadcrumbs).toEqual(page.breadcrumbs);
    expect(view.children).toEqual(page.children);
    expect(view.alternates).toEqual([{ locale: 'de', path: '/de' }]);
    expect(view.href).toBe('/en');
    const post = contentPageView({
      ...page,
      type: 'post',
      teaserMedia: { alt: 'Coast', variants: [] },
      teaserCaption: 'Evening tide',
      breadcrumb: [{ name: 'Guides', href: '/en/journal/category/guides' }],
      path: 'journal/article',
      listingPath: '/en/journal',
      href: '/en/journal/article',
      publishedAt: '2026-11-28T12:00:00Z',
      tags: [{ id: 'testing', name: 'Testing', slug: 'testing' }],
      categories: [{ id: 'guides', name: 'Guides', slug: 'guides' }],
      breadcrumbs: [
        { name: 'Journal', path: '/en/journal' },
        { name: 'Article', path: '/en/journal/article' },
      ],
    });
    const unlisted = contentPageView({
      ...page,
      type: 'post',
      path: 'journal/article',
      href: '/en/journal/article',
      listingPath: null,
      tags: [{ id: 'testing', name: 'Testing', slug: 'testing' }],
    });
    expect(unlisted.content?.tags).toEqual([
      { id: 'testing', name: 'Testing', slug: 'testing', href: null },
    ]);
    expect(post.content?.teaserCaption).toBe('Evening tide');
    expect(post.parentName).toBe('Journal');
    expect(post.breadcrumbs).toEqual([
      { name: 'Journal', path: '/en/journal' },
      { name: 'Guides', path: '/en/journal/category/guides' },
      { name: 'Article', path: '/en/journal/article' },
    ]);
    expect(post.content).toMatchObject({
      kind: 'post',
      publishedAt: '2026-11-28T12:00:00Z',
      categoryIds: ['guides'],
      tags: [{ href: '/en/journal/tag/testing' }],
    });
  });
  it.each(['overview', 'redirect_first_child'] as const)(
    'preserves v4 group mode %s and the server pagination contract',
    mode => {
      const child = {
        id: 'child',
        kind: 'page' as const,
        title: 'Child',
        teaser: '',
        path: '/en/group/child',
        teaserMedia: null,
      };
      const view = contentPageView({
        id: 'group',
        type: 'group',
        locale: 'en',
        path: 'group',
        href: '/en/group',
        title: 'Group',
        excerpt: '',
        teaserMedia: null,
        publishedAt: null,
        breadcrumbs: [],
        contents: [],
        seo: {
          title: 'Group',
          description: '',
          noindex: false,
          nofollow: false,
          canonicalPath: '/en/group',
          alternates: [{ locale: 'en', path: '/en/group' }],
        },
        mode,
        depth: 'all_levels',
        redirectTo: mode === 'overview' ? null : child.path,
        children: [child],
        total: 45,
        page: 2,
        pages: 3,
      });
      expect(view).toMatchObject({
        contentModel: 'v4',
        kind: 'group',
        content: null,
        items: [child],
        mode,
        depth: 'all_levels',
        total: 45,
        page: 2,
        pages: 3,
        redirectTo: mode === 'overview' ? null : child.path,
      });
    },
  );
});
