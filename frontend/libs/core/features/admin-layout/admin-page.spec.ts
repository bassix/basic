import { type ActivatedRouteSnapshot } from '@angular/router';

import { type AdminModuleDescriptor, STARTER_ADMIN_MODULES } from './admin-modules';
import { adminPage, crumbsOf, currentOf, hiddenChapters, navigationOf } from './admin-page';

const everything = (): boolean => true;
const homes = navigationOf(STARTER_ADMIN_MODULES, everything, everything, false);
const at = (
  url: string,
  facts: Record<string, string> = {},
): [string | undefined, string | undefined] => {
  const { home, entry } = currentOf(homes, url, facts);

  return [home?.id, entry?.title];
};

it('hides disabled and forbidden chapters independently of the containing home', () => {
  const visible = navigationOf(
    STARTER_ADMIN_MODULES,
    permission => permission === undefined || permission === 'blog.read',
    module => module !== 'blog',
  );
  const hidden = hiddenChapters(STARTER_ADMIN_MODULES, visible, everything);
  expect(hidden).toContain('customer-area');
  expect(hidden).toContain('blog');
  expect(hidden).toContain('newsletter');
  expect(hidden).not.toContain('content');
  expect(hiddenChapters(STARTER_ADMIN_MODULES, homes, everything)).not.toContain('blog');
});

describe('currentOf', () => {
  it('tells the Segments query apart from the Subscribers and Lists addresses', () => {
    expect(at('/newsletter/subscribers')).toEqual(['newsletter', 'admin.nav.subscribers']);
    expect(at('/newsletter/lists')).toEqual(['newsletter', 'admin.nav.newsletterLists']);
    expect(at('/newsletter/subscribers?view=segments')).toEqual([
      'newsletter',
      'admin.nav.newsletterSegments',
    ]);
    expect(at('/content/posts')).toEqual(['content', 'admin.nav.posts']);
  });

  it('selects the entry of the longest address that is the address or above it', () => {
    expect(at('/settings/website')).toEqual(['settings', 'admin.settings.area.website']);
    expect(at('/contact/requests/42')).toEqual(['contact', 'admin.nav.contact']);
    expect(at('/')).toEqual(['dashboard', 'admin.nav.dashboard']);
  });

  it('lets the entry of the longest address win over an entry whose address is a prefix of it', () => {
    const nested: AdminModuleDescriptor = {
      id: 'nested',
      label: 'nested',
      icon: 'mail',
      slot: 'work',
      order: 10,
      entries: [
        { title: 'outer', route: '/area' },
        { title: 'inner', route: '/area/inner' },
        { title: 'inner filtered', route: '/area/inner', query: { view: 'x' } },
      ],
    };
    const current = (url: string): string | undefined =>
      currentOf(navigationOf([nested], everything, everything), url).entry?.title;

    expect(current('/area')).toBe('outer');
    expect(current('/area/inner')).toBe('inner');
    expect(current('/area/inner/42')).toBe('inner');
    // the entry that names more parameters wins when the address has them
    expect(current('/area/inner?view=x')).toBe('inner filtered');
  });

  it('selects the home alone below an address that needs a parameter, and for an unfiltered list', () => {
    expect(at('/content')).toEqual(['content', undefined]);
    expect(at('/content/new')).toEqual(['content', undefined]);
    expect(at('/somewhere/else')).toEqual([undefined, undefined]);
  });

  it('selects the entry a further address of the descriptor belongs to', () => {
    expect(at('/content/tags')).toEqual(['content', 'admin.nav.posts']);
    expect(at('/content/categories')).toEqual(['content', 'admin.nav.posts']);
  });

  it('selects the entry of the kind of an item: by the query, by what the editor knows, else the home', () => {
    expect(at('/content/new?kind=post')).toEqual(['content', 'admin.nav.posts']);
    expect(at('/content/new?kind=page')).toEqual(['content', 'admin.nav.pages']);
    expect(at('/content/42', { kind: 'post' })).toEqual(['content', 'admin.nav.posts']);
    expect(at('/content/42', { kind: 'page' })).toEqual(['content', 'admin.nav.pages']);
    // before the item has loaded its kind is unknown: the home, never a wrong entry
    expect(at('/content/42')).toEqual(['content', undefined]);
  });
});

describe('navigationOf', () => {
  it('lists the work slot before the foot slot, each by order', () => {
    const slots = homes.map(home => home.slot);

    expect(slots).toEqual([...slots].sort((a, b) => Number(a === 'foot') - Number(b === 'foot')));
  });

  it('shows an entry only with its permission, in its content model and while its module is on', () => {
    const titles = (can: string[], modules: string[], v4: boolean): string[] =>
      navigationOf(
        STARTER_ADMIN_MODULES,
        permission => permission === undefined || can.includes(permission),
        module => module === undefined || modules.includes(module),
        v4,
      ).flatMap(home => home.entries.map(entry => entry.title));

    expect(titles(['blog.read'], [], false)).toEqual(['admin.nav.pages']);
    expect(titles(['blog.read'], ['blog'], false)).toEqual(['admin.nav.pages', 'admin.nav.posts']);
    expect(titles(['page.read', 'blog.read'], [], true)).toEqual(['admin.nav.pages']);
    expect(titles(['page.read'], [], false)).toEqual([]);
  });

  it('orders the settings entry of a home last, whatever its place in the descriptor', () => {
    const home: AdminModuleDescriptor = {
      id: 'sample',
      label: 'sample.label',
      icon: 'dashboard',
      slot: 'work',
      order: 1,
      entries: [
        { title: 'sample.settings', route: '/sample/settings', settings: true },
        { title: 'sample.first', route: '/sample/first' },
        { title: 'sample.second', route: '/sample/second' },
      ],
    };
    const [shown] = navigationOf([home], everything, everything);

    expect(shown?.entries.map(entry => entry.title)).toEqual([
      'sample.first',
      'sample.second',
      'sample.settings',
    ]);
  });

  it('refuses a home with both entries and a page, or with neither, at compile time', () => {
    const base = { id: 'x', label: 'x', icon: 'dashboard', slot: 'work', order: 1 } as const;
    const entry = { title: 'x', route: '/x' };
    const valid: AdminModuleDescriptor[] = [
      { ...base, entries: [entry] },
      { ...base, opens: entry },
    ];
    // @ts-expect-error both entries and a page: one of them would be dropped silently
    const both: AdminModuleDescriptor = { ...base, entries: [entry], opens: entry };
    // @ts-expect-error neither: the home would disappear
    const neither: AdminModuleDescriptor = { ...base };
    // @ts-expect-error entries must not be empty
    const empty: AdminModuleDescriptor = { ...base, entries: [] };

    expect([valid.length, both.id, neither.id, empty.id]).toEqual([2, 'x', 'x', 'x']);
  });
});

describe('crumbsOf', () => {
  /** A chain of routes, each with the address segment and the title it declares, as the router state holds it. */
  const chain = (...steps: [string, string][]): ActivatedRouteSnapshot => {
    const nodes: Record<string, unknown>[] = steps.map(([path, title]) => ({
      routeConfig: { path, data: adminPage({ title, layout: 'workspace' }) },
      url: path === '' ? [] : path.split('/').map(segment => ({ path: segment })),
      pathFromRoot: [],
      firstChild: null,
    }));
    nodes.forEach((node, index) => {
      node['pathFromRoot'] = nodes.slice(0, index + 1);
      node['firstChild'] = nodes[index + 1] ?? null;
    });

    return { routeConfig: null, firstChild: nodes[0] ?? null } as unknown as ActivatedRouteSnapshot;
  };
  const v4 = navigationOf(STARTER_ADMIN_MODULES, everything, everything, true);

  it('gives the editor of a Page, a route of its own beside the list, the steps home and entry', () => {
    const current = currentOf(v4, '/content/pages/42');
    const root = chain(['content/pages/:id', 'admin.pages.editor.edit']);

    expect(crumbsOf(root, undefined, current).map(crumb => crumb.title)).toEqual([
      'admin.moduleNames.pages',
      'admin.nav.pages',
      'admin.pages.editor.edit',
    ]);
  });

  it.each([
    ['customers', 'admin.moduleSettings.customers'],
    ['statistics', 'admin.moduleSettings.statistics'],
  ])('keeps the full %s settings heading with a short sidebar label', (module, title) => {
    const path = module + '/settings';
    const current = currentOf(v4, '/' + path);
    expect(current.entry?.title).toBe('admin.nav.settings');
    expect(crumbsOf(chain([path, title]), undefined, current).at(-1)?.title).toBe(title);
  });

  it('adds no step to a page that no entry claims', () => {
    const root = chain(['content/new', 'admin.pages.editor.create']);

    expect(
      crumbsOf(root, undefined, currentOf(v4, '/content/new')).map(crumb => crumb.title),
    ).toEqual(['admin.pages.editor.create']);
  });
});

it('marks a v4 post in the page editor and hides Posts when Blog is off', () => {
  const sidebar = (blog: boolean) =>
    navigationOf(STARTER_ADMIN_MODULES, everything, id => id !== 'blog' || blog, true);
  expect(currentOf(sidebar(true), '/content/pages/42', { editorType: 'post' }).entry?.title).toBe(
    'admin.nav.posts',
  );
  expect(currentOf(sidebar(false), '/content/posts').entry).toBeUndefined();
});
