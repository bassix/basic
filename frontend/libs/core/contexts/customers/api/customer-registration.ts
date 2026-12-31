import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

/** The request for a customer account; the form token has the purpose `register`. */
export interface CustomerRegistrationRequest extends FormToken {
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly locale: Locale;
  readonly hp: string;
}

/** The token of the mail with the honeypot and a form token of the purpose `confirm`. */
export interface CustomerRegistrationLink extends FormToken {
  readonly token: string;
  readonly hp: string;
}

/** Who the customer is. Anybody can have typed what stands in the registration; what the holder sends counts. */
export interface CustomerRegistrationDetails {
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly locale: Locale;
}

/** The redemption: a detail that is left out stays as the registration has it. */
export type CustomerRegistrationConfirmation = CustomerRegistrationLink &
  Partial<CustomerRegistrationDetails> & { readonly password: string };

/**
 * Registration in the customer area (plan 31, sections 6.1 and 8.1). No page uses it before the switch of issue 2515;
 * the pages of today call `CustomerAccountApi`.
 */
@Injectable({ providedIn: 'root' })
export class CustomerRegistrationApi {
  private readonly api = inject(ApiClient);

  /** 202 for every address and also while registration is closed: the answer never says what is known. */
  public register(request: CustomerRegistrationRequest): Observable<void> {
    return this.api.post<void>('/api/customer/register', request);
  }

  /**
   * Reads a link without using it up and answers what the registration says about the person, to show it for
   * correction. Every dead link is the same 410 `link_invalid`, whatever the reason.
   */
  public check(link: CustomerRegistrationLink): Observable<CustomerRegistrationDetails> {
    return this.api.post<CustomerRegistrationDetails>('/api/customer/confirm/check', link);
  }

  /** Creates the account. Nobody is signed in by it; a refused password or name leaves the link usable. */
  public confirm(confirmation: CustomerRegistrationConfirmation): Observable<void> {
    return this.api.post<void>('/api/customer/confirm', confirmation);
  }
}
