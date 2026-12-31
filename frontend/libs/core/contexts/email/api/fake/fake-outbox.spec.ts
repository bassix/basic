import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { type AdminMe } from '@basic/contexts/accounts/api';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import { FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';
import { FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL } from '../../../accounts/api/fake/fake-auth';

import { FakeOutboxApi } from './fake-outbox';

function setup(account: AdminMe = FAKE_ADMIN): FakeOutboxApi {
  TestBed.configureTestingModule({
    providers: [
      FakeOutboxApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  TestBed.inject(DOCUMENT).defaultView?.sessionStorage.setItem('bx_fake_admin_session', account.id);
  return TestBed.inject(FakeOutboxApi);
}

describe('FakeOutboxApi', () => {
  it.each([FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL])(
    'slices the complete scoped result for $displayName without expanding aggregates',
    async account => {
      const api = setup(account);
      const all = await firstValueFrom(api.list({ limit: 100 }));
      for (const limit of [1, 20, 25, 50, 100, 999]) {
        const size = Math.min(100, limit);
        const seen: string[] = [];
        for (let page = 1; page <= Math.ceil(all.total / size); page++) {
          const result = await firstValueFrom(api.list({ limit, page }));
          expect(result).toMatchObject({
            total: all.total,
            counts: all.counts,
            page,
            pages: Math.ceil(all.total / size),
          });
          expect(result.items).toEqual(all.items.slice((page - 1) * size, page * size));
          seen.push(...result.items.map(row => row.id));
        }
        expect(seen).toEqual(all.items.map(row => row.id));
      }
      const legacy = await firstValueFrom(api.list({ sending: 'failed', limit: 1, page: 2 }));
      const problems = await firstValueFrom(api.list({ view: 'problems', limit: 1, page: 2 }));
      expect(legacy).toEqual(problems);
    },
  );
  it('filters before counts, applies views before pagination, and carries the full failure catalogue', async () => {
    const api = setup();
    const all = await firstValueFrom(api.list({ limit: 100 }));
    expect(all.total).toBe(20);
    expect(all.counts).toEqual({ all: 20, problems: 7, waiting: 4, sent: 8, copy: 2 });
    const problems = await firstValueFrom(api.list({ view: 'problems', limit: 2, page: 2 }));
    expect(problems.counts).toEqual(all.counts);
    expect(problems.total).toBe(7);
    expect(problems.items.map(row => row.id)).toEqual(
      all.items
        .filter(
          row =>
            ['failed', 'unknown'].includes(row.sending) ||
            row.deliveryReport !== null ||
            (row.aggregate?.failed ?? 0) > 0,
        )
        .slice(2, 4)
        .map(row => row.id),
    );
    const narrow = await firstValueFrom(
      api.list({
        q: 'Quote',
        kind: 'contact-reply',
        from: all.items[2]?.createdAt.slice(0, 10),
        to: all.items[2]?.createdAt.slice(0, 10),
      }),
    );
    expect(narrow.total).toBe(1);
    expect(narrow.counts).toEqual({ all: 1, problems: 1, waiting: 0, sent: 0, copy: 0 });
    expect(
      Object.values(all.kindGroups ?? {})
        .flat()
        .sort(),
    ).toEqual([...(all.kinds ?? [])].sort());
    expect(all.kinds).toEqual(
      expect.arrayContaining(['contact-assignment', 'password-reset-requests']),
    );
    expect(all.items.map(row => row.failureReason)).toEqual(
      expect.arrayContaining(['smtp_550', 'transport_error']),
    );
    const campaign = all.items.find(row => row.kind === 'newsletter');
    expect(campaign?.recipientCount).toBe(240);
    expect(campaign).not.toHaveProperty('recipient');
    const recipients = await firstValueFrom(
      api.inspectRecipients({
        entry: 'outbox',
        campaignId: campaign?.id ?? '',
        page: 10,
        size: 25,
        sending: '',
        report: '',
      }),
    );
    expect(recipients).toMatchObject({ total: 240, page: 10, pages: 10 });
    expect(recipients.items).toHaveLength(15);
    const bounced = all.items.find(row => row.deliveryReport?.kind === 'bounced');
    const detail = await firstValueFrom(api.get(bounced?.id ?? ''));
    expect(detail.delivery?.map(event => event.state)).toEqual(['accepted', 'bounced']);
    expect(detail.timeline).toEqual(detail.delivery);
    const internal = all.items.find(row => row.recipientRole === 'internal');
    expect(internal).not.toHaveProperty('recipient');
    expect((await firstValueFrom(api.get(internal?.id ?? ''))).resendSource).not.toHaveProperty(
      'recipient',
    );
    expect((await firstValueFrom(api.list({ q: 'nothing matches' }))).counts?.all).toBe(0);
    expect((await firstValueFrom(api.list({ from: '2099-01-01' }))).total).toBe(0);
  });
  it.each([FAKE_CONTACT, FAKE_EDITORIAL])(
    'projects only permitted kinds for $displayName and searches subjects only',
    async account => {
      const api = setup(account);
      const page = await firstValueFrom(api.list({ limit: 100 }));
      expect(page.kindGroups).toEqual(
        account === FAKE_CONTACT
          ? { contact: ['contact-operator', 'contact-confirmation', 'contact-reply'] }
          : { comments: ['comment-notification'] },
      );
      expect(page.total).toBeGreaterThan(0);
      for (const row of page.items) {
        const detail = await firstValueFrom(api.get(row.id));
        for (const key of [
          'recipient',
          'recipientName',
          'recipientRole',
          'failureReason',
          'delivery',
          'timeline',
          'resendSource',
          'sourceVersion',
          'messageId',
        ])
          expect(detail).not.toHaveProperty(key);
        expect(row.snapshotAvailable).toBe(false);
      }
      expect((await firstValueFrom(api.list({ q: 'visitor' }))).total).toBe(0);
      await expect(
        firstValueFrom(
          api.inspectRecipients({
            entry: 'outbox',
            campaignId: 'any',
            page: 1,
            size: 25,
            sending: '',
            report: '',
          }),
        ),
      ).rejects.toEqual(new ApiError(403));
      await expect(firstValueFrom(api.preview('any'))).rejects.toEqual(new ApiError(403));
      await expect(firstValueFrom(api.eml('any'))).rejects.toEqual(new ApiError(403));
      await expect(firstValueFrom(api.resend('any', 1))).rejects.toEqual(new ApiError(403));
      await expect(firstValueFrom(api.archiveRetry('any'))).rejects.toEqual(new ApiError(403));
      await expect(firstValueFrom(api.get('00000000-0000-4000-9000-000000000010'))).rejects.toEqual(
        new ApiError(404),
      );
    },
  );
});
