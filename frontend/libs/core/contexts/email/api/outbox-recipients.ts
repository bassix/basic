import { type HttpClient } from '@angular/common/http';
import { catchError, type Observable, throwError } from 'rxjs';

import { toApiError } from '../../../api/api-client';

export type CampaignRecipientEntry = 'outbox' | 'campaign';
export type CampaignRecipientSending =
  | 'waiting'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'unknown'
  | 'cancelled';
export type CampaignRecipientReport = '' | 'any' | 'none' | 'bounced' | 'policy' | 'delayed';

export interface CampaignRecipientQuery {
  readonly entry: CampaignRecipientEntry;
  readonly campaignId: string;
  readonly page: number;
  readonly size: number;
  readonly sending: CampaignRecipientSending | '';
  readonly report: CampaignRecipientReport;
  readonly search?: string;
}

/** Shared wire shape from both independently authorized routes. Addresses are server-owned. */
export interface CampaignRecipientRead {
  readonly items: readonly {
    readonly id: string;
    readonly identity: 'recipient' | 'anonymous' | 'internal';
    readonly subscriberId: string | null;
    readonly address?: string;
    readonly name?: string | null;
    readonly sending: 'queued' | 'sending' | 'accepted' | 'failed' | 'unknown' | 'cancelled' | null;
    readonly acceptedAt: string | null;
    readonly route: string | null;
    readonly deliveryReport: { readonly kind: string; readonly at: string } | null;
    readonly reason: string | null;
    readonly attempts: number | null;
  }[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly canSearch: boolean;
  readonly aggregate?: Readonly<Record<'selected' | 'accepted' | 'failed' | 'skipped', number>>;
  readonly retryAvailable: boolean;
}

export function recipientParams(query: CampaignRecipientQuery): Record<string, string | number> {
  return {
    page: query.page,
    limit: query.size,
    ...(query.search ? { q: query.search } : {}),
    ...(query.sending
      ? {
          sending:
            query.sending === 'waiting'
              ? 'queued'
              : query.sending === 'sent'
                ? 'accepted'
                : query.sending,
        }
      : {}),
    ...(query.report ? { report: query.report } : {}),
  };
}

/** Same bounded query as inspection, with the existing private blob/error contract. */
export function recipientBlob(
  http: HttpClient,
  base: string,
  query: CampaignRecipientQuery,
): Observable<Blob> {
  return http
    .get(`${base}/${encodeURIComponent(query.campaignId)}/recipients/export.csv`, {
      params: recipientParams(query),
      responseType: 'blob',
      transferCache: false,
    })
    .pipe(catchError((error: unknown) => throwError(() => toApiError(error))));
}
