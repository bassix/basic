import { firstValueFrom } from 'rxjs';

import { FakeMailDeliverabilityApi } from './fake-mail-deliverability';

describe('FakeMailDeliverabilityApi', () => {
  it('traverses tied rows deterministically beyond 200, bounds paging, and changes blocks and holds independently', async () => {
    const api = new FakeMailDeliverabilityApi();
    const items = Array.from({ length: 225 }, (_, index) => ({
      id: String(index).padStart(3, '0'),
      address: `blocked-${index}@example.invalid`,
      reason: 'hard_bounce',
      statusCode: '5.1.1',
      createdAt: '2031-03-04T10:00:00Z',
    }));
    Reflect.set(api, 'items', items);
    const seen: string[] = [];
    for (let page = 1; page <= 9; page++) {
      const result = await firstValueFrom(api.suppressions({ page, size: 25 }));
      expect([result.total, result.page, result.pages, result.size, result.newsletterHeld]).toEqual(
        [225, page, 9, 25, true],
      );
      seen.push(...result.items.map(item => item.id));
    }
    expect(seen).toEqual(items.map(item => item.id).reverse());
    expect(await firstValueFrom(api.suppressions())).toEqual(
      await firstValueFrom(api.suppressions({ page: 1, size: 25 })),
    );
    const bounded = await firstValueFrom(api.suppressions({ page: 999999, size: 200 }));
    expect([bounded.page, bounded.size, bounded.items]).toEqual([100000, 25, []]);
    await firstValueFrom(api.lift('224'));
    const lifted = await firstValueFrom(api.suppressions());
    expect([lifted.total, lifted.newsletterHeld, lifted.items[0]?.id]).toEqual([224, true, '223']);
    expect((await firstValueFrom(api.newsletterSettings())).held).toBe(true);
    await firstValueFrom(api.resumeNewsletter());
    expect((await firstValueFrom(api.newsletterSettings())).held).toBe(false);
    expect(await firstValueFrom(api.suppressions())).toEqual({ ...lifted, newsletterHeld: false });
    Reflect.set(api, 'items', []);
    expect(await firstValueFrom(api.suppressions())).toEqual({
      items: [],
      total: 0,
      page: 1,
      pages: 0,
      size: 25,
      newsletterHeld: false,
    });
  });
});
