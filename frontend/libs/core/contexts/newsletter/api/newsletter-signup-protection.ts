import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export interface SignupProtection {
  readonly resetsAt: string | null;
  readonly mails: { readonly used: number; readonly limit: number };
  readonly refused: number;
  readonly publicWaiting: { readonly rows: number; readonly limit: number };
  readonly waiting: { readonly rows: number; readonly limit: number };
}

export abstract class NewsletterSignupProtectionApi {
  public abstract get(): Observable<SignupProtection>;
}

@Injectable()
export class HttpNewsletterSignupProtectionApi extends NewsletterSignupProtectionApi {
  private readonly api = inject(ApiClient);

  public get(): Observable<SignupProtection> {
    return this.api.get<SignupProtection>(
      '/api/admin/newsletter/signup-protection',
      {},
      { cache: false },
    );
  }
}
