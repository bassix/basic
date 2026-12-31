import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, catchError, throwError } from 'rxjs';

import { ApiClient, type ApiMutationOptions, toApiError } from '../../../api/api-client';

import {
  type CampaignRecipientQuery,
  type CampaignRecipientRead,
  recipientParams,
  recipientBlob,
} from './outbox-recipients';

/** A mail's state; the aggregated campaign row (R-30-35) also uses `scheduled`, `paused` and `sent`. */
export type OutboxSending =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'failed'
  | 'cancelled'
  | 'unknown'
  | 'scheduled'
  | 'paused'
  | 'sent';
export type OutboxFiling =
  | 'unavailable'
  | 'pending'
  | 'storing'
  | 'stored'
  | 'skipped'
  | 'failed'
  | 'unknown';

export type OutboxView = 'all' | 'problems' | 'waiting' | 'sent' | 'copy';
export type OutboxCounts = Readonly<Record<OutboxView, number>>;

/** The server omits privileged keys entirely from a staff projection. */
export interface OutboxRow {
  readonly id: string;
  readonly kind: string;
  readonly createdAt: string;
  readonly subject: string | null;
  readonly sending: OutboxSending;
  readonly filing: OutboxFiling;
  readonly sourceType: string | null;
  readonly sourceId: string | null;
  /** The existing enquiry a Contact row links to (a reply's source is the reply, not the enquiry); absent if gone. */
  readonly sourceLinkId?: string | null;
  readonly snapshotAvailable: boolean;
  readonly route: 'account' | 'environment-bootstrap' | 'sink';
  readonly deliveryReport?: {
    readonly kind: 'bounced' | 'policy' | 'delayed' | 'other';
    readonly at: string;
  } | null;
  readonly recipientRole?: 'internal';
  readonly recipient?: string;
  readonly recipientName?: string;
  readonly recipientCount?: number;
  readonly accountId?: string | null;
  readonly messageId?: string | null;
  readonly size?: number | null;
  readonly acceptedAt?: string | null;
  readonly failureReason?: string | null;
  /** Only on the aggregated row of a campaign (kind `newsletter`): how its mails ended. */
  readonly aggregate?: Readonly<
    Record<'selected' | 'accepted' | 'failed' | 'skipped', number> & { unknown?: number }
  >;
}

export interface OutboxEvent {
  readonly at: string;
  readonly dimension: 'sending' | 'filing' | 'delivery';
  readonly state: string;
  readonly reason?: string | null;
}

export interface OutboxDetail extends OutboxRow {
  readonly delivery?: readonly OutboxEvent[];
  readonly resendSource?: {
    readonly subject: string;
    readonly version: number;
    readonly recipient?: string;
    readonly recipientRole?: 'internal';
  };
  readonly timeline?: readonly OutboxEvent[];
  readonly transportRoute?: string | null;
  readonly snapshotSha256?: string | null;
  readonly uid?: number | null;
  readonly uidValidity?: number | null;
  readonly folder?: string | null;
  readonly resendOf?: string | null;
  /** The current source revision required by resend's compare-and-swap guard. */
  readonly sourceVersion?: number | null;
}

export interface OutboxPage {
  readonly counts?: OutboxCounts;
  readonly kinds?: readonly string[];
  readonly kindGroups?: Readonly<Record<string, readonly string[]>>;
  readonly items: readonly OutboxRow[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

export interface OutboxQuery {
  readonly view?: OutboxView;
  readonly page?: number;
  readonly limit?: number;
  readonly kind?: string;
  readonly sending?: string;
  readonly filing?: string;
  readonly from?: string;
  readonly to?: string;
  readonly q?: string;
}

export interface OutboxPreview {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly headers: Readonly<Record<string, string>> | readonly string[] | string;
}

export abstract class OutboxApi {
  public abstract exportRecipients(query: CampaignRecipientQuery): Observable<Blob>;
  public abstract inspectRecipients(
    query: CampaignRecipientQuery,
  ): Observable<CampaignRecipientRead>;
  public abstract list(query: OutboxQuery): Observable<OutboxPage>;
  public abstract get(id: string, options?: ApiMutationOptions): Observable<OutboxDetail>;
  public abstract preview(id: string): Observable<OutboxPreview>;
  public abstract eml(id: string): Observable<Blob>;
  public abstract resend(id: string, version: number): Observable<{ readonly intentId: string }>;
  public abstract archiveRetry(
    id: string,
    options?: ApiMutationOptions,
  ): Observable<{ readonly archiveId: string; readonly status: string }>;
}

@Injectable()
export class HttpOutboxApi extends OutboxApi {
  private readonly api = inject(ApiClient);
  private readonly http = inject(HttpClient);

  public exportRecipients(query: CampaignRecipientQuery): Observable<Blob> {
    return recipientBlob(this.http, '/api/admin/outbox', query);
  }

  public inspectRecipients(query: CampaignRecipientQuery): Observable<CampaignRecipientRead> {
    return this.api.get(`${this.path(query.campaignId)}/recipients`, recipientParams(query), {
      cache: false,
    });
  }

  public list(query: OutboxQuery): Observable<OutboxPage> {
    const params: Record<string, string | number> = {
      page: Math.min(100000, Math.max(1, Math.floor(query.page ?? 1) || 1)),
      limit: Math.min(100, Math.max(1, Math.floor(query.limit ?? 25) || 1)),
    };
    for (const key of ['view', 'kind', 'sending', 'filing', 'from', 'to', 'q'] as const) {
      const value = query[key]?.trim();
      if (value) params[key] = value;
    }
    return this.api.get<OutboxPage>('/api/admin/outbox', params, { cache: false });
  }

  public get(id: string, options: ApiMutationOptions = {}): Observable<OutboxDetail> {
    return this.api.get<OutboxDetail>(this.path(id), {}, { ...options, cache: false });
  }

  public preview(id: string): Observable<OutboxPreview> {
    return this.api.get<OutboxPreview>(`${this.path(id)}/preview`, {}, { cache: false });
  }

  public eml(id: string): Observable<Blob> {
    return this.http
      .get(`${this.path(id)}/eml`, { responseType: 'blob', transferCache: false })
      .pipe(catchError((error: unknown) => throwError(() => toApiError(error))));
  }

  public resend(id: string, version: number): Observable<{ readonly intentId: string }> {
    return this.api.post(`${this.path(id)}/resend`, { version });
  }

  public archiveRetry(
    id: string,
    options: ApiMutationOptions = {},
  ): Observable<{ readonly archiveId: string; readonly status: string }> {
    return this.api.post(`${this.path(id)}/archive-retry`, {}, options);
  }

  private path(id: string): string {
    return `/api/admin/outbox/${encodeURIComponent(id)}`;
  }
}
