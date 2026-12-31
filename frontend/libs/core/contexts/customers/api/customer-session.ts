import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

/** `GET /api/customer/session` for a visitor: nothing but the answer that no customer is signed in. */
export interface CustomerSessionAnonymous {
  readonly authenticated: false;
}
/** The answer for a signed-in customer; it carries the name and nothing else. */
export interface CustomerSessionSignedIn {
  readonly authenticated: true;
  readonly displayName: string | null;
}
export type CustomerSessionAnswer = CustomerSessionAnonymous | CustomerSessionSignedIn;

/** The body of `POST /api/customer/login`: address, password, the honeypot and the `account-login` form token. */
export interface CustomerSignInRequest extends FormToken {
  readonly email: string;
  readonly password: string;
  /** The honeypot: sent as the field was left, empty by a person. */
  readonly hp: string;
  /** "Stay signed in": the server sets the remember cookie of the customer area. Absent means no. */
  readonly remember?: boolean;
}

/**
 * The session of the customer area (plan 31, R-31-26): the website asks `/api/customer/session` and never the staff
 * session. The answers are personal: they stay out of the transfer cache, and only the browser asks.
 */
@Injectable({ providedIn: 'root' })
export class CustomerSessionApi {
  private readonly api = inject(ApiClient);

  public get(): Observable<CustomerSessionAnswer> {
    return this.api.get<CustomerSessionAnswer>('/api/customer/session', {}, { cache: false });
  }

  /**
   * Every refusal of the credentials is the same 401; 422 `token_expired` asks for a fresh token, 429 carries
   * `Retry-After`.
   */
  public signIn(request: CustomerSignInRequest): Observable<CustomerSessionAnswer> {
    return this.api.post<CustomerSessionAnswer>('/api/customer/login', request);
  }

  /** Ends the customer session; a staff session in the same browser stays. */
  public signOut(): Observable<void> {
    return this.api.post<void>('/api/customer/logout', {});
  }
}
