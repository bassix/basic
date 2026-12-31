import { Injectable, inject } from '@angular/core';
import {
  type StaffAccount,
  type StaffAccountPage,
  type StaffPageQuery,
} from '@basic/contexts/accounts/api';
import { type Locale } from '@basic/i18n';
import { map, type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export interface CustomerAccount extends StaffAccount {
  readonly customerNumber?: string;
  readonly version: number;
  readonly registered: boolean;
  readonly registeredAt: string | null;
  readonly confirmedAt: string | null;
  readonly invitedAt: string | null;
  readonly registrationExpired: boolean;
}
export interface CustomerPage extends Omit<StaffAccountPage, 'items'> {
  readonly items: readonly CustomerAccount[];
}
export interface CustomerQuery extends Omit<StaffPageQuery, 'profile'> {
  readonly locale?: Locale;
}
export interface CustomerInvite {
  readonly email: string;
  readonly displayName?: string | null;
  readonly locale?: Locale;
}
export type CustomerAction =
  | 'deactivate'
  | 'reactivate'
  | 'trash'
  | 'restore'
  | 'delete'
  | 'invite';
export interface CustomerRevision {
  readonly id: string;
  readonly version: number;
}
export interface CustomerResult {
  readonly id: string;
  readonly status: 'ok' | 'failed';
  readonly code?: string;
}

/** Private customer data never enters the transfer cache or browser persistence. */
@Injectable({ providedIn: 'root', useFactory: () => inject(HttpCustomersApi) })
export abstract class CustomersApi {
  public abstract page(query: CustomerQuery): Observable<CustomerPage>;
  public abstract one(id: string): Observable<CustomerAccount>;
  public abstract invite(request: CustomerInvite): Observable<CustomerAccount>;
  public abstract edit(
    account: CustomerRevision,
    name: string | null,
    locale: Locale,
  ): Observable<CustomerAccount>;
  public abstract act(
    account: CustomerRevision,
    action: CustomerAction,
    notify: boolean,
  ): Observable<CustomerAccount | null>;
  public abstract bulk(
    items: readonly CustomerRevision[],
    action: CustomerAction,
    notify: boolean,
  ): Observable<readonly CustomerResult[]>;
  public abstract export(id: string): Observable<unknown>;
}

const CUSTOMERS = '/api/admin/customers';

@Injectable({ providedIn: 'root' })
export class HttpCustomersApi extends CustomersApi {
  private readonly api = inject(ApiClient);

  public page(query: CustomerQuery): Observable<CustomerPage> {
    return this.api.get(
      CUSTOMERS,
      {
        page: query.page,
        size: query.size,
        sort: query.sort ?? 'created',
        direction: query.direction ?? 'asc',
        ...(query.search ? { q: query.search } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.locale ? { locale: query.locale } : {}),
      },
      { cache: false },
    );
  }
  public one(id: string): Observable<CustomerAccount> {
    return this.api.get(this.path(id), {}, { cache: false });
  }
  public invite(request: CustomerInvite): Observable<CustomerAccount> {
    return this.api.post(`${CUSTOMERS}/invitations`, request);
  }
  public edit(
    account: CustomerRevision,
    displayName: string | null,
    locale: Locale,
  ): Observable<CustomerAccount> {
    return this.api.patch(this.path(account.id), { version: account.version, displayName, locale });
  }
  public act(
    account: CustomerRevision,
    action: CustomerAction,
    notify: boolean,
  ): Observable<CustomerAccount | null> {
    const body = { version: account.version, ...(action === 'reactivate' ? { notify } : {}) };
    return action === 'delete'
      ? this.api.deleteBody<null>(this.path(account.id), body)
      : this.api.post(`${this.path(account.id)}/${action}`, body);
  }
  public bulk(
    items: readonly CustomerRevision[],
    action: CustomerAction,
    notify: boolean,
  ): Observable<readonly CustomerResult[]> {
    return this.api
      .post<{ results: readonly CustomerResult[] }>(
        `/api/admin/legacy-customers/bulk/${action}`,
        {
          items,
          ...(action === 'reactivate' ? { notify } : {}),
        },
        { handleForbidden: true },
      )
      .pipe(map(result => result.results));
  }
  public export(id: string): Observable<unknown> {
    return this.api.get(`${this.path(id)}/export`, {}, { cache: false });
  }
  private path(id: string): string {
    return `/api/admin/legacy-customers/${encodeURIComponent(id)}`;
  }
}
