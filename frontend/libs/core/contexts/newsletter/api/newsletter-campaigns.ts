import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

import {
  type CampaignRecipientQuery,
  type CampaignRecipientRead,
  recipientParams,
  recipientBlob,
} from './campaign-recipients';

export const CAMPAIGN_STATUSES = [
  'draft',
  'scheduled',
  'sending',
  'paused',
  'sent',
  'cancelled',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** Server-owned sample name or no name; never subscriber data or campaign content. */
export type CampaignNameVariant = 'sample' | 'none';

/** The text of one language (R-30-30): one-line subject and preheader, Markdown body. */
export interface CampaignVersion {
  readonly subject: string;
  readonly preheader: string;
  readonly body: string;
}

export type CampaignContent = Readonly<Record<string, CampaignVersion>>;

/** The sending log of a campaign (R-30-35); only administrators receive it. */
export interface CampaignCounters {
  readonly selected: number;
  readonly queued: number;
  readonly sending: number;
  readonly accepted: number;
  readonly failed: number;
  readonly suppressed: number;
  readonly skipped: number;
  readonly unknown: number;
  readonly erased?: number;
}

/**
 * Who a campaign goes to (R-30-21): the members of any of the lists, narrowed by a copy of a segment's criteria;
 * empty means everyone confirmed.
 */
export interface CampaignTarget {
  readonly lists: readonly string[];
  readonly segment: {
    readonly id: string;
    readonly name: string;
    readonly criteria: Readonly<Record<string, string>>;
  } | null;
}

export interface CampaignSummary {
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly version: number;
  readonly subject: string;
  readonly languages: readonly string[];
  readonly scheduledAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly pausedReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Absent for editorial staff, who never see how many people a campaign reaches. */
  readonly expectedRecipients?: number;
  readonly counters?: CampaignCounters;
}

export interface CampaignTestMail {
  readonly state: 'queued' | 'sending' | 'accepted' | 'unknown' | 'failed' | 'cancelled';
  /** The reason code of a failed or unknown mail. */
  readonly reason: string | null;
}

export interface CampaignDetail extends CampaignSummary {
  readonly content: CampaignContent;
  readonly tested: boolean;
  readonly testRequired: boolean;
  readonly testedAt: string | null;
  /** What became of the mails of the last test send (issue 1796); null without one or when they are no longer kept. */
  readonly testMail?: CampaignTestMail | null;
  readonly createdBy: string;
  readonly scheduledBy?: string | null;
  /** Absent for editorial staff: lists and segments are subscriber data. */
  readonly target?: CampaignTarget;
}

export interface CampaignPage {
  readonly items: readonly CampaignSummary[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

export interface CampaignDraft {
  readonly name: string;
  readonly content: CampaignContent;
  /** Administrators only; absent leaves the target as it is, `{lists: [], segmentId: ''}` clears it. */
  readonly target?: { readonly lists: readonly string[]; readonly segmentId: string };
}

/** The mail as the server renders it with the real layout; show the html in a sandboxed frame only. */
export interface CampaignPreview {
  readonly locale: string;
  readonly subject: string;
  readonly preheader: string;
  readonly html: string;
  readonly text: string;
}

export interface CampaignAudience {
  readonly recipients: number;
  readonly fallback: number;
  readonly perHour: number;
  readonly estimatedMinutes: number;
  readonly languages: Readonly<Record<string, number>>;
}

const BASE = '/api/admin/newsletter/campaigns';

/** The newsletter campaigns of the admin (R-30-30 to R-30-36); schedule and control calls need `.send`. */
export abstract class NewsletterCampaignsApi {
  public abstract exportRecipients(query: CampaignRecipientQuery): Observable<Blob>;
  public abstract inspectRecipients(
    query: CampaignRecipientQuery,
  ): Observable<CampaignRecipientRead>;
  public abstract list(page: number, limit?: number): Observable<CampaignPage>;
  public abstract get(id: string): Observable<CampaignDetail>;
  public abstract create(draft: CampaignDraft): Observable<CampaignDetail>;
  public abstract update(
    id: string,
    version: number,
    draft: CampaignDraft,
  ): Observable<CampaignDetail>;
  public abstract duplicate(id: string): Observable<CampaignDetail>;
  public abstract preview(
    locale: string,
    version: CampaignVersion,
    nameVariant?: CampaignNameVariant,
  ): Observable<CampaignPreview>;
  public abstract testRecipients(): Observable<{ recipients: readonly string[]; max: number }>;
  public abstract sendTest(
    id: string,
    locale: string,
    recipients: readonly string[],
    nameVariant?: CampaignNameVariant,
  ): Observable<CampaignDetail & { queued: number }>;
  public abstract audience(id: string): Observable<CampaignAudience>;
  public abstract schedule(
    id: string,
    scheduledAt: string,
    expectedRecipients: number,
  ): Observable<CampaignDetail>;
  public abstract pause(id: string): Observable<CampaignDetail>;
  public abstract resume(id: string): Observable<CampaignDetail>;
  public abstract cancel(id: string): Observable<CampaignDetail>;
  public abstract retry(
    id: string,
  ): Observable<CampaignDetail & { restarted: number; skipped: number }>;
}

/** Invalid limits use the default; positive integers are capped at the server ceiling. */
export function campaignLimit(limit = 25): number {
  return Number.isInteger(limit) && limit > 0 ? Math.min(50, limit) : 25;
}

@Injectable()
export class HttpNewsletterCampaignsApi extends NewsletterCampaignsApi {
  private readonly api = inject(ApiClient);
  private readonly http = inject(HttpClient);

  public exportRecipients(query: CampaignRecipientQuery): Observable<Blob> {
    return recipientBlob(this.http, BASE, query);
  }

  public inspectRecipients(query: CampaignRecipientQuery): Observable<CampaignRecipientRead> {
    return this.api.get(`${this.path(query.campaignId)}/recipients`, recipientParams(query), {
      cache: false,
    });
  }

  public list(page: number, limit?: number): Observable<CampaignPage> {
    return this.api.get<CampaignPage>(
      BASE,
      { ...(page > 1 ? { page } : {}), limit: campaignLimit(limit) },
      { cache: false },
    );
  }

  public get(id: string): Observable<CampaignDetail> {
    return this.api.get<CampaignDetail>(this.path(id), {}, { cache: false });
  }

  public create(draft: CampaignDraft): Observable<CampaignDetail> {
    return this.api.post<CampaignDetail>(BASE, draft);
  }

  public update(id: string, version: number, draft: CampaignDraft): Observable<CampaignDetail> {
    return this.api.put<CampaignDetail>(this.path(id), { ...draft, version });
  }

  public duplicate(id: string): Observable<CampaignDetail> {
    return this.api.post<CampaignDetail>(`${this.path(id)}/duplicate`, {});
  }

  public preview(
    locale: string,
    version: CampaignVersion,
    nameVariant: CampaignNameVariant = 'sample',
  ): Observable<CampaignPreview> {
    return this.api.post<CampaignPreview>(`${BASE}/preview`, { locale, ...version, nameVariant });
  }

  public testRecipients(): Observable<{ recipients: readonly string[]; max: number }> {
    return this.api.get(`${BASE}/test-recipients`, {}, { cache: false });
  }

  public sendTest(
    id: string,
    locale: string,
    recipients: readonly string[],
    nameVariant: CampaignNameVariant = 'sample',
  ): Observable<CampaignDetail & { queued: number }> {
    return this.api.post(`${this.path(id)}/test`, { locale, recipients, nameVariant });
  }

  public audience(id: string): Observable<CampaignAudience> {
    return this.api.get<CampaignAudience>(`${this.path(id)}/audience`, {}, { cache: false });
  }

  public schedule(
    id: string,
    scheduledAt: string,
    expectedRecipients: number,
  ): Observable<CampaignDetail> {
    return this.api.post<CampaignDetail>(`${this.path(id)}/schedule`, {
      scheduledAt,
      expectedRecipients,
    });
  }

  public pause(id: string): Observable<CampaignDetail> {
    return this.api.post<CampaignDetail>(`${this.path(id)}/pause`, {});
  }

  public resume(id: string): Observable<CampaignDetail> {
    return this.api.post<CampaignDetail>(`${this.path(id)}/resume`, {});
  }

  public cancel(id: string): Observable<CampaignDetail> {
    return this.api.post<CampaignDetail>(`${this.path(id)}/cancel`, {});
  }

  public retry(id: string): Observable<CampaignDetail & { restarted: number; skipped: number }> {
    return this.api.post(`${this.path(id)}/retry`, {});
  }

  private path(id: string): string {
    return `${BASE}/${encodeURIComponent(id)}`;
  }
}
