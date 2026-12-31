import { DOCUMENT, Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ModuleState, OutboxApi, type OutboxDetail, type OutboxPage } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { CampaignRecipients } from '@basic/contexts/newsletter';
import {
  AdminCampaignRecipientsApi,
  CAMPAIGN_RECIPIENT_SESSION,
  type CampaignRecipientQuery,
  type CampaignRecipientRead,
  CampaignRecipientsApi,
  NewsletterCampaignsApi,
  recipientParams,
} from '@basic/contexts/newsletter/api';
import { campaignInspector } from '@basic/contexts/newsletter/inspector';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { type Observable, of, Subject } from 'rxjs';

import { AdminOutbox } from '../../../../libs/core/contexts/email/admin/outbox';
import { polyfillDialog } from '../../../../libs/core/testing/dialog';
import { find, frame } from '../../../../libs/core/testing/dom';

@Component({
  selector: 'bx-admin-layout',
  imports: [RouterOutlet],
  template: '<h1>Outbox</h1><router-outlet />',
})
class Layout {}
@Component({ template: 'Subscriber' })
class Subscriber {}

const item: OutboxDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'contact-reply',
  createdAt: '2026-11-10T08:00:00+00:00',
  subject: 'Reply to visitor',
  sending: 'accepted',
  route: 'account',
  filing: 'failed',
  sourceType: 'contact',
  sourceId: '22222222-2222-4222-8222-222222222222',
  sourceLinkId: '33333333-3333-4333-8333-333333333333',
  snapshotAvailable: true,
  recipient: 'visitor@example.invalid',
  accountId: 'active',
  messageId: '<a@example.invalid>',
  sourceVersion: 5,
  timeline: [],
};

describe('Outbox campaign recipients', () => {
  beforeAll(polyfillDialog);
  const counts = { all: 41, problems: 7, waiting: 4, sent: 30, copy: 2 };
  const page: OutboxPage = {
    items: [item],
    total: 41,
    page: 1,
    pages: 2,
    counts,
    kinds: ['contact-reply', 'contact-assignment', 'password-reset-requests'],
  };
  async function render(
    manage: boolean,
    result: Observable<OutboxPage>,
    url: string,
    rights: readonly string[] = [],
  ) {
    const loadInspector = jest.fn(campaignInspector.useValue.load);
    const list = jest.fn(() => result);
    const inspectRecipients = jest.fn(
      (query: CampaignRecipientQuery): Observable<CampaignRecipientRead> => {
        const start = (query.page - 1) * query.size;
        return of({
          // Three rows exercise both table/card links; totals still reach recipients beyond row 200.
          items: Array.from(
            { length: Math.min(3, query.size, Math.max(0, 240 - start)) },
            (_, index): CampaignRecipientRead['items'][number] => ({
              id: 'row-' + (start + index + 1),
              identity: 'recipient',
              subscriberId: 'subscriber',
              address: 'reader' + (start + index + 1) + '@example.org',
              sending: 'failed',
              acceptedAt: null,
              route: null,
              deliveryReport: null,
              reason: 'smtp_550',
              attempts: 1,
            }),
          ),
          total: 240,
          page: query.page,
          pages: Math.ceil(240 / query.size),
          canSearch: true,
          retryAvailable: true,
        });
      },
    );
    const retry = jest.fn(
      (): Observable<{ restarted: number; skipped: number }> => of({ restarted: 1, skipped: 0 }),
    );
    const permissions = signal([
      'mail.outbox.read',
      ...(manage ? ['mail.outbox.manage'] : []),
      ...rights,
    ]);
    const account = signal('outbox-account');
    const generation = signal(1);
    TestBed.configureTestingModule({
      providers: [
        provideLocationMocks(),
        provideRouter([
          {
            path: '',
            component: Layout,
            children: [
              { path: 'email/outbox', component: AdminOutbox },
              { path: 'newsletter/subscribers/:id', component: Subscriber },
            ],
          },
        ]),
        {
          provide: campaignInspector.provide,
          useValue: { ...campaignInspector.useValue, load: loadInspector },
        },
        { provide: CampaignRecipientsApi, useClass: AdminCampaignRecipientsApi },
        { provide: CAMPAIGN_RECIPIENT_SESSION, useExisting: AdminSession },
        { provide: NewsletterCampaignsApi, useValue: { retry } },
        {
          provide: AdminSession,
          useValue: {
            can: (permission: string) => permissions().includes(permission),
            generation,
            me: () => ({ id: account() }),
          },
        },
        {
          provide: OutboxApi,
          useValue: {
            list,
            inspectRecipients,
          },
        },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    TestBed.inject(ModuleState).adopt(['newsletter']);
    await TestBed.inject(AdminLanguage).choose('en');
    TestBed.inject(DOCUMENT).defaultView?.localStorage.clear();
    TestBed.inject(Router).setUpLocationChangeListener();
    const harness = await RouterTestingHarness.create(url);
    await harness.fixture.whenStable();
    await frame();
    harness.fixture.detectChanges();
    return {
      harness,
      loadInspector,
      root: harness.fixture.nativeElement as HTMLElement,
      list,
      inspectRecipients,
      retry,
      permissions,
      router: TestBed.inject(Router),
      account,
    };
  }
  const campaign = {
    ...item,
    id: 'campaign-a',
    kind: 'newsletter',
    recipientCount: 240,
    aggregate: { selected: 240, accepted: 30, failed: 210, skipped: 0 },
  };
  const outerUrl =
    '/email/outbox?page=2&size=50&view=problems&q=Campaign&kind=newsletter&from=2026-11-01&to=2026-11-30&recipients-campaign-a=9#anchor';
  const settle = async (harness: RouterTestingHarness): Promise<void> => {
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
  };
  const opener = (root: HTMLElement, failed = false): HTMLButtonElement =>
    find(
      root,
      failed
        ? 'tbody td[data-type=badge] bx-button button'
        : 'tbody td[data-type=address] bx-button button',
    );
  const close = (root: HTMLElement): void =>
    find<HTMLButtonElement>(
      root,
      'bx-campaign-recipients bx-dialog:first-child [dialog-actions] bx-button:last-child button',
    ).click();

  it('keeps managed outbox inspection available without an active campaign link', async () => {
    const { root, harness, inspectRecipients } = await render(
      true,
      of({ ...page, items: [campaign] }),
      outerUrl,
    );
    TestBed.inject(ModuleState).adopt([]);
    await settle(harness);
    expect(root.querySelector('a[href^="/newsletter/campaigns/"]')).toBeNull();
    opener(root).click();
    await settle(harness);
    expect(inspectRecipients).toHaveBeenCalledWith(
      expect.objectContaining({ entry: 'outbox', campaignId: campaign.id }),
    );
    expect(root.querySelector('bx-campaign-recipients dialog[open]')).not.toBeNull();
  });

  it('keeps one instance, all/failed presets and row identity; reaches row 201 through the real adapter', async () => {
    const { root, harness, router, list, inspectRecipients, loadInspector } = await render(
      true,
      of({ ...page, items: [campaign] }),
      outerUrl,
    );
    expect(loadInspector).not.toHaveBeenCalled();
    expect(root.querySelector('bx-campaign-recipients')).toBeNull();
    expect(inspectRecipients).not.toHaveBeenCalled();
    const rowLink = find<HTMLAnchorElement>(root, 'tbody th a').getAttribute('href');
    expect(root.querySelector('td[data-type=address] bx-button')?.textContent).toContain(
      'View recipients',
    );
    expect(root.querySelector('tbody td[data-type=badge] bx-button')?.textContent).toContain(
      'Show failed mails',
    );
    expect(rowLink).toContain('/newsletter/campaigns/campaign-a');
    opener(root).click();
    await settle(harness);
    const instance = harness.fixture.debugElement.query(By.directive(CampaignRecipients))
      .componentInstance as CampaignRecipients;
    expect(root.querySelectorAll('bx-campaign-recipients')).toHaveLength(1);
    expect(router.url).toBe(outerUrl);
    expect(inspectRecipients).toHaveBeenLastCalledWith(
      expect.objectContaining({
        entry: 'outbox',
        campaignId: campaign.id,
        sending: '',
        page: 1,
        size: 25,
      }),
    );
    const query = inspectRecipients.mock.calls.at(-1)?.[0];
    if (!query) throw new Error('Missing inspection query');
    expect(recipientParams(query)).toEqual({ page: 1, limit: 25 });
    expect(root.querySelector('bx-campaign-recipients .campaign')?.textContent).toBe(
      campaign.subject,
    );
    find<HTMLButtonElement>(root, 'bx-campaign-recipients button[aria-label="Page 10"]').click();
    await settle(harness);
    find<HTMLButtonElement>(root, 'bx-campaign-recipients button[aria-label="Page 9"]').click();
    await settle(harness);
    expect(root.querySelector('bx-campaign-recipients tbody')?.textContent).toContain(
      'reader201@example.org',
    );
    expect(inspectRecipients).toHaveBeenLastCalledWith(expect.objectContaining({ page: 9 }));
    close(root);
    await settle(harness);
    opener(root, true).click();
    await settle(harness);
    expect(inspectRecipients).toHaveBeenLastCalledWith(
      expect.objectContaining({ sending: 'failed', page: 1 }),
    );
    const failedQuery = inspectRecipients.mock.calls.at(-1)?.[0];
    if (!failedQuery) throw new Error('Missing failed query');
    expect(recipientParams(failedQuery)).toEqual({ page: 1, limit: 25, sending: 'failed' });
    expect(
      harness.fixture.debugElement.query(By.directive(CampaignRecipients)).componentInstance,
    ).toBe(instance);
    expect(loadInspector).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
    expect(router.url).toBe(outerUrl);
    expect(find<HTMLAnchorElement>(root, 'bx-admin-outbox tbody th a').getAttribute('href')).toBe(
      rowLink,
    );
  });

  it.each(['permission', 'module'] as const)(
    'removes subscriber controls on %s loss while Outbox inspection stays open without send rights',
    async loss => {
      const { root, harness, router, permissions, inspectRecipients } = await render(
        true,
        of({ ...page, items: [campaign] }),
        outerUrl,
        ['newsletter.subscribers.read'],
      );
      opener(root).click();
      await settle(harness);
      const links = root.querySelectorAll<HTMLAnchorElement>(
        'bx-campaign-recipients tbody th a, bx-campaign-recipients .card-title a',
      );
      expect(links).toHaveLength(6);
      const link = links[0];
      if (!link) throw new Error('Missing subscriber link');
      const navigate = jest.spyOn(router, 'navigateByUrl');
      const requests = inspectRecipients.mock.calls.length;
      const access = TestBed.inject(CampaignRecipientsApi);
      expect(access.access('outbox', campaign.id)).toMatchObject({
        read: true,
        search: true,
        retry: false,
        subscriberNavigation: true,
      });
      if (loss === 'permission') permissions.set(['mail.outbox.read', 'mail.outbox.manage']);
      else TestBed.inject(ModuleState).adopt([]);
      // Click the still-rendered anchor before Angular updates the table and card views.
      for (const type of ['click', 'auxclick']) {
        const click = new MouseEvent(type, { bubbles: true, cancelable: true });
        link.dispatchEvent(click);
        expect(click.defaultPrevented).toBe(true);
      }
      expect(navigate).not.toHaveBeenCalled();
      await settle(harness);
      expect(root.querySelectorAll('bx-campaign-recipients a')).toHaveLength(0);
      expect(root.querySelector('bx-campaign-recipients dialog[open]')).not.toBeNull();
      expect(root.querySelector('bx-campaign-recipients tbody')?.textContent).toContain(
        'reader1@example.org',
      );
      expect(root.querySelector('bx-campaign-recipients bx-search-field')).not.toBeNull();
      expect(access.access('outbox', campaign.id)).toMatchObject({
        read: true,
        search: true,
        retry: false,
        subscriberNavigation: false,
      });
      expect(inspectRecipients).toHaveBeenCalledTimes(requests);
      expect(router.url).toBe(outerUrl);
      expect(TestBed.inject(Location).getState()).not.toHaveProperty('bxCampaignRecipients');
    },
  );

  it('shows truthful counts to readers without granting manage, send or subscriber rights', async () => {
    const { root, inspectRecipients, permissions, harness } = await render(
      false,
      of({
        ...page,
        items: [campaign, item],
      }),
      outerUrl,
      ['newsletter.campaigns.send', 'newsletter.subscribers.read'],
    );
    expect(root.querySelector('tbody td[data-type=address]')?.textContent?.trim()).toBe(
      '240 recipients',
    );
    expect(root.querySelectorAll('tbody bx-button')).toHaveLength(0);
    expect(root.querySelector('tbody')?.textContent).not.toContain(item.recipient);
    expect(inspectRecipients).not.toHaveBeenCalled();
    permissions.set(['mail.outbox.read', 'mail.outbox.manage']);
    await settle(harness);
    opener(root).click();
    await settle(harness);
    expect(root.querySelector('bx-campaign-recipients tbody')?.textContent).toContain(
      'reader1@example.org',
    );
    expect(root.querySelector('bx-campaign-recipients tbody a')).toBeNull();
    expect(
      root.querySelector('bx-campaign-recipients [dialog-actions]')?.textContent,
    ).not.toContain('Retry failed');
  });

  it('uses fresh recipient counters after retry removes the campaign from Problems', async () => {
    const aggregate = { selected: 3, accepted: 0, failed: 3, skipped: 0 };
    const { root, harness, list, inspectRecipients, retry } = await render(
      true,
      of({ ...page, items: [{ ...campaign, aggregate }] }),
      '/email/outbox?view=problems',
      ['newsletter.campaigns.send'],
    );
    const recipients: CampaignRecipientRead = {
      items: [],
      total: 3,
      page: 1,
      pages: 1,
      aggregate,
      canSearch: true,
      retryAvailable: true,
    };
    inspectRecipients.mockReturnValue(of(recipients));
    opener(root, true).click();
    await settle(harness);
    expect(root.querySelector('bx-campaign-recipients .context')?.textContent).toContain(
      '3 failed',
    );
    list.mockReturnValue(of({ ...page, items: [], total: 0, pages: 0 }));
    inspectRecipients.mockReturnValue(
      of({
        ...recipients,
        total: 0,
        aggregate: { ...aggregate, failed: 0 },
        retryAvailable: false,
      }),
    );
    retry.mockReturnValue(of({ restarted: 3, skipped: 0 }));
    find<HTMLButtonElement>(
      root,
      'bx-campaign-recipients bx-dialog:first-child [dialog-actions] bx-button:first-child button',
    ).click();
    await settle(harness);
    find<HTMLButtonElement>(
      root,
      'bx-campaign-recipients bx-dialog:nth-child(2) [dialog-actions] bx-button:last-child button',
    ).click();
    await settle(harness);
    expect(retry).toHaveBeenCalledWith('campaign-a');
    expect(root.querySelector('tbody')).toBeNull();
    expect(root.querySelector('bx-campaign-recipients dialog[open]')).not.toBeNull();
    expect(root.querySelector('bx-campaign-recipients .context')?.textContent).toContain(
      '0 failed',
    );
  });

  it('restores Close/Escape focus, preserves nested confirmation focus and refreshes the parent after a closed retry', async () => {
    const { root, harness, router, list, retry } = await render(
      true,
      of({ ...page, items: [campaign] }),
      outerUrl,
      ['newsletter.campaigns.send'],
    );
    const button = opener(root);
    button.focus();
    button.click();
    await settle(harness);
    const retryButton = find<HTMLButtonElement>(
      root,
      'bx-campaign-recipients bx-dialog:first-child [dialog-actions] bx-button:first-child button',
    );
    retryButton.focus();
    retryButton.click();
    await settle(harness);
    const confirmation = find<HTMLDialogElement>(
      root,
      'bx-campaign-recipients bx-dialog:nth-child(2) dialog',
    );
    confirmation.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle(harness);
    expect(root.ownerDocument.activeElement).toBe(retryButton);
    close(root);
    await settle(harness);
    expect(root.ownerDocument.activeElement).toBe(button);
    button.click();
    await settle(harness);
    find(root, 'bx-campaign-recipients bx-dialog:first-child dialog').dispatchEvent(
      new Event('cancel', { cancelable: true }),
    );
    await settle(harness);
    expect(root.ownerDocument.activeElement).toBe(button);
    button.click();
    await settle(harness);
    retryButton.click();
    await settle(harness);
    const pending = new Subject<{ restarted: number; skipped: number }>();
    retry.mockReturnValue(pending);
    find<HTMLButtonElement>(
      root,
      'bx-campaign-recipients bx-dialog:nth-child(2) [dialog-actions] bx-button:last-child button',
    ).click();
    await settle(harness);
    close(root);
    await settle(harness);
    pending.next({ restarted: 1, skipped: 0 });
    pending.complete();
    await settle(harness);
    expect(list).toHaveBeenCalledTimes(2);
    expect(router.url).toBe(outerUrl);
    expect(root.querySelector('bx-campaign-recipients dialog[open]')).toBeNull();
    // If a reload removed the original opener, the parent heading is the safe fallback.
    opener(root).click();
    await settle(harness);
    list.mockReturnValue(of({ ...page, items: [] }));
    (
      harness.fixture.debugElement.query(By.directive(CampaignRecipients))
        .componentInstance as CampaignRecipients
    ).changed.emit();
    await settle(harness);
    close(root);
    await settle(harness);
    expect(root.ownerDocument.activeElement).toBe(root.querySelector('h1'));
    expect(router.url).toBe(outerUrl);
  });

  it.each(['same', 'account', 'permission'] as const)(
    'restores subscriber Back only with the current %s authorization',
    async mode => {
      const { root, harness, router, account, permissions, inspectRecipients } = await render(
        true,
        of({ ...page, items: [campaign] }),
        outerUrl,
        ['newsletter.subscribers.read'],
      );
      opener(root, true).click();
      await settle(harness);
      find<HTMLButtonElement>(root, 'bx-campaign-recipients button[aria-label="Page 10"]').click();
      await settle(harness);
      find<HTMLButtonElement>(root, 'bx-campaign-recipients button[aria-label="Page 9"]').click();
      await settle(harness);
      find<HTMLAnchorElement>(root, 'bx-campaign-recipients tbody a').click();
      await settle(harness);
      expect(router.url).toBe('/newsletter/subscribers/subscriber');
      if (mode === 'account') account.set('other-account');
      if (mode === 'permission') permissions.set(['mail.outbox.read']);
      const before = inspectRecipients.mock.calls.length;
      TestBed.inject(Location).back();
      await frame();
      await settle(harness);
      expect(router.url).toBe(outerUrl);
      expect(root.querySelectorAll('bx-campaign-recipients dialog[open]')).toHaveLength(
        mode === 'same' ? 1 : 0,
      );
      if (mode === 'same') {
        expect(inspectRecipients).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 9, sending: 'failed' }),
        );
        expect(root.querySelector('bx-campaign-recipients tbody')?.textContent).toContain(
          'reader201@example.org',
        );
      } else expect(inspectRecipients).toHaveBeenCalledTimes(before);
    },
  );
});
