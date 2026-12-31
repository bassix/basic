import { Injectable } from '@angular/core';
import { type Observable, of } from 'rxjs';

import {
  type MailDiagnostics,
  MailDeliverabilityApi,
  type MailSuppressionEntry,
  type MailSuppressionList,
  type MailSuppressionQuery,
  type NewsletterSettings,
} from '../mail-deliverability';

@Injectable()
export class FakeMailDeliverabilityApi extends MailDeliverabilityApi {
  private held = true;
  private items: readonly MailSuppressionEntry[] = [
    {
      id: '019a0000-0000-7000-8000-0000000000a1',
      address: 'ghost@example.com',
      reason: 'hard_bounce',
      statusCode: '5.1.1',
      createdAt: '2026-11-13T09:00:00+00:00',
    },
  ];

  public diagnostics(): Observable<MailDiagnostics> {
    return of({
      domain: 'example.com',
      selector: 'default',
      checks: [
        { name: 'spf', state: 'present', code: 'spf.present' },
        { name: 'dkim', state: 'missing', code: 'dkim.missing' },
        { name: 'dmarc', state: 'present', code: 'dmarc.present' },
        { name: 'mx', state: 'present', code: 'mx.present' },
      ],
      warnings: ['dkim_list_unsubscribe', 'dmarc_alignment'],
      note: 'presence_is_no_proof',
    });
  }

  public suppressions(query: MailSuppressionQuery = {}): Observable<MailSuppressionList> {
    const page = Number.isSafeInteger(query.page)
      ? Math.min(100000, Math.max(1, query.page ?? 1))
      : 1;
    const size = [20, 25, 50, 100].includes(query.size ?? 25) ? (query.size ?? 25) : 25;
    const ordered = [...this.items].sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    );
    return of({
      items: ordered.slice((page - 1) * size, page * size),
      total: ordered.length,
      page,
      pages: Math.ceil(ordered.length / size),
      size,
      newsletterHeld: this.held,
    });
  }

  public newsletterSettings(): Observable<NewsletterSettings> {
    return of({
      blockedReason: this.held ? 'newsletter_held' : null,
      held: this.held,
      hasPublicList: true,
    });
  }

  public resumeNewsletter(): Observable<void> {
    this.held = false;
    return of(undefined);
  }

  public lift(id: string): Observable<void> {
    this.items = this.items.filter(item => item.id !== id);
    return of(undefined);
  }
}
