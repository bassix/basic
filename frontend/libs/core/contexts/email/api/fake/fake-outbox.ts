import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import labels from '@basic/i18n/en/mail.json';
import { type Observable, of, throwError } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import {
  fakeRecipientExport,
  fakeRecipientRead,
} from '../../../../api/fake/fake-campaign-recipients';
import { fakeSignedIn } from '../../../accounts/api/fake/fake-auth';
import {
  OutboxApi,
  type OutboxDetail,
  type OutboxEvent,
  type OutboxPage,
  type OutboxPreview,
  type OutboxQuery,
  type OutboxView,
} from '../outbox';
import { type CampaignRecipientQuery, type CampaignRecipientRead } from '../outbox-recipients';

const SERVICE = ['contact-operator', 'contact-confirmation', 'contact-reply'];
const EDITORIAL = ['comment-notification'];
const GROUPS = {
  admin: [
    'invitation',
    'staff-access-granted',
    'account-email-change',
    'account-email-changed',
    'account-exists-staff',
    'password-reset',
    'password-reset-notice',
    'password-changed',
    'password-reset-requests',
  ],
  email: ['mail-account-test', 'system-notice'],
  contact: [...SERVICE, 'contact-assignment'],
  comments: EDITORIAL,
  customers: [
    'account-confirm',
    'account-invitation',
    'account-reactivated',
    'account-exists',
    'account-closed',
  ],
  newsletter: ['newsletter_confirm', 'newsletter'],
};

const SAMPLES: readonly (readonly [string | null, Partial<OutboxDetail>?])[] = [
  ['Your consultation on Friday'],
  ['Test: contact form received', { route: 'sink', filing: 'skipped' }],
  ['Quote for the new roof', { sending: 'failed', failureReason: 'smtp_550' }],
  ['Appointment confirmation', { sending: 'failed', failureReason: 'transport_error' }],
  ['Invoice 2026-114', { sending: 'unknown', failureReason: 'claim_expired_twice' }],
  ['Your requested brochure', { deliveryReport: { kind: 'bounced', at: '' } }],
  ['Updated opening hours', { deliveryReport: { kind: 'delayed', at: '' } }],
  ['Partnership proposal', { deliveryReport: { kind: 'policy', at: '' } }],
  ['We received your enquiry', { sending: 'queued', filing: 'pending' }],
  ['Your invitation', { kind: 'invitation', sending: 'cancelled', snapshotAvailable: false }],
  ['Planned maintenance', { sending: 'paused', kind: 'system-notice' }],
  ['Your booking is confirmed', { filing: 'failed', failureReason: 'sent_search_uncertain' }],
  [
    'Year in review',
    {
      id: '018f0000-0000-7000-8000-0000000000c5',
      kind: 'newsletter',
      sending: 'sent',
      sourceType: 'newsletter',
      sourceId: '018f0000-0000-7000-8000-0000000000c5',
      recipientCount: 240,
      snapshotAvailable: false,
      filing: 'unavailable',
      aggregate: { selected: 240, accepted: 30, failed: 210, skipped: 0 },
    },
  ],
  [null, { kind: 'password-reset-requests', snapshotAvailable: false }],
  [
    'Follow-up to your detailed enquiry about the renovation schedule, materials, delivery dates and the appointment with our planning team next month',
  ],
  [
    'A contact request has been assigned to you',
    {
      kind: 'contact-assignment',
      recipientRole: 'internal',
      snapshotAvailable: false,
    },
  ],
  ['Your contact request', { kind: 'contact-confirmation', filing: 'unknown' }],
  ['A new comment needs attention', { kind: 'comment-notification', recipientRole: 'internal' }],
  ['Scheduled follow-up', { sending: 'scheduled', filing: 'pending' }],
  ['Sending your requested documents', { sending: 'sending', filing: 'pending' }],
];

function inView(row: OutboxDetail, view: OutboxView): boolean {
  const problem =
    ['failed', 'unknown'].includes(row.sending) ||
    ['bounced', 'policy', 'delayed'].includes(row.deliveryReport?.kind ?? '') ||
    (row.aggregate?.failed ?? 0) + (row.aggregate?.unknown ?? 0) > 0;
  const sent = ['accepted', 'sent'].includes(row.sending) && !problem;
  return {
    all: true,
    problems: problem,
    waiting: ['queued', 'scheduled', 'sending', 'paused'].includes(row.sending),
    sent,
    copy: sent && ['failed', 'unknown'].includes(row.filing),
  }[view];
}

@Injectable()
export class FakeOutboxApi extends OutboxApi {
  public exportRecipients(query: CampaignRecipientQuery): Observable<Blob> {
    try {
      return of(fakeRecipientExport({ ...query, entry: 'outbox' }, fakeSignedIn(this.storage)));
    } catch (error) {
      return throwError(() => error);
    }
  }

  public inspectRecipients(query: CampaignRecipientQuery): Observable<CampaignRecipientRead> {
    try {
      return of(fakeRecipientRead({ ...query, entry: 'outbox' }, fakeSignedIn(this.storage)));
    } catch (error: unknown) {
      return throwError(() => error);
    }
  }

  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage;
  private rows: readonly OutboxDetail[] = SAMPLES.map(([subject, sample], index) => {
    const at = new Date(Date.now() - (index + 1) * 3600000).toISOString();
    const row: OutboxDetail = {
      id: `00000000-0000-4000-9000-${String(index + 1).padStart(12, '0')}`,
      kind: 'contact-reply',
      createdAt: at,
      subject,
      sending: 'accepted',
      filing: 'stored',
      sourceType: 'contact',
      sourceId: '00000000-0000-4000-9000-000000000001',
      sourceLinkId: '00000000-0000-4000-9000-000000000001',
      snapshotAvailable: true,
      route: 'account',
      deliveryReport: null,
      ...sample,
    };
    const report = row.deliveryReport
      ? {
          ...row.deliveryReport,
          at: new Date(Date.parse(at) + 60000).toISOString(),
        }
      : null;
    const recipient = row.aggregate
      ? {}
      : row.recipientRole
        ? { recipientRole: row.recipientRole }
        : { recipient: `visitor${index + 1}@example.invalid` };
    const delivery: OutboxEvent[] = [
      {
        at,
        dimension: 'sending',
        state: row.sending,
        reason: row.failureReason ?? null,
      },
    ];
    if (report)
      delivery.push({
        at: report.at,
        dimension: 'delivery',
        state: report.kind,
      });
    return {
      ...row,
      ...recipient,
      deliveryReport: report,
      acceptedAt: ['accepted', 'sent'].includes(row.sending) ? at : null,
      accountId: 'fake-mail-account',
      messageId: `<demo-${index + 1}@example.invalid>`,
      sourceVersion: 1,
      resendSource: { subject: row.subject ?? '', version: 1, ...recipient },
      delivery,
      timeline: delivery,
    };
  });

  private kindGroups(): Readonly<Record<string, readonly string[]>> {
    const permissions = fakeSignedIn(this.storage)?.permissions ?? [];
    if (permissions.includes('mail.outbox.manage')) return GROUPS;
    return {
      ...(permissions.includes('mail.status.read.service') ? { contact: SERVICE } : {}),
      ...(permissions.includes('mail.status.read.editorial') ? { comments: EDITORIAL } : {}),
    };
  }

  private allowed(): readonly OutboxDetail[] {
    if (fakeSignedIn(this.storage)?.permissions.includes('mail.outbox.manage')) return this.rows;
    const kinds = Object.values(this.kindGroups()).flat();
    return this.rows.filter(row => kinds.includes(row.kind));
  }

  private project(row: OutboxDetail): OutboxDetail {
    if (fakeSignedIn(this.storage)?.permissions.includes('mail.outbox.manage')) return row;
    const {
      id,
      kind,
      createdAt,
      subject,
      sending,
      filing,
      sourceType,
      sourceId,
      sourceLinkId,
      route,
      deliveryReport,
    } = row;
    return {
      id,
      kind,
      createdAt,
      subject,
      sending,
      filing,
      sourceType,
      sourceId,
      sourceLinkId,
      route,
      deliveryReport,
      snapshotAvailable: false,
    };
  }
  public list(query: OutboxQuery): Observable<OutboxPage> {
    const manage = fakeSignedIn(this.storage)?.permissions.includes('mail.outbox.manage');
    const needle = query.q?.trim().toLowerCase() ?? '';
    const filtered = this.allowed().filter(
      row =>
        (!needle ||
          [row.subject ?? '', ...(manage ? [row.recipient ?? ''] : [])].some(value =>
            value.toLowerCase().includes(needle),
          )) &&
        (!query.kind || row.kind === query.kind) &&
        (!query.from || row.createdAt.slice(0, 10) >= query.from) &&
        (!query.to || row.createdAt.slice(0, 10) <= query.to),
    );
    const counts = {
      all: filtered.length,
      problems: 0,
      waiting: 0,
      sent: 0,
      copy: 0,
    };
    for (const view of ['problems', 'waiting', 'sent', 'copy'] as const)
      counts[view] = filtered.filter(row => inView(row, view)).length;
    const view = query.sending === 'failed' ? 'problems' : (query.view ?? 'all');
    const matching = filtered.filter(
      row =>
        inView(row, view) &&
        (!query.sending || query.sending === 'failed' || row.sending === query.sending) &&
        (!query.filing || row.filing === query.filing),
    );
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 25) || 1));
    const page = Math.min(100000, Math.max(1, Math.floor(query.page ?? 1) || 1));
    return fakeResponse(
      {
        items: matching.slice((page - 1) * limit, page * limit).map(row => this.project(row)),
        total: matching.length,
        page,
        pages: Math.ceil(matching.length / limit),
        counts,
        kindGroups: this.kindGroups(),
        kinds: Object.keys(labels.kindLabel).filter(kind => kind !== 'other'),
      },
      this.options,
    );
  }
  public get(id: string): Observable<OutboxDetail> {
    const row = this.allowed().find(value => value.id === id);
    return row
      ? fakeResponse(this.project(row), this.options)
      : fakeFailure(new ApiError(404), this.options);
  }
  public preview(id: string): Observable<OutboxPreview> {
    return this.managed({
      subject: this.rows.find(row => row.id === id)?.subject ?? '',
      html: '<!doctype html><html><body><p>Your message was received.</p></body></html>',
      text: 'Your message was received.',
      headers: {
        'Message-ID': this.rows.find(row => row.id === id)?.messageId ?? '',
      },
    });
  }

  public eml(_id: string): Observable<Blob> {
    return this.managed(
      new Blob(['Subject: Re: Your message\r\n\r\nYour message was received.'], {
        type: 'message/rfc822',
      }),
    );
  }

  public resend(_id: string, _version: number): Observable<{ readonly intentId: string }> {
    return this.managed({ intentId: 'demo-new-intent' });
  }
  public archiveRetry(
    id: string,
  ): Observable<{ readonly archiveId: string; readonly status: string }> {
    if (!fakeSignedIn(this.storage)?.permissions.includes('mail.outbox.manage'))
      return fakeFailure(new ApiError(403), this.options);
    const row = this.rows.find(row => row.id === id);
    if (
      !row ||
      row.aggregate ||
      ![
        'contact-operator',
        'contact-confirmation',
        'contact-reply',
        'mail-account-test',
        'comment-notification',
        'system-notice',
      ].includes(row.kind) ||
      !row.snapshotAvailable ||
      row.sending !== 'accepted' ||
      !['failed', 'unknown'].includes(row.filing)
    )
      return fakeFailure(new ApiError(409), this.options);
    this.rows = this.rows.map(row => (row.id === id ? { ...row, filing: 'pending' } : row));
    return this.managed({ archiveId: id, status: 'pending' });
  }
  private managed<T>(value: T): Observable<T> {
    return fakeSignedIn(this.storage)?.permissions.includes('mail.outbox.manage')
      ? fakeResponse(value, this.options)
      : fakeFailure(new ApiError(403), this.options);
  }
}
