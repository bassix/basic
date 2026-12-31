import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { FAKE_ADMIN, FAKE_EDITORIAL } from '../../../accounts/api/fake/fake-auth';
import { FakeOutboxApi } from '../../../email/api/fake/fake-outbox';
import { type CampaignRecipientQuery } from '../campaign-recipients';

import { FakeNewsletterCampaignsApi } from './fake-newsletter-campaigns';

describe('fake recipient read contract', () => {
  it('keeps legacy construction without DI usable and refuses a recipient read without a session', async () => {
    const api = new FakeNewsletterCampaignsApi();
    expect((await firstValueFrom(api.list(1))).items.length).toBeGreaterThan(0);
    await expect(
      firstValueFrom(
        api.inspectRecipients({
          entry: 'campaign',
          campaignId: 'demo',
          page: 1,
          size: 25,
          sending: '',
          report: '',
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('exports only synthetic eligible rows on the applied page and refuses an unprivileged caller', async () => {
    TestBed.configureTestingModule({ providers: [FakeOutboxApi, FakeNewsletterCampaignsApi] });
    const storage = TestBed.inject(DOCUMENT).defaultView?.sessionStorage;
    storage?.setItem('bx_fake_admin_session', FAKE_ADMIN.id);
    const query: CampaignRecipientQuery = {
      entry: 'outbox',
      campaignId: 'demo',
      page: 5,
      size: 50,
      sending: '',
      report: '',
    };
    const blob = await firstValueFrom(TestBed.inject(FakeOutboxApi).exportRecipients(query));
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = reject;
      reader.readAsText(blob);
    });
    expect(csv.split('\r\n')).toHaveLength(40);
    expect(csv).toContain('"recipient.200@example.org","Élodie, ""Example"""');
    expect(csv).toContain('"recipient.201@example.org",""');
    expect(csv).not.toContain('recipient.199@example.org');
    expect(csv).not.toContain('recipient.238@example.org');
    const first = await firstValueFrom(
      TestBed.inject(FakeOutboxApi).exportRecipients({ ...query, page: 1 }),
    );
    const firstCsv = await new Promise<string>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsText(first);
    });
    expect(firstCsv).toContain('"recipient.0@example.org","Élodie, ""Example"""');
    expect(firstCsv).not.toContain('recipient.200@example.org');
    storage?.setItem('bx_fake_admin_session', FAKE_EDITORIAL.id);
    await expect(
      firstValueFrom(TestBed.inject(FakeOutboxApi).exportRecipients(query)),
    ).rejects.toMatchObject({ status: 403 });
  });
  afterEach(() => TestBed.inject(DOCUMENT).defaultView?.sessionStorage.clear());
  it('shares bounded filters, evidence and anonymous projection at both doors and refuses unauthorized reads', async () => {
    TestBed.configureTestingModule({ providers: [FakeOutboxApi, FakeNewsletterCampaignsApi] });
    const storage = TestBed.inject(DOCUMENT).defaultView?.sessionStorage;
    storage?.setItem('bx_fake_admin_session', FAKE_ADMIN.id);
    const outbox = TestBed.inject(FakeOutboxApi);
    const campaign = TestBed.inject(FakeNewsletterCampaignsApi);
    const query: CampaignRecipientQuery = {
      entry: 'outbox',
      campaignId: '018f0000-0000-7000-8000-0000000000c5',
      page: 5,
      size: 50,
      sending: '',
      report: '',
    };
    const page = await firstValueFrom(outbox.inspectRecipients(query));
    expect(
      await firstValueFrom(campaign.inspectRecipients({ ...query, entry: 'campaign' })),
    ).toEqual(page);
    expect(page).toMatchObject({ total: 240, page: 5, canSearch: true, retryAvailable: true });
    expect(page.items).toHaveLength(40);
    expect(
      page.items.slice(-2).map(row => [row.identity, row.address, row.subscriberId, row.name]),
    ).toEqual([
      ['anonymous', undefined, null, undefined],
      ['internal', undefined, null, undefined],
    ]);
    expect(
      await firstValueFrom(outbox.inspectRecipients({ ...query, sending: 'failed' })),
    ).toMatchObject({ total: 210 });
    expect(
      await firstValueFrom(campaign.inspectRecipients({ ...query, search: 'recipient.220@' })),
    ).toMatchObject({ total: 1 });
    const campaigns = await firstValueFrom(campaign.list(1, 50));
    for (const row of campaigns.items) {
      const result = await firstValueFrom(
        campaign.inspectRecipients({ ...query, campaignId: row.id }),
      );
      expect(result.retryAvailable).toBe(
        ['sending', 'paused', 'sent'].includes(row.status) && (row.counters?.failed ?? 0) > 0,
      );
    }
    storage?.setItem('bx_fake_admin_session', FAKE_EDITORIAL.id);
    await expect(firstValueFrom(outbox.inspectRecipients(query))).rejects.toMatchObject({
      status: 403,
    });
    await expect(firstValueFrom(campaign.inspectRecipients(query))).rejects.toMatchObject({
      status: 403,
    });
  });
});
