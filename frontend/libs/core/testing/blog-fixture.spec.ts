import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type APIRequestContext, type APIResponse } from '@playwright/test';

import { finishMediaPhase, mediaTest, test } from '../../../e2e/helpers/blog-fixture';
import { CreationJournal } from '../../../e2e/helpers/creation-journal';
import { blogListing, headerListing, showBlog } from '../../../e2e/helpers/managed-pages';
import { type AdminNavigation } from '../contexts/content/api/navigation';

jest.mock('@playwright/test', () => ({ expect: (value: unknown) => expect(value) }));
jest.mock('../../../e2e/helpers/browser', () => ({
  test: {
    extend(fixtures: object) {
      return { ...this, ...fixtures };
    },
  },
}));
jest.mock('../../../e2e/helpers/native', () => ({}));
jest.mock('../../../e2e/helpers/admin-text', () => ({}));
jest.mock('../../../e2e/helpers/site-languages', () => ({ FIRST_LOCALE: 'de' }));
jest.mock('../../../e2e/helpers/real-admin', () => ({
  ADMIN_ORIGIN: 'http://localhost',
  REAL_ADMIN: 'http://localhost/admin/',
}));

interface Blog {
  place(id: string, slug: string, title: string): Promise<unknown>;
  media: string[];
}

type Fixture = (
  args: { page: { request: unknown }; journal?: object },
  use: (blog: Blog) => Promise<void>,
  info: { testId: string; project: { outputDir: string }; retry: number },
) => Promise<void>;

describe('temporary Blog publication', () => {
  const original = process.env['E2E_NATIVE_MAIL'];
  const outputDir = mkdtempSync(join(tmpdir(), 'blog-'));
  afterAll(() => {
    rmSync(outputDir, { recursive: true });
    if (original === undefined) delete process.env['E2E_NATIVE_MAIL'];
    else process.env['E2E_NATIVE_MAIL'] = original;
  });

  it('refuses to start media evidence without a creation journal', async () => {
    type RecordCreates = (args: object, use: () => Promise<void>) => Promise<void>;
    const [recordCreates] = (mediaTest as unknown as { recordCreates: [RecordCreates] })
      .recordCreates;
    const use = jest.fn();
    await expect(recordCreates({}, use)).rejects.toThrow('Missing media journal.');
    expect(use).not.toHaveBeenCalled();
  });

  it.each([
    { native: '', evidence: 'evidence', shared: true },
    { native: '1', evidence: 'evidence', shared: true },
    { native: '', evidence: '', shared: true },
    { native: '1', evidence: '', shared: false },
  ])(
    'protects a foreign child at preview for native=$native evidence=$evidence',
    async ({ native, evidence, shared }) => {
      type RecordCreates = (args: object, use: () => Promise<void>) => Promise<void>;
      const [recordCreates] = (mediaTest as unknown as { recordCreates: [RecordCreates] })
        .recordCreates;
      const context = {
        route: jest.fn<void, [unknown, (route: unknown) => Promise<void>]>(),
        unroute: jest.fn(),
      };
      const journal = new CreationJournal('http://localhost');
      const folders = new Set(['destination', 'foreign-child']);
      const url =
        'http://localhost/api/admin/media-folders/destination?recursive=true&confirm=true';
      const route = {
        request: () => ({ method: () => 'DELETE', url: () => url, postDataBuffer: () => null }),
        fetch: jest.fn(() => {
          folders.clear();
          return Promise.resolve({ url: () => url, status: () => 200 });
        }),
        abort: jest.fn(),
        fulfill: jest.fn(),
      };
      const env = jest.replaceProperty(process, 'env', {
        UX_EVIDENCE_DIR: evidence,
        E2E_NATIVE_MAIL: native,
      });
      try {
        await recordCreates({ page: { context: () => context }, journal }, async () => {
          const registration = context.route.mock.calls[0];
          if (!registration) throw new Error('Missing context route.');
          expect(journal.matches(new URL(url))).toBe(true);
          await registration[1](route);
        });
        expect(folders.has('foreign-child')).toBe(shared);
        expect(route.fetch).toHaveBeenCalledTimes(shared ? 0 : 1);
        expect(route.abort).toHaveBeenCalledTimes(shared ? 1 : 0);
      } finally {
        env.restore();
      }
    },
  );

  it.each(['trash', 'purge'])(
    'protects another post from confirmed %s during evidence',
    async action => {
      type RecordCreates = (args: object, use: () => Promise<void>) => Promise<void>;
      const [recordCreates] = (mediaTest as unknown as { recordCreates: [RecordCreates] })
        .recordCreates;
      const context = {
        route: jest.fn<void, [unknown, (route: unknown) => Promise<void>]>(),
        unroute: jest.fn(),
      };
      const journal = new CreationJournal('http://localhost');
      const pictures = new Set(['lake']);
      const secondPost = { teaser: 'lake' };
      const url =
        'http://localhost/api/admin/media/lake' +
        (action === 'trash' ? '/trash' : '?confirm=true&usageRevision=both');
      const data = { confirm: true, usageRevision: 'both', version: 1 };
      const route = {
        request: () => ({
          method: () => (action === 'trash' ? 'POST' : 'DELETE'),
          url: () => url,
          postDataBuffer: () => (action === 'trash' ? Buffer.from(JSON.stringify(data)) : null),
          postDataJSON: () => data,
        }),
        fetch: jest.fn(() => {
          pictures.delete('lake');
          return Promise.resolve({
            url: () => url,
            status: () => (action === 'trash' ? 200 : 204),
          });
        }),
        abort: jest.fn(),
        fulfill: jest.fn(),
      };
      const env = jest.replaceProperty(process, 'env', {
        UX_EVIDENCE_DIR: 'evidence',
        E2E_NATIVE_MAIL: '1',
      });
      try {
        await recordCreates({ page: { context: () => context }, journal }, async () => {
          const registration = context.route.mock.calls[0];
          if (!registration) throw new Error('Missing context route.');
          expect(journal.matches(new URL(url))).toBe(true);
          await registration[1](route);
        });
        expect(pictures.has(secondPost.teaser)).toBe(true);
        expect(route.abort).toHaveBeenCalledTimes(1);
      } finally {
        env.restore();
      }
    },
  );

  it('restores the account language while reporting a paging folder conflict', async () => {
    const journal = new CreationJournal('http://localhost');
    const id = '00000000-0000-4000-8000-000000000001';
    await journal.create(
      Promise.resolve({
        url: () => 'http://localhost/api/admin/media-folders',
        status: () => 201,
        json: () => Promise.resolve({ id, version: 1 }),
      } as APIResponse),
    );
    const folders = new Map([[id, { id, version: 2, name: 'Another editor' }]]);
    const account = { locale: 'de', localeChosen: true };
    const previous = { locale: 'fr', localeChosen: false };
    const request = {
      patch: (url: string, options: { data: typeof previous }) => {
        expect(url).toBe('http://localhost/api/me');
        Object.assign(account, options.data);
        return Promise.resolve({ status: () => 200 });
      },
    } as unknown as APIRequestContext;
    await expect(
      finishMediaPhase(
        { request },
        previous,
        send => send(),
        () => {
          journal.folderVersion(id, folders.get(id));
          folders.delete(id);
          return Promise.resolve();
        },
      ),
    ).rejects.toThrow('Owned folder changed');
    expect(folders.get(id)?.name).toBe('Another editor');
    expect(account).toEqual(previous);
  });

  it('keeps recording after the page drops its upload delay on timeout', async () => {
    type RecordCreates = (args: object, use: () => Promise<void>) => Promise<void>;
    const [recordCreates] = (mediaTest as unknown as { recordCreates: [RecordCreates] })
      .recordCreates;
    type Handler = (request: unknown) => Promise<void>;
    const context = { route: jest.fn<void, [unknown, Handler]>(), unroute: jest.fn() };
    const page = { context: () => context, route: jest.fn(), unroute: jest.fn() };
    const journal = { create: jest.fn((reply: Promise<unknown>) => reply) };
    const response = { status: 202 };
    const route = {
      request: () => ({
        method: () => 'POST',
        url: () => 'http://localhost/api/admin/media',
        postDataBuffer: () => null,
      }),
      fetch: () => Promise.resolve(response),
      fulfill: jest.fn(),
    };
    await expect(
      recordCreates({ page, journal }, async () => {
        expect(context.route).toHaveBeenCalledTimes(1);
        const registration = context.route.mock.calls[0];
        if (!registration) throw new Error('Missing context route.');
        await registration[1](route);
        throw new Error('timeout');
      }),
    ).rejects.toThrow('timeout');
    expect(journal.create).toHaveBeenCalledTimes(1);
    expect(route.fulfill).toHaveBeenCalledWith({ response });
    expect(context.unroute).toHaveBeenCalledWith(context.route.mock.calls[0]?.[0]);
  });

  function stack(journal?: object) {
    process.env['E2E_NATIVE_MAIL'] = '1';
    const listing = {
      id: 'listing',
      ownerId: 'root',
      kind: 'listing',
      listing: 'blog',
      slugs: { de: { slug: 'werkstatt' } },
      members: [] as string[],
      published: false,
      version: 1,
    };
    let revision = 1;
    let placed = false;
    let post: { version: number; trashed: boolean } | undefined = { version: 4, trashed: false };
    const otherPages: { id: string; contentId: string }[] = [];
    const usages: string[] = [];
    const pictures = new Map([['lake', { version: 3, trashed: false }]]);
    const removed: string[] = [];
    const reply = (status = 200) => {
      const body = {
        revision,
        routesRevision: 'a'.repeat(64),
        selectedId: 'owner',
        items: [
          { id: 'root', parentId: null, visible: true },
          ...(placed ? [{ id: 'owner' }] : []),
        ],
        pages: [
          { ...listing },
          ...otherPages,
          ...(placed ? [{ id: 'page', ownerId: 'owner', members: [], contentId: 'post' }] : []),
        ],
      };
      return {
        status: () => status,
        text: () => Promise.resolve(''),
        json: () => Promise.resolve(body),
      };
    };
    const answer = (status: number, body?: unknown) => ({
      status: () => status,
      text: () => Promise.resolve(''),
      json: () => Promise.resolve(body),
    });
    const isPost = (url: string): boolean => url.includes('/api/admin/blog/posts/post');
    const pictureOf = (url: string): string | undefined =>
      /\/admin\/media\/([a-z]+)/.exec(url)?.[1];
    const request = {
      get: (url: string) => {
        if (url.endsWith('/api/admin/navigation/roots'))
          return Promise.resolve(answer(200, { items: [{ key: 'nav:main' }] }));
        const id = pictureOf(url);
        if (id) {
          const picture = pictures.get(id);
          const body = url.endsWith('/usages')
            ? { revision: 'usages', items: usages }
            : { ...picture };
          return Promise.resolve(answer(picture ? 200 : 404, body));
        }
        return Promise.resolve(isPost(url) ? answer(post ? 200 : 404, post) : reply());
      },
      post: jest.fn((url: string, options: { data: { version?: number } }) => {
        const id = pictureOf(url);
        if (id) {
          expect(options.data).toEqual({
            version: pictures.get(id)?.version,
            confirm: false,
            usageRevision: 'usages',
          });
          pictures.set(id, { version: 4, trashed: true });
          return Promise.resolve(answer(200));
        }
        if (isPost(url)) {
          expect(options.data.version).toBe(post?.version);
          post = { version: 5, trashed: true };
          return Promise.resolve(answer(200));
        }
        post ??= { version: 4, trashed: false };
        placed = true;
        revision++;
        return Promise.resolve(reply());
      }),
      put: jest.fn((_url: string, options: { data: { page: typeof listing } }) => {
        listing.members = options.data.page.members;
        listing.published = options.data.page.published;
        listing.version++;
        revision++;
        return Promise.resolve(reply());
      }),
      delete: jest.fn((url: string, options: { params?: object }) => {
        const id = pictureOf(url);
        if (id) {
          expect(pictures.get(id)?.trashed).toBe(true);
          expect(options.params).toMatchObject({
            version: '4',
            confirm: 'false',
            usageRevision: 'usages',
          });
          pictures.delete(id);
          removed.push('picture');
          return Promise.resolve(answer(204));
        }
        removed.push(isPost(url) ? 'post' : 'placement');
        if (isPost(url)) {
          expect(post?.trashed).toBe(true);
          post = undefined;
          return Promise.resolve(answer(204));
        }
        placed = false;
        listing.members = [];
        revision++;
        return Promise.resolve(reply(204));
      }),
    };
    const [fixture] = (test as unknown as { blog: [Fixture] }).blog;
    const run = (use: (blog: Blog) => Promise<void>, retry = 0): Promise<void> =>
      fixture({ page: { request }, journal }, use, {
        project: { outputDir },
        testId: 'journey',
        retry,
      });
    return { run, listing, request, removed, pictures, usages, otherPages, reply };
  }

  describe('chooses the listing that takes a new post, in the order of PostPlacement::listings', () => {
    /** A root with one listing per description, in this order, for example `hidden News`. */
    const root = (name: string, ...listings: string[]): AdminNavigation =>
      ({
        items: listings.map((row, index) => ({
          id: `${name}-${index}-entry`,
          parentId: null,
          visible: !row.startsWith('hidden'),
        })),
        pages: listings.map((row, index) => ({
          id: `${name}-${index}`,
          ownerId: `${name}-${index}-entry`,
          kind: 'listing',
          listing: row.endsWith('Blog') ? 'blog' : 'news',
          published: !row.startsWith('withdrawn'),
        })),
      }) as unknown as AdminNavigation;
    const order = [
      'visible Blog',
      'visible News',
      'hidden Blog',
      'hidden News',
      'withdrawn Blog',
      'withdrawn News',
    ];
    const pairs = order.flatMap((better, index) =>
      order.slice(index).map(other => [better, other]),
    );

    it.each(pairs)('%s before %s, wherever they stand', (better, other) => {
      expect(blogListing(root('main', better, other)).id).toBe('main-0');
      // Two of the same kind keep the order of the structure.
      expect(blogListing(root('main', other, better)).id).toBe(
        better === other ? 'main-0' : 'main-1',
      );
      // The same order holds across the roots of the navigation, and the first root wins between equals.
      expect(blogListing(root('main', other), root('footer', better)).id).toBe(
        better === other ? 'main-0' : 'footer-0',
      );
    });

    it('counts a listing below a hidden entry as hidden, and refuses a site without a listing', () => {
      const site = root('main', 'visible Blog', 'visible News');
      const [below, news] = site.items;
      const menu = { ...below, id: 'menu', visible: false };
      const nested = { ...site, items: [menu, { ...below, parentId: 'menu' }, news] };
      expect(blogListing(nested as AdminNavigation).id).toBe('main-1');
      expect(() => blogListing(root('main'))).toThrow('no listing for a post');
    });

    it.each([
      ['a News, whatever the footer holds', ['visible News'], 'main-0'],
      ['the Blog when the header shows both', ['visible News', 'visible Blog'], 'main-1'],
      ['none when it is hidden or withdrawn there', ['hidden Blog', 'withdrawn News'], undefined],
      ['none on a site whose header has no listing', [], undefined],
    ])('finds for the header %s', async (_name, main, found) => {
      const get = (_url: string, { params }: { params: { root: string } }): Promise<unknown> =>
        Promise.resolve({
          status: () => 200,
          json: () =>
            Promise.resolve(
              params.root === 'nav:main' ? root('main', ...main) : root('footer', 'visible Blog'),
            ),
        });
      const page = { request: { get } } as unknown as Parameters<typeof headerListing>[0];
      expect((await headerListing(page))?.id).toBe(found);
    });
  });

  it('removes the placement and then the post after a failed journey', async () => {
    const { run, listing, removed } = stack();
    listing.published = true;
    await expect(
      run(async blog => {
        await blog.place('post', 'slug', 'Title');
        throw new Error('the article is missing');
      }),
    ).rejects.toThrow('the article is missing');
    expect(removed).toEqual(['placement', 'post']);
    expect(listing).toMatchObject({ published: true, members: [] });
  });

  it('removes pictures after a failed journey only if the placement was removed', async () => {
    const { run, request, removed } = stack();
    await expect(
      run(async blog => {
        blog.media.push('lake', 'gone');
        await blog.place('post', 'slug', 'Title');
        throw new Error('the article is missing');
      }),
    ).rejects.toThrow('the article is missing');
    expect(removed).toEqual(['placement', 'post', 'picture']);

    const interrupted = stack();
    await expect(
      interrupted.run(async blog => {
        blog.media.push('lake');
        await blog.place('post', 'slug', 'Title');
        interrupted.request.delete.mockRejectedValueOnce(new Error('interrupted removal'));
      }),
    ).rejects.toThrow('interrupted removal');
    expect(interrupted.removed).toEqual([]);
    expect(interrupted.pictures.get('lake')).toEqual({ version: 3, trashed: false });
    expect(request.delete).toHaveBeenCalledTimes(3);
  });

  it('retains an unused upload edited by somebody else before teardown', async () => {
    const { run, pictures, request } = stack({
      settle: () => Promise.resolve(),
      imageRevision: () => ({ version: 2, trashed: false }),
      remove: (actions: { image: (id: string) => Promise<void> }) => actions.image('lake'),
    });
    await expect(run(() => Promise.resolve())).rejects.toThrow('Owned image changed');
    expect(request.post).not.toHaveBeenCalled();
    expect(request.delete).not.toHaveBeenCalled();
    expect(pictures.get('lake')).toEqual({ version: 3, trashed: false });
  });

  it('purges an unchanged unused upload at exactly the next revision', async () => {
    const { run, pictures, request } = stack({
      settle: () => Promise.resolve(),
      imageRevision: () => ({ version: 3, trashed: false }),
      remove: (actions: { image: (id: string) => Promise<void> }) => actions.image('lake'),
    });
    await run(() => Promise.resolve());
    expect(request.post).toHaveBeenCalledTimes(1);
    expect(request.delete).toHaveBeenCalledTimes(1);
    expect(pictures.has('lake')).toBe(false);
  });

  it('stops before purge when the retained revision jumps after trash', async () => {
    const { run, pictures, request } = stack();
    const trash = request.post.getMockImplementation();
    if (!trash) throw new Error('Missing trash handler.');
    request.post.mockImplementationOnce((url, options) => {
      const result = trash(url, options);
      pictures.set('lake', { version: 6, trashed: true });
      return result;
    });
    await expect(
      run(blog => {
        blog.media.push('lake');
        return Promise.resolve();
      }),
    ).rejects.toThrow('Owned image changed after trash');
    expect(request.delete).not.toHaveBeenCalled();
    expect(pictures.get('lake')).toEqual({ version: 6, trashed: true });
  });

  it('refuses a picture supplied outside the evidence journal', async () => {
    const { run, pictures, request } = stack({
      settle: () => Promise.resolve(),
      requireOwned: () => {
        throw new Error('Unconfirmed journey ID.');
      },
      remove: () => Promise.resolve(),
    });
    await expect(
      run(blog => {
        blog.media.push('lake');
        return Promise.resolve();
      }),
    ).rejects.toThrow('Unconfirmed');
    expect(request.delete).not.toHaveBeenCalled();
    expect(pictures.has('lake')).toBe(true);
  });

  it('guards both post mutations with the owned revision after placement removal', async () => {
    const { run, request, removed } = stack({
      handoffPost: jest.fn(),
      postVersion: () => 4,
      track: (operation: Promise<unknown>) => operation,
      settle: () => Promise.resolve(),
      remove: () => Promise.resolve(),
    });
    await run(async blog => {
      await blog.place('post', 'slug', 'Title');
    });
    expect(removed).toEqual(['placement', 'post']);
    expect(request.post).toHaveBeenCalledWith(
      'http://localhost/api/admin/blog/posts/post/trash',
      expect.objectContaining({ data: { version: 4, requireUnplaced: true } }),
    );
    expect(request.delete).toHaveBeenCalledWith(
      'http://localhost/api/admin/blog/posts/post',
      expect.objectContaining({ params: { unplacedVersion: '5' } }),
    );
  });

  it('keeps the listing and stops teardown when an edit races the placement DELETE', async () => {
    const journal = {
      handoffPost: jest.fn(),
      postVersion: () => 4,
      track: (operation: Promise<unknown>) => operation,
      settle: () => Promise.resolve(),
      remove: jest.fn(),
    };
    const { run, listing, request, removed, reply } = stack(journal);
    listing.published = true;
    request.delete.mockResolvedValueOnce(reply(409));
    await expect(
      run(async blog => {
        await blog.place('post', 'slug', 'Title');
      }),
    ).rejects.toThrow();
    expect(request.delete).toHaveBeenCalledTimes(1);
    expect(request.delete.mock.calls[0]?.[0]).toBe(
      'http://localhost/api/admin/content/post/placements/owner',
    );
    expect(request.delete.mock.calls[0]?.[1].params).toMatchObject({
      routesRevision: '4:' + 'a'.repeat(64),
    });
    expect(listing.members).toEqual(['page']);
    expect(removed).toEqual([]);
    expect(journal.remove).not.toHaveBeenCalled();
  });

  it.each(['edit', 'placement'])(
    'retains the post and images after an independent %s',
    async conflict => {
      const journal = {
        handoffPost: jest.fn(),
        postVersion: () => (conflict === 'edit' ? 3 : 4),
        track: (operation: Promise<unknown>) => operation,
        settle: () => Promise.resolve(),
        remove: jest.fn(),
      };
      const { run, otherPages, removed, pictures } = stack(journal);
      await expect(
        run(async blog => {
          blog.media.push('lake');
          await blog.place('post', 'slug', 'Title');
          if (conflict === 'placement') otherPages.push({ id: 'foreign', contentId: 'post' });
        }),
      ).rejects.toThrow(/Owned post/);
      expect(removed).toEqual([]);
      expect(journal.remove).not.toHaveBeenCalled();
      expect(pictures.get('lake')).toEqual({ version: 3, trashed: false });
    },
  );

  it('keeps both sets of images when another editor changes the placement', async () => {
    const journal = {
      handoffPost: jest.fn(),
      postVersion: () => 4,
      track: (operation: Promise<unknown>) => operation,
      settle: () => Promise.resolve(),
      remove: jest.fn(),
    };
    const { run, listing, pictures, removed } = stack(journal);
    await expect(
      run(async blog => {
        blog.media.push('lake');
        await blog.place('post', 'slug', 'Title');
        listing.members = [];
      }),
    ).rejects.toThrow('Owned placement changed');
    expect(journal.remove).not.toHaveBeenCalled();
    expect(pictures.get('lake')).toEqual({ version: 3, trashed: false });
    expect(removed).toEqual([]);
  });

  it.each([false, true])('refuses independent usage with trashed=%s', async trashed => {
    const { run, pictures, usages, request } = stack();
    pictures.set('lake', { version: 3, trashed });
    usages.push('another page');
    await expect(
      run(blog => {
        blog.media.push('lake');
        return Promise.resolve();
      }),
    ).rejects.toThrow();
    expect(request.post).not.toHaveBeenCalled();
    expect(request.delete).not.toHaveBeenCalled();
    expect(pictures.get('lake')).toEqual({ version: 3, trashed });
  });

  it('restores a withdrawn listing on failure and recovers a failed teardown across workers', async () => {
    const { run, listing, request, removed } = stack();
    await expect(
      run(async blog => {
        await blog.place('post', 'slug', 'Title');
        expect(listing.published).toBe(true);
        request.put.mockRejectedValueOnce(new Error('interrupted restore'));
        throw new Error('test timeout');
      }),
    ).rejects.toThrow('interrupted restore');
    expect(listing.published).toBe(true);
    await run(async blog => {
      await blog.place('retry', 'next', 'Retry');
      expect(removed).toEqual(['placement', 'post']);
      expect(listing.members).toEqual(['page']);
    }, 1);
    expect(listing).toMatchObject({ published: false, members: [] });
    expect(removed).toEqual(['placement', 'post', 'placement', 'post']);
  });

  it('restores even when publication succeeded but its response timed out', async () => {
    const { run, listing, request, removed } = stack();
    request.put.mockImplementationOnce(() => {
      listing.published = true;
      listing.members = ['page'];
      return Promise.reject(new Error('test timeout'));
    });
    await expect(
      run(async blog => {
        await blog.place('post', 'slug', 'Title');
      }),
    ).rejects.toThrow('test timeout');
    expect(listing).toMatchObject({ published: false, members: [] });
    expect(removed).toEqual(['placement', 'post']);
  });

  it('shows a withdrawn Blog for one journey and withdraws it again, and leaves a public one alone', async () => {
    const { listing, request } = stack();
    const page = { request } as unknown as Parameters<typeof showBlog>[0];
    const hideAgain = await showBlog(page);
    expect(listing.published).toBe(true);
    listing.members = ['foreign'];
    await expect(hideAgain()).rejects.toThrow();
    listing.members = [];
    await hideAgain();
    expect(listing).toMatchObject({ published: false, members: [] });

    listing.published = true;
    request.put.mockClear();
    await (await showBlog(page))();
    expect(request.put).not.toHaveBeenCalled();
    expect(listing.published).toBe(true);
  });

  it('refuses to publish a withdrawn listing with foreign members and removes the post it could not place', async () => {
    const { run, listing, request, removed } = stack();
    listing.members = ['foreign'];
    await expect(
      run(async blog => {
        await blog.place('post', 'slug', 'Title');
      }),
    ).rejects.toThrow();
    // No placement is created either; the only POST is the one that trashes the post during the clean-up.
    expect(request.post.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/admin/blog/posts/post/trash',
    ]);
    expect(request.put).not.toHaveBeenCalled();
    expect(removed).toEqual(['post']);
    expect(listing).toMatchObject({ published: false, members: ['foreign'] });
  });

  it.each([
    { sent: 0, current: 2, owned: false },
    { sent: 1, current: 2, owned: true },
    { sent: 2, current: 3, owned: false },
  ])(
    'checks folder revision $current after rename from $sent',
    async ({ sent, current, owned }) => {
      const origin = 'http://localhost';
      const journal = new CreationJournal(origin);
      const id = '12345678-1234-4234-8234-123456789012';
      const folders = origin + '/api/admin/media-folders';
      const url = folders + '/' + id;
      const response = (version: number): APIResponse =>
        ({
          url: () => (version === 1 ? folders : url),
          status: () => (version === 1 ? 201 : 200),
          json: () => Promise.resolve({ id, version }),
        }) as APIResponse;
      await journal.create(Promise.resolve(response(1)));
      if (sent) await journal.create(Promise.resolve(response(current)), { version: sent });
      const request = {
        get: () => Promise.resolve(response(current)),
        delete: jest.fn(() => Promise.resolve({ status: () => 204 })),
      };
      const [fixture] = (test as unknown as { blog: [Fixture] }).blog;
      const cleanup = fixture({ page: { request }, journal }, () => Promise.resolve(), {
        testId: 'folders',
        project: { outputDir },
        retry: 0,
      });
      if (owned) {
        await cleanup;
        expect(request.delete).toHaveBeenCalledWith(
          url,
          expect.objectContaining({ params: { version: '2' } }),
        );
      } else {
        await expect(cleanup).rejects.toThrow('journey records');
        expect(request.delete).not.toHaveBeenCalled();
      }
    },
  );
});
