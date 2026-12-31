import { type APIRequestContext } from '@playwright/test';

import { navigationCleanup } from '../../../e2e/helpers/navigation-cleanup';

describe('native navigation fixture cleanup', () => {
  const api = 'https://api.example.org';
  const origin = 'https://site.example.org';
  const reply = (data: unknown, status = 200): object => ({
    status: () => status,
    json: () => Promise.resolve(data),
  });

  it('retains both original roots, removes new children first and uses fresh revisions', async () => {
    const roots = {
      'nav:main': { revision: 1, routesRevision: 'r1', items: [{ id: 'original', depth: 0 }] },
      'nav:footer': {
        revision: 3,
        routesRevision: 'r3',
        items: [{ id: 'original-footer', depth: 0 }],
      },
    };
    const get = jest.fn((_url: string, options: { params: { root: keyof typeof roots } }) =>
      Promise.resolve(
        reply({ ...roots[options.params.root], items: [...roots[options.params.root].items] }),
      ),
    );
    const remove = jest.fn(
      (
        url: string,
        options: { params: { root: keyof typeof roots; revision: string; routesRevision: string } },
      ) => {
        const state = roots[options.params.root];
        expect(options.params.revision).toBe(String(state.revision));
        expect(options.params.routesRevision).toBe(state.routesRevision);
        state.items = state.items.filter(row => !url.endsWith('/' + row.id));
        state.revision += 1;
        state.routesRevision = 'r' + state.revision;
        return Promise.resolve(reply(null, 204));
      },
    );
    const cleanup = await navigationCleanup(
      { get, delete: remove } as unknown as APIRequestContext,
      api,
      origin,
    );
    roots['nav:main'].items.push({ id: 'parent', depth: 0 }, { id: 'child', depth: 1 });
    roots['nav:footer'].items.push({ id: 'footer-fixture', depth: 0 });
    await cleanup();
    expect(remove.mock.calls.map(([url]) => url)).toEqual([
      api + '/api/admin/pages/child',
      api + '/api/admin/pages/parent',
      api + '/api/admin/pages/footer-fixture',
    ]);
    expect(roots['nav:main'].items).toEqual([{ id: 'original', depth: 0 }]);
    expect(roots['nav:footer'].items).toEqual([{ id: 'original-footer', depth: 0 }]);
    await cleanup();
    expect(remove).toHaveBeenCalledTimes(3);
  });

  it('fails visibly when snapshotting a root fails', async () => {
    const get = jest.fn().mockResolvedValue(reply(null, 403));
    await expect(
      navigationCleanup({ get } as unknown as APIRequestContext, api, origin),
    ).rejects.toThrow('Cannot read nav:main');
  });

  it('stops cleanup on a rejected delete instead of using a stale revision', async () => {
    const get = jest.fn().mockResolvedValue(reply({ revision: 1, items: [] }));
    const remove = jest.fn().mockResolvedValue(reply(null, 409));
    const cleanup = await navigationCleanup(
      { get, delete: remove } as unknown as APIRequestContext,
      api,
      origin,
    );
    get.mockResolvedValue(
      reply({
        revision: 2,
        routesRevision: 'new',
        items: [
          { id: 'fixture', depth: 0 },
          { id: 'other', depth: 0 },
        ],
      }),
    );
    await expect(cleanup()).rejects.toThrow('Cannot remove a nav:main fixture entry (409)');
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
