import { firstValueFrom } from 'rxjs';

import { type CampaignNameVariant, type NewsletterCampaignsApi } from '../newsletter-campaigns';

import { FakeNewsletterCampaignsApi } from './fake-newsletter-campaigns';

describe('FakeNewsletterCampaignsApi pagination', () => {
  it.each<CampaignNameVariant | undefined>(['sample', 'none', undefined])(
    'previews a synthetic salutation with selector %s without rewriting saved text',
    async variant => {
      const api: NewsletterCampaignsApi = new FakeNewsletterCampaignsApi();
      const text = 'Hello {{name}}, Hello {{name|reader}}, {{unknown}}';
      const version = { subject: text, preheader: '', body: text };
      const saved = await firstValueFrom(
        api.create({ name: 'Synthetic', content: { en: version } }),
      );
      const preview = await firstValueFrom(api.preview('en', version, variant));
      const greeting =
        variant === 'none'
          ? 'Hello, Hello reader, {{unknown}}'
          : 'Hello Ada Lovelace, Hello Ada Lovelace, {{unknown}}';
      expect([preview.subject, preview.text]).toEqual([greeting, greeting]);
      expect(preview.html).toContain(greeting);
      expect(await firstValueFrom(api.get(saved.id))).toEqual(saved);
      const tested = await firstValueFrom(
        api.sendTest(saved.id, 'en', ['office@example.invalid'], variant),
      );
      expect([tested.queued, tested.tested, tested.content]).toEqual([1, true, saved.content]);
    },
  );

  it('caps a request above 50 even when more rows exist', async () => {
    const api = new FakeNewsletterCampaignsApi();
    for (let index = 0; index < 24; index++) {
      await firstValueFrom(api.create({ name: `Extra ${index}`, content: {} }));
    }
    const first = await firstValueFrom(api.list(1, 51));
    const last = await firstValueFrom(api.list(2, 51));
    expect([first.items.length, first.total, first.pages, last.items.length, last.page]).toEqual([
      50, 54, 2, 4, 2,
    ]);
    expect(last.items.some(row => first.items.some(previous => previous.id === row.id))).toBe(
      false,
    );
  });

  it.each([
    [undefined, 25],
    [5, 5],
    [50, 50],
    [51, 50],
    [2.9, 25],
    [0, 25],
    [-1, 25],
    [Number.NaN, 25],
    [Number.POSITIVE_INFINITY, 25],
  ])('uses the effective limit for %s across pages', async (limit, effective) => {
    const api = new FakeNewsletterCampaignsApi();
    const all = await firstValueFrom(api.list(1, 50));
    const page = await firstValueFrom(api.list(2, limit));
    const size = effective ?? 25;
    const pages = Math.ceil(all.total / size);
    const current = Math.min(2, pages);
    expect(page).toEqual({
      ...all,
      page: current,
      pages,
      items: all.items.slice((current - 1) * size, current * size),
    });
    const last = await firstValueFrom(api.list(999, limit));
    expect(last.page).toBe(pages);
    expect(last.items).toEqual(all.items.slice((pages - 1) * size));
  });
});
