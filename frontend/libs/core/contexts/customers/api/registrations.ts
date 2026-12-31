import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export type RegistrationStatus = 'pending' | 'expired' | 'trash';

/** Somebody who registered on the website and has not confirmed the mailbox yet (plan 31, section 6.3). */
export interface Registration {
  readonly id: string;
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly locale: Locale;
  readonly status: RegistrationStatus;
  /**
   * The planned end of the link of the last mail, which can be refused earlier; `null` without a link, for example
   * after a restore.
   */
  readonly linkExpiresAt: string | null;
  readonly pendingSince: string;
  readonly createdAt: string;
  readonly version: number;
}
export const REGISTRATION_VIEWS = ['all', 'pending', 'expired', 'trash'] as const;
export type RegistrationView = (typeof REGISTRATION_VIEWS)[number];
/** `created` sorts by `pendingSince`, the date the list shows. */
export const REGISTRATION_SORTS = ['created', 'email'] as const;
export interface RegistrationPage {
  readonly items: readonly Registration[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly size: number;
  readonly counts: Readonly<Record<RegistrationView, number>>;
}
export interface RegistrationQuery {
  readonly page: number;
  readonly size: number;
  readonly search?: string;
  readonly view?: Exclude<RegistrationView, 'all'>;
  readonly sort: (typeof REGISTRATION_SORTS)[number];
  readonly direction: 'asc' | 'desc';
}
export type RegistrationAction = 'trash' | 'restore' | 'delete';
export type RegistrationRevision = Pick<Registration, 'id' | 'version'>;

/** Private data of people who are no customers yet; it never enters the transfer cache or browser persistence. */
@Injectable({ providedIn: 'root', useFactory: () => inject(HttpRegistrationsApi) })
export abstract class RegistrationsApi {
  public abstract page(query: RegistrationQuery): Observable<RegistrationPage>;
  /** Needs a fresh password. A refused restore says why in a violation on `email`: `pending` or `has_account`. */
  public abstract act(
    registration: RegistrationRevision,
    action: RegistrationAction,
  ): Observable<Registration | null>;
}

const REGISTRATIONS = '/api/admin/customer-registrations';

@Injectable({ providedIn: 'root' })
export class HttpRegistrationsApi extends RegistrationsApi {
  private readonly api = inject(ApiClient);

  public page(query: RegistrationQuery): Observable<RegistrationPage> {
    return this.api.get(
      REGISTRATIONS,
      {
        page: query.page,
        size: query.size,
        sort: query.sort,
        direction: query.direction,
        ...(query.search ? { q: query.search } : {}),
        ...(query.view ? { status: query.view } : {}),
      },
      { cache: false },
    );
  }
  public act(
    registration: RegistrationRevision,
    action: RegistrationAction,
  ): Observable<Registration | null> {
    const path = `${REGISTRATIONS}/${encodeURIComponent(registration.id)}`;
    const body = { version: registration.version };
    return action === 'delete'
      ? this.api.deleteBody<null>(path, body)
      : this.api.post(`${path}/${action}`, body);
  }
}
