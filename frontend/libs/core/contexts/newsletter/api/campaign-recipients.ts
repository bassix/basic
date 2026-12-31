import { DOCUMENT } from '@angular/common';
import { Injectable, InjectionToken, inject } from '@angular/core';
import {
  type CampaignRecipientEntry,
  type CampaignRecipientQuery,
  type CampaignRecipientSending,
} from '@basic/contexts/email';
import { type Observable, map, throwError } from 'rxjs';

import { ApiError } from '../../../api/api-error';
import { ModuleState } from '../../../api/module-state';
import { OutboxApi } from '../../email/api/outbox';

import { NewsletterCampaignsApi } from './newsletter-campaigns';

export {
  type CampaignRecipientEntry,
  type CampaignRecipientQuery,
  type CampaignRecipientRead,
  type CampaignRecipientReport,
  type CampaignRecipientSending,
  recipientBlob,
  recipientParams,
} from '@basic/contexts/email';

/** Capabilities are projected by the client, never inferred from the entry point. */
export interface CampaignRecipientAccess {
  readonly accountId: string | null;
  readonly sessionKey?: string;
  readonly read: boolean;
  readonly search: boolean;
  readonly subscriberNavigation: boolean;
  readonly retry: boolean;
  readonly export?: boolean;
}

export interface CampaignRecipient {
  readonly id: string;
  readonly identity: 'subscriber' | 'anonymous' | 'erased' | 'internal';
  readonly name?: string;
  readonly address?: string;
  readonly href?: string;
  readonly sending: CampaignRecipientSending;
  readonly sink?: boolean;
  readonly acceptedAt?: string;
  readonly report?: { readonly kind: string; readonly at?: string };
  readonly reason?: string;
  readonly attempts?: number;
  readonly unavailable?: boolean;
}

export interface CampaignRecipientPage {
  /** A local preview may hold a loading snapshot without leaving SSR pending. */
  readonly loading?: boolean;
  readonly items: readonly CampaignRecipient[];
  readonly total: number;
  readonly aggregate?: Readonly<Record<'selected' | 'accepted' | 'failed' | 'skipped', number>>;
  readonly retryAvailable: boolean;
  readonly canSearch?: boolean;
}

export interface CampaignRecipientRetry {
  readonly restarted: number;
  readonly skipped: number;
}

/** The style guide overrides this token locally with its inert synthetic fixture. */
export abstract class CampaignRecipientsApi {
  public abstract access(
    entry: CampaignRecipientEntry,
    campaignId: string,
  ): CampaignRecipientAccess;
  public abstract exportCsv(query: CampaignRecipientQuery): Observable<Blob>;
  public abstract list(query: CampaignRecipientQuery): Observable<CampaignRecipientPage>;
  public abstract retryCampaign(
    entry: CampaignRecipientEntry,
    campaignId: string,
  ): Observable<CampaignRecipientRetry>;
}

export interface CampaignRecipientSession {
  readonly me: () => { readonly id: string } | null;
  readonly generation: () => number;
  can(permission: string): boolean;
}

/** The admin binds its live session; the API layer does not import feature components. */
export const CAMPAIGN_RECIPIENT_SESSION = new InjectionToken<CampaignRecipientSession>(
  'Campaign recipient session',
);

@Injectable()
export class AdminCampaignRecipientsApi extends CampaignRecipientsApi {
  private readonly outbox = inject(OutboxApi);
  private readonly campaigns = inject(NewsletterCampaignsApi);
  private readonly session = inject(CAMPAIGN_RECIPIENT_SESSION);
  private readonly modules = inject(ModuleState);
  // Fail closed after a full reload too: a fresh application does not restore an old inspection.
  private readonly instance = inject(DOCUMENT).defaultView?.crypto.randomUUID?.() ?? '';

  public override access(entry: CampaignRecipientEntry): CampaignRecipientAccess {
    const accountId = this.session.me()?.id ?? null;
    const outbox = entry === 'outbox';
    const send = this.modules.active('newsletter') && this.session.can('newsletter.campaigns.send');
    const read =
      accountId !== null &&
      (outbox
        ? this.session.can('mail.outbox.read') && this.session.can('mail.outbox.manage')
        : send);
    return {
      accountId,
      sessionKey: this.instance ? `${this.instance}:${this.session.generation()}` : undefined,
      read,
      search: read && (outbox || this.session.can('newsletter.subscribers.read')),
      subscriberNavigation:
        read &&
        this.modules.active('newsletter') &&
        this.session.can('newsletter.subscribers.read'),
      retry: read && send,
      export:
        read &&
        this.session.can('newsletter.export') &&
        this.session.can('newsletter.subscribers.read'),
    };
  }

  public override exportCsv(query: CampaignRecipientQuery): Observable<Blob> {
    return this.access(query.entry).export
      ? (query.entry === 'outbox' ? this.outbox : this.campaigns).exportRecipients(query)
      : throwError(() => new ApiError(403));
  }

  public override list(query: CampaignRecipientQuery): Observable<CampaignRecipientPage> {
    const access = this.access(query.entry);
    if (!access.read || (query.search && !access.search))
      return throwError(() => new ApiError(403));
    return (query.entry === 'outbox' ? this.outbox : this.campaigns).inspectRecipients(query).pipe(
      map(result => ({
        total: result.total,
        aggregate: result.aggregate,
        canSearch: result.canSearch,
        retryAvailable: result.retryAvailable,
        items: result.items.map(row => {
          const visible = row.identity === 'recipient';
          return {
            id: row.id,
            identity: visible
              ? row.address === undefined
                ? 'anonymous'
                : 'subscriber'
              : row.identity === 'anonymous'
                ? 'erased'
                : 'internal',
            ...(visible && row.address !== undefined
              ? { address: row.address, name: row.name ?? undefined }
              : {}),
            ...(visible && row.subscriberId && this.access(query.entry).subscriberNavigation
              ? {
                  href: `/newsletter/subscribers/${encodeURIComponent(row.subscriberId)}`,
                }
              : {}),
            sending:
              row.sending === 'queued'
                ? 'waiting'
                : row.sending === 'accepted'
                  ? 'sent'
                  : (row.sending ?? 'unknown'),
            sink: row.route === 'sink',
            acceptedAt: row.acceptedAt ?? undefined,
            report: row.deliveryReport ?? undefined,
            reason: row.reason ?? undefined,
            attempts: row.attempts ?? undefined,
            unavailable: row.sending === null,
          };
        }),
      })),
    );
  }

  public override retryCampaign(
    entry: CampaignRecipientEntry,
    campaignId: string,
  ): Observable<CampaignRecipientRetry> {
    return this.access(entry).retry
      ? this.campaigns.retry(campaignId)
      : throwError(() => new ApiError(403));
  }
}
