import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

import { type MailRuntime } from './mail-account';

export interface NewsletterSettings {
  readonly blockedReason: Exclude<MailRuntime['newsletterBlockedReason'], undefined>;
  readonly held: boolean;
  readonly recoveryHeld?: boolean;
  readonly releaseSince?: string;
  readonly releaseReason?: string;
  readonly hasPublicList: boolean | null;
}

export type DeliverabilityState = 'present' | 'missing' | 'syntax_error' | 'unavailable';
export interface DeliverabilityCheck {
  readonly name: 'spf' | 'dkim' | 'dmarc' | 'mx';
  readonly state: DeliverabilityState;
  /** `<name>.<finding>`, the translation key below `mail.deliverability.explain`. */
  readonly code: string;
}
export interface MailDiagnostics {
  readonly domain: string | null;
  readonly selector: string;
  readonly checks: readonly DeliverabilityCheck[];
  readonly warnings: readonly string[];
  readonly note: string;
}
export interface MailSuppressionEntry {
  readonly id: string;
  readonly address: string | null;
  readonly reason: string;
  readonly statusCode: string;
  readonly createdAt: string;
}

export interface MailSuppressionQuery {
  readonly page?: number;
  readonly size?: number;
}

export interface MailSuppressionList {
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly size: number;
  readonly items: readonly MailSuppressionEntry[];
  /** Mail of the kind newsletter is held by the bounce safety stop. */
  readonly newsletterHeld: boolean;
}

export abstract class MailDeliverabilityApi {
  public abstract diagnostics(): Observable<MailDiagnostics>;
  public abstract suppressions(query?: MailSuppressionQuery): Observable<MailSuppressionList>;
  public abstract newsletterSettings(): Observable<NewsletterSettings>;
  public abstract resumeNewsletter(): Observable<void>;
  public abstract lift(id: string): Observable<void>;
}

@Injectable()
export class HttpMailDeliverabilityApi extends MailDeliverabilityApi {
  private readonly api = inject(ApiClient);
  public diagnostics(): Observable<MailDiagnostics> {
    return this.api.get<MailDiagnostics>('/api/admin/mail/diagnostics', {}, { cache: false });
  }
  public suppressions(query: MailSuppressionQuery = {}): Observable<MailSuppressionList> {
    return this.api.get<MailSuppressionList>(
      '/api/admin/mail/suppressions',
      { page: query.page ?? 1, size: query.size ?? 25 },
      { cache: false },
    );
  }
  public newsletterSettings(): Observable<NewsletterSettings> {
    return this.api.get<NewsletterSettings>(
      '/api/admin/modules/newsletter/settings',
      {},
      { cache: false },
    );
  }
  public resumeNewsletter(): Observable<void> {
    return this.api.delete('/api/admin/mail/newsletter-hold');
  }
  public lift(id: string): Observable<void> {
    return this.api.delete(
      `/api/admin/mail/suppressions/${encodeURIComponent(id)}`,
      {},
      { handleForbidden: true },
    );
  }
}
