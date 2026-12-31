import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { type Observable, of, throwError } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import { fakeSignedIn } from '../../../accounts/api/fake/fake-auth';
import { type CampaignRecipientQuery, type CampaignRecipientRead } from '../campaign-recipients';
import {
  CAMPAIGN_STATUSES,
  type CampaignAudience,
  type CampaignDetail,
  type CampaignDraft,
  type CampaignNameVariant,
  type CampaignPage,
  type CampaignPreview,
  type CampaignStatus,
  type CampaignVersion,
  campaignLimit,
  NewsletterCampaignsApi,
} from '../newsletter-campaigns';

import { fakeRecipientExport, fakeRecipientRead } from './fake-campaign-recipients';

const COUNTERS = {
  selected: 0,
  queued: 0,
  sending: 0,
  accepted: 0,
  failed: 0,
  suppressed: 0,
  skipped: 0,
  unknown: 0,
};

/** In-memory campaigns for specs and the development build of the admin: the same states and refusals as the server. */
@Injectable()
export class FakeNewsletterCampaignsApi extends NewsletterCampaignsApi {
  private readonly storage = fakeSessionStorage();
  private campaigns: CampaignDetail[] = [
    this.make('018f0000-0000-7000-8000-0000000000c1', 'Autumn news', 'draft', {
      en: { subject: 'Autumn news', preheader: 'Three things', body: 'Hello **world**' },
    }),
    {
      ...this.make('018f0000-0000-7000-8000-0000000000c2', 'Winter sale', 'scheduled', {
        en: { subject: 'Winter sale starts', preheader: '', body: 'Sale.' },
      }),
      scheduledAt: '2026-12-01T09:00:00+01:00',
      expectedRecipients: 128,
    },
    this.make('018f0000-0000-7000-8000-0000000000c3', 'Spring digest', 'sending', {
      en: { subject: 'Spring digest', preheader: '', body: 'Digest.' },
    }),
    {
      ...this.make('018f0000-0000-7000-8000-0000000000c4', 'Summer notes', 'paused', {
        en: { subject: 'Summer notes', preheader: '', body: 'Notes.' },
      }),
      pausedReason: 'newsletter_held',
    },
    {
      ...this.make(
        '018f0000-0000-7000-8000-0000000000c6',
        'Quarterly customer newsletter for the extended partner network, including the very long campaign name that must wrap',
        'draft',
        {
          en: {
            subject:
              'A very long subject line that goes on and on to prove it is truncated in the inbox line and complete here',
            preheader: 'Preview',
            body: 'Hello.',
          },
        },
      ),
      tested: true,
      testedAt: '2026-11-17T10:00:00+00:00',
    },
    {
      ...this.make('018f0000-0000-7000-8000-0000000000c5', 'Year in review', 'sent', {
        en: { subject: 'Year in review', preheader: '', body: 'Review.' },
      }),
      counters: { ...COUNTERS, selected: 240, accepted: 30, failed: 210 },
    },
    ...Array.from({ length: 24 }, (_, index) =>
      this.make(
        `demo-campaign-${index}`,
        `${['Café and culture', 'Regional partner update', 'Research notes', 'Community events'][index % 4]} · ${index + 1}`,
        index === 1 ? 'draft' : (CAMPAIGN_STATUSES[index % CAMPAIGN_STATUSES.length] ?? 'draft'),
        index === 0
          ? {}
          : index === 1
            ? { en: { subject: '', preheader: '', body: 'A first draft without a subject.' } }
            : {
                en: {
                  subject: `News from our community · ${index + 1}`,
                  preheader: '',
                  body: 'Our latest projects and upcoming events.',
                },
                ...(index % 2 === 0
                  ? {
                      de: {
                        subject: 'Neuigkeiten für unsere Gäste',
                        preheader: '',
                        body: 'Projekte und Veranstaltungen.',
                      },
                    }
                  : {
                      fr: {
                        subject: 'Les nouvelles de notre communauté',
                        preheader: '',
                        body: 'Projets et rencontres.',
                      },
                    }),
              },
      ),
    ),
  ];

  public exportRecipients(query: CampaignRecipientQuery): Observable<Blob> {
    try {
      return of(fakeRecipientExport({ ...query, entry: 'campaign' }, fakeSignedIn(this.storage)));
    } catch (error) {
      return throwError(() => error);
    }
  }

  public inspectRecipients(query: CampaignRecipientQuery): Observable<CampaignRecipientRead> {
    try {
      const result = fakeRecipientRead({ ...query, entry: 'campaign' }, fakeSignedIn(this.storage));
      const campaign = this.campaigns.find(row => row.id === query.campaignId);
      return of({
        ...result,
        retryAvailable:
          result.retryAvailable &&
          campaign !== undefined &&
          ['sending', 'paused', 'sent'].includes(campaign.status) &&
          (campaign.counters?.failed ?? 0) > 0,
      });
    } catch (error: unknown) {
      return throwError(() => error);
    }
  }

  public list(page = 1, limit?: number): Observable<CampaignPage> {
    const size = campaignLimit(limit);
    const pages = Math.max(1, Math.ceil(this.campaigns.length / size));
    const current = Math.max(1, Math.min(page, pages));
    return of({
      items: this.campaigns.slice((current - 1) * size, current * size),
      total: this.campaigns.length,
      page: current,
      pages,
    });
  }

  public get(id: string): Observable<CampaignDetail> {
    return this.find(id);
  }

  public create(draft: CampaignDraft): Observable<CampaignDetail> {
    const created = this.make(
      `018f0000-0000-7000-8000-${String(this.campaigns.length + 1).padStart(12, '0')}`,
      draft.name,
      'draft',
      draft.content,
    );
    this.campaigns = [created, ...this.campaigns];
    return of(created);
  }

  public update(id: string, version: number, draft: CampaignDraft): Observable<CampaignDetail> {
    const current = this.campaigns.find(item => item.id === id);
    if (!current) return throwError(() => new ApiError(404));
    if (current.version !== version) {
      return throwError(() => new ApiError(409, { code: 'version_conflict' }));
    }
    if (current.status !== 'draft' && current.status !== 'scheduled') {
      return throwError(() => new ApiError(409, { code: 'state_conflict' }));
    }
    const { target, ...text } = draft;
    return this.replace({
      ...current,
      ...text,
      ...(target ? { target: { lists: target.lists, segment: null } } : {}),
      status: 'draft',
      scheduledAt: null,
      tested: false,
      version: current.version + 1,
    });
  }

  public duplicate(id: string): Observable<CampaignDetail> {
    const source = this.campaigns.find(item => item.id === id);
    if (!source) return throwError(() => new ApiError(404));
    return this.create({ name: `${source.name} (copy)`, content: source.content });
  }

  public preview(
    locale: string,
    version: CampaignVersion,
    nameVariant: CampaignNameVariant = 'sample',
  ): Observable<CampaignPreview> {
    if (!['sample', 'none'].includes(nameVariant)) {
      return throwError(() => new ApiError(422, { code: 'invalid_request' }));
    }
    const rendered = {
      ...version,
      subject: fakeSalutation(version.subject, nameVariant),
      body: fakeSalutation(version.body, nameVariant),
    };
    return of({
      locale,
      subject: rendered.subject,
      preheader: version.preheader,
      html: fakeMail(rendered),
      text: rendered.body,
    });
  }

  public testRecipients(): Observable<{ recipients: readonly string[]; max: number }> {
    return of({ recipients: ['office@example.invalid', 'press@example.invalid'], max: 5 });
  }

  public sendTest(
    id: string,
    _locale: string,
    recipients: readonly string[],
    nameVariant: CampaignNameVariant = 'sample',
  ): Observable<CampaignDetail & { queued: number }> {
    if (!['sample', 'none'].includes(nameVariant)) {
      return throwError(() => new ApiError(422, { code: 'invalid_request' }));
    }
    const current = this.campaigns.find(item => item.id === id);
    if (!current) return throwError(() => new ApiError(404));
    const tested = {
      ...current,
      tested: true,
      testedAt: '2026-11-14T10:00:00+00:00',
      testMail: { state: 'accepted' as const, reason: null },
    };
    this.campaigns = this.campaigns.map(item => (item.id === id ? tested : item));
    return of({ ...tested, queued: recipients.length });
  }

  public audience(): Observable<CampaignAudience> {
    return of({
      recipients: 3,
      fallback: 1,
      perHour: 600,
      estimatedMinutes: 1,
      languages: { en: 2, fr: 1 },
    });
  }

  public schedule(
    id: string,
    scheduledAt: string,
    expectedRecipients: number,
  ): Observable<CampaignDetail> {
    const current = this.campaigns.find(item => item.id === id);
    if (!current) return throwError(() => new ApiError(404));
    if (current.testRequired && !current.tested) {
      return throwError(
        () =>
          new ApiError(409, {
            code: 'state_conflict',
            violations: [{ field: 'status', code: 'test_required' }],
          }),
      );
    }
    if (expectedRecipients !== 3) {
      return throwError(
        () =>
          new ApiError(409, {
            code: 'state_conflict',
            violations: [{ field: 'expectedRecipients', code: 'count_changed' }],
          }),
      );
    }
    return this.replace({
      ...current,
      status: 'scheduled',
      scheduledAt,
      expectedRecipients,
      counters: COUNTERS,
      version: current.version + 1,
    });
  }

  public pause(id: string): Observable<CampaignDetail> {
    return this.move(id, 'sending', 'paused');
  }

  public resume(id: string): Observable<CampaignDetail> {
    return this.move(id, 'paused', 'sending');
  }

  public cancel(id: string): Observable<CampaignDetail> {
    const current = this.campaigns.find(item => item.id === id);
    if (!current) return throwError(() => new ApiError(404));
    if (!['scheduled', 'sending', 'paused'].includes(current.status)) {
      return throwError(
        () =>
          new ApiError(409, {
            code: 'state_conflict',
            violations: [{ field: 'status', code: 'campaign_not_cancellable' }],
          }),
      );
    }
    return this.replace({ ...current, status: 'cancelled', version: current.version + 1 });
  }

  private move(id: string, from: CampaignStatus, to: CampaignStatus): Observable<CampaignDetail> {
    const current = this.campaigns.find(item => item.id === id);
    if (!current) return throwError(() => new ApiError(404));
    if (current.status !== from) {
      return throwError(
        () =>
          new ApiError(409, {
            code: 'state_conflict',
            violations: [
              {
                field: 'status',
                code: from === 'sending' ? 'campaign_not_sending' : 'campaign_not_paused',
              },
            ],
          }),
      );
    }
    return this.replace({ ...current, status: to, version: current.version + 1 });
  }

  private find(id: string): Observable<CampaignDetail> {
    const found = this.campaigns.find(item => item.id === id);
    return found ? of(found) : throwError(() => new ApiError(404));
  }

  public retry(id: string): Observable<CampaignDetail & { restarted: number; skipped: number }> {
    const found = this.campaigns.find(item => item.id === id);
    return found ? of({ ...found, restarted: 1, skipped: 1 }) : throwError(() => new ApiError(404));
  }

  private replace(next: CampaignDetail): Observable<CampaignDetail> {
    this.campaigns = this.campaigns.map(item => (item.id === next.id ? next : item));
    return of(next);
  }

  private make(
    id: string,
    name: string,
    status: CampaignStatus,
    content: CampaignDetail['content'],
  ): CampaignDetail {
    return {
      id,
      name,
      status,
      version: 1,
      subject: Object.values(content)[0]?.subject ?? '',
      languages: Object.keys(content),
      scheduledAt: status === 'scheduled' ? '2026-12-01T09:00:00+01:00' : null,
      startedAt: ['sending', 'paused', 'sent', 'cancelled'].includes(status)
        ? '2026-11-18T09:00:00+01:00'
        : null,
      finishedAt: status === 'sent' ? '2026-11-18T10:00:00+01:00' : null,
      pausedReason: null,
      createdAt: '2026-11-14T09:00:00+00:00',
      updatedAt: '2026-11-14T09:00:00+00:00',
      expectedRecipients: status === 'draft' ? 0 : 128,
      counters:
        status === 'draft' || status === 'scheduled'
          ? COUNTERS
          : {
              ...COUNTERS,
              selected: 128,
              accepted: status === 'sent' || status === 'cancelled' ? 126 : 86,
              queued: status === 'sending' || status === 'paused' ? 42 : 0,
              failed: status === 'sent' || status === 'cancelled' ? 2 : 0,
            },
      content,
      tested: false,
      testedAt: null,
      testRequired: true,
      createdBy: 'admin',
    };
  }
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`);

/** Small plain-text fixture; Markdown policy and hostile input belong to the PHP renderer tests. */
function fakeSalutation(text: string, variant: CampaignNameVariant): string {
  return text.replace(
    /([ \t]*)\{\{name(?:\|([^{}]*))?\}\}/g,
    (_token: string, space: string, fallback: string | undefined) =>
      variant === 'sample'
        ? `${space}Ada Lovelace`
        : fallback === undefined
          ? ''
          : space + fallback,
  );
}

/** A small mail with the one `prefers-color-scheme` block of the real layout, so the preview switch can be seen. */
function fakeMail(version: CampaignVersion): string {
  const paragraphs = version.body
    .split(/\n{2,}/)
    .filter(Boolean)
    .map(part => `<p>${escapeHtml(part)}</p>`)
    .join('');

  return `<!doctype html><html><head><style>body{margin:0;padding:16px;background:rgb(244,241,236);color:rgb(28,27,31);font-family:Arial,sans-serif}.card{background:rgb(255,255,255);padding:24px}h1{font-size:20px}small{color:rgb(73,69,79)}@media (prefers-color-scheme: dark){body{background:rgb(28,27,31);color:rgb(244,241,236)}.card{background:rgb(43,41,48)}small{color:rgb(202,196,208)}}</style></head><body><div class="card"><h1>${escapeHtml(version.subject)}</h1>${paragraphs}<p><small>Unsubscribe</small></p></div></body></html>`;
}

/** Legacy consumers construct this fake directly; only injected instances have a protected session. */
function fakeSessionStorage(): Storage | undefined {
  try {
    return inject(DOCUMENT).defaultView?.sessionStorage;
  } catch {
    return undefined;
  }
}
