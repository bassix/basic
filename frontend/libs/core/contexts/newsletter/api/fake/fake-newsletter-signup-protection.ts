import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { type Observable, of, throwError } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  NewsletterSignupProtectionApi,
  type SignupProtection,
} from '../newsletter-signup-protection';

@Injectable()
export class FakeNewsletterSignupProtectionApi extends NewsletterSignupProtectionApi {
  private readonly document = inject(DOCUMENT);

  public get(): Observable<SignupProtection> {
    let scenario: string | null = null;
    try {
      scenario = this.document.defaultView?.sessionStorage.getItem('bx-fake-signups') ?? null;
    } catch {
      /* Storage may be unavailable. */
    }
    if (scenario === 'error') return throwError(() => new ApiError(503));
    const hold = scenario === 'hold';
    return of({
      resetsAt: new Date(Date.now() + 25 * 60_000).toISOString(),
      mails: { used: hold ? 100 : scenario === 'busy' ? 92 : 12, limit: 100 },
      refused: hold ? 37 : 0,
      waiting: { rows: hold ? 48 : 0, limit: 600 },
      publicWaiting: { rows: hold ? 23 : 0, limit: 300 },
    });
  }
}
