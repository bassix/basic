import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

/** The request for a reset link; the form token has the purpose `account-forgot`. */
export interface CustomerForgotRequest extends FormToken {
  readonly email: string;
  readonly hp: string;
}

/** The token of the mail with the honeypot and a form token of the purpose `account-reset` or `invite`. */
export interface CustomerCredentialLink extends FormToken {
  readonly token: string;
  readonly hp: string;
}

/**
 * Forgotten password and invitation in the customer area (plan 31, section 6.1). No page uses it before the switch of
 * issue 2515; the pages of today call `CustomerAccountApi`. Every dead link is the same 410 `link_invalid`, whatever
 * the reason; a check uses nothing up; a refused password leaves the link usable; nobody is signed in by a link.
 */
@Injectable({ providedIn: 'root' })
export class CustomerCredentialsApi {
  private readonly api = inject(ApiClient);

  /** 202 for every address: the answer never says what is known. */
  public forgot(request: CustomerForgotRequest): Observable<void> {
    return this.api.post<void>('/api/customer/password/forgot', request);
  }
  public checkReset(link: CustomerCredentialLink): Observable<void> {
    return this.api.post<void>('/api/customer/password/check', link);
  }
  /** Sets the password and ends every session, "stay signed in" and open link of the account. */
  public reset(link: CustomerCredentialLink & { readonly password: string }): Observable<void> {
    return this.api.post<void>('/api/customer/password/reset', link);
  }
  public checkInvitation(link: CustomerCredentialLink): Observable<void> {
    return this.api.post<void>('/api/customer/invitation/check', link);
  }
  public acceptInvitation(
    link: CustomerCredentialLink & { readonly password: string },
  ): Observable<void> {
    return this.api.post<void>('/api/customer/invitation/accept', link);
  }
}
