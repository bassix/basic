import { firstValueFrom } from 'rxjs';

import { FakeNewsletterSubscribersApi } from './fake-newsletter-subscribers';

describe('FakeNewsletterSubscribersApi pagination', () => {
  it('caps a request above 100 even when more rows exist', async () => {
    const api = new FakeNewsletterSubscribersApi();
    for (let index = 0; index < 70; index++) {
      await firstValueFrom(api.add(`extra-${index}@example.invalid`, 'en', []));
    }
    const first = await firstValueFrom(api.list({ limit: 101 }));
    const last = await firstValueFrom(api.list({ page: 2, limit: 101 }));
    expect([first.items.length, first.total, first.pages, last.items.length, last.page]).toEqual([
      100, 104, 2, 4, 2,
    ]);
    expect(last.items.some(row => first.items.some(previous => previous.id === row.id))).toBe(
      false,
    );
  });

  it.each([
    [undefined, 25],
    [5, 5],
    [100, 100],
    [101, 100],
    [2.9, 25],
    [0, 25],
    [-1, 25],
    [Number.NaN, 25],
    [Number.POSITIVE_INFINITY, 25],
  ])('uses the effective limit for %s across pages', async (limit, effective) => {
    const api = new FakeNewsletterSubscribersApi();
    const all = await firstValueFrom(api.list({ limit: 100 }));
    const page = await firstValueFrom(api.list({ page: 2, limit }));
    const size = effective ?? 25;
    const pages = Math.ceil(all.total / size);
    const current = Math.min(2, pages);
    expect(page).toEqual({
      ...all,
      page: current,
      pages,
      items: all.items.slice((current - 1) * size, current * size),
    });
    const last = await firstValueFrom(api.list({ page: 999, limit }));
    expect(last.page).toBe(pages);
    expect(last.items).toEqual(all.items.slice((pages - 1) * size));
  });

  it('returns one empty page when filters match nobody', async () => {
    const result = await firstValueFrom(
      new FakeNewsletterSubscribersApi().list({ search: 'missing', page: 2, limit: 5 }),
    );
    expect({
      items: result.items,
      total: result.total,
      page: result.page,
      pages: result.pages,
    }).toEqual({ items: [], total: 0, page: 1, pages: 1 });
  });
});
