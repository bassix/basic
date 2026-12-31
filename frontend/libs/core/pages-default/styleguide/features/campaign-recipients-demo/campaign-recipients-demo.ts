import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { ApiError } from '@basic/api';
import { Button } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  CAMPAIGN_RECIPIENTS_STAGE,
  CampaignRecipients,
  syntheticRecipientCsv,
} from '@basic/contexts/newsletter';
import {
  type CampaignRecipient,
  type CampaignRecipientPage,
  type CampaignRecipientQuery,
  CampaignRecipientsApi,
} from '@basic/contexts/newsletter/api';
import { provideTranslocoScope, TranslocoPipe } from '@jsverse/transloco';
import { defer, map, type Observable, of, throwError } from 'rxjs';

import { ADMIN } from '../../../../features/admin-language/admin-translation-loader';
import { AdminHints } from '../../../../features/admin-layout/admin-hints';
import { STYLEGUIDE_SCOPE } from '../../styleguide-texts';

export const RECIPIENT_STAGES = [
  'outbox',
  'anonymous',
  'long',
  'erased',
  'empty',
  'error',
  'loading',
  'confirmation',
] as const;
export type RecipientStage = (typeof RECIPIENT_STAGES)[number];
const AT = '2026-11-24T12:30:00Z';
const STATES = ['sent', 'waiting', 'sending', 'failed', 'unknown', 'cancelled'] as const;
const ROWS: readonly CampaignRecipient[] = [
  ['Maya', 'Martin'],
  ['Jonas', 'Fischer'],
  ['Leila', 'Costa'],
  ['Oliver', 'Jansen'],
  ['Amara', 'Rossi'],
  ['Luca', 'Novak'],
].map(([first, last], index) => ({
  id: String(index + 1),
  identity: 'subscriber',
  name: `${first} ${last}`,
  address: `${first?.toLowerCase()}.${last?.toLowerCase()}@example.org`,
  sending: STATES[index] ?? 'sent',
  ...(index === 0 ? { acceptedAt: AT } : {}),
  ...(index === 3 ? { reason: 'smtp_550', attempts: 2 } : {}),
  ...(index === 4 ? { reason: 'claim_expired_twice', attempts: 1 } : {}),
}));

function rows(stage: string): readonly CampaignRecipient[] {
  const base = ROWS[0];
  if (!base) return [];
  switch (stage) {
    case 'empty':
      return [];
    case 'long':
      return [
        {
          ...base,
          name: 'Alexandra Maximiliana van der Linden-Silva',
          address: 'alexandra.maximiliana.van-der-linden-silva+community-news@example.org',
          sending: 'failed',
          reason: 'account_unverified',
          attempts: 12,
        },
      ];
    case 'erased':
      return [
        { id: 'erased', identity: 'erased', sending: 'failed', reason: 'suppressed', attempts: 1 },
        { id: 'internal', identity: 'internal', sending: 'sent', sink: true },
      ];
    default:
      return ROWS;
  }
}

/** Each subscription owns its retry state; every example is local, including simulated failure recovery. */
const LOADS = new WeakMap<CampaignRecipientQuery, Observable<CampaignRecipientPage>>();
const CLIENT: CampaignRecipientsApi = {
  access: (_entry, campaignId) => ({
    accountId: null,
    read: true,
    search: campaignId !== 'anonymous',
    subscriberNavigation: false,
    retry: campaignId === 'confirmation',
    export: campaignId === 'outbox',
  }),
  list: query => {
    const cached = LOADS.get(query);
    if (cached) return cached;
    let failed = false;
    const load = defer((): Observable<CampaignRecipientPage> => {
      if (query.campaignId === 'loading')
        return of({ items: [], total: 0, retryAvailable: false, loading: true });
      if (query.campaignId === 'error' && !failed) {
        failed = true;
        return throwError(() => new ApiError(503));
      }
      let items = rows(query.campaignId).filter(
        row =>
          (!query.sending || row.sending === query.sending) &&
          (!query.search ||
            (row.identity === 'subscriber' &&
              row.address?.toLowerCase().includes(query.search.toLowerCase()))) &&
          matchesReport(row, query),
      );
      const total = items.length;
      items = items.slice((query.page - 1) * query.size, query.page * query.size);
      return of({
        items:
          query.campaignId === 'anonymous'
            ? items.map(
                ({ address: _address, name: _name, href: _href, ...row }): CampaignRecipient => ({
                  ...row,
                  identity: 'anonymous',
                }),
              )
            : items,
        total,
        retryAvailable: query.campaignId === 'confirmation',
      });
    });
    LOADS.set(query, load);
    return load;
  },
  exportCsv: query =>
    CLIENT.list(query).pipe(
      map(page =>
        syntheticRecipientCsv(
          page.items
            .filter(row => row.identity === 'subscriber' && row.address)
            .map(row => [
              row.address ?? '',
              row.name ?? row.address ?? '',
              row.sending === 'sent'
                ? 'accepted'
                : row.sending === 'waiting'
                  ? 'queued'
                  : row.sending,
              row.reason ?? '',
              row.acceptedAt ?? '',
              row.report?.kind ?? 'none',
              row.report?.at ?? '',
              'Example campaign',
            ]),
        ),
      ),
    ),
  retryCampaign: () => of({ restarted: 0, skipped: 0 }),
};

function matchesReport(row: CampaignRecipient, query: CampaignRecipientQuery): boolean {
  return (
    !query.report ||
    (query.report === 'any'
      ? row.report !== undefined
      : query.report === 'none'
        ? row.report === undefined
        : row.report?.kind === query.report)
  );
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, CampaignRecipients, TranslocoPipe],
  providers: [
    provideTranslocoScope(
      STYLEGUIDE_SCOPE,
      { scope: 'admin', loader: ADMIN },
      {
        scope: 'mail',
        loader: {
          en: () => import('@basic/i18n/en/mail.json'),
          de: () => import('@basic/i18n/de/mail.json'),
          pl: () => import('@basic/i18n/pl/mail.json'),
          fr: () => import('@basic/i18n/fr/mail.json'),
          es: () => import('@basic/i18n/es/mail.json'),
          nl: () => import('@basic/i18n/nl/mail.json'),
          it: () => import('@basic/i18n/it/mail.json'),
        },
      },
    ),
    { provide: CampaignRecipientsApi, useValue: CLIENT },
    { provide: CAMPAIGN_RECIPIENTS_STAGE, useValue: true },
    AdminHints,
    { provide: AdminSession, useValue: { me: () => null } },
  ],
  selector: 'bx-campaign-recipients-demo',
  template: `@if ('mail.campaignRecipients.title' | transloco) {
    <h3>{{ 'styleguide.features.campaignRecipients.' + variant() | transloco }}</h3>
    <bx-button variant="secondary" (click)="opened.set(true)">{{ 'mail.campaignRecipients.open' | transloco }}</bx-button>
    <bx-campaign-recipients [entry]="variant() === 'outbox' ? 'outbox' : 'campaign'" [campaignId]="variant()"
      [campaignName]="'styleguide.features.campaignRecipients.' + (variant() === 'long' ? 'longName' : 'name') | transloco"
      [aggregate]="aggregate()" [(open)]="opened" />
    }`,
  styles: `@reference "#basic.css"; :host { @apply flex min-w-0 flex-col items-stretch gap-4; h3 { @apply text-headline-5; } bx-button { @apply max-w-full self-start; } }`,
})
export class CampaignRecipientsDemo {
  public readonly variant = input<RecipientStage>('outbox');
  protected readonly opened = signal(true);
  protected readonly aggregate = computed(() => {
    const items = rows(this.variant());
    return {
      selected: items.length,
      accepted: items.filter(row => row.sending === 'sent').length,
      failed: items.filter(row => row.sending === 'failed').length,
      skipped: 0,
    };
  });
  private readonly recipients = viewChild(CampaignRecipients);
  private confirmationShown = false;
  constructor() {
    afterRenderEffect(() => {
      const recipients = this.recipients();
      if (this.variant() === 'confirmation' && recipients && !this.confirmationShown) {
        recipients.askRetry();
        this.confirmationShown = true;
      }
    });
  }
}
