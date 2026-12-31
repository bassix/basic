import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable, catchError, forkJoin, map, of } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import {
  CustomersApi,
  type CustomerAccount,
  type CustomerAction,
  type CustomerInvite,
  type CustomerPage,
  type CustomerQuery,
  type CustomerResult,
  type CustomerRevision,
} from '../customers';

import { FakeCustomerAccounts } from './fake-customer-accounts';

/** An in-memory directory with the same revision and trash boundaries as the HTTP adapter. */
@Injectable()
export class FakeCustomersApi extends CustomersApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private sequence = 0;
  private readonly store = inject(FakeCustomerAccounts);
  private get accounts(): CustomerAccount[] {
    return this.store.accounts;
  }
  private set accounts(accounts: CustomerAccount[]) {
    this.store.accounts = accounts;
  }
  private readonly prior = new Map<string, CustomerAccount['status']>();
  public page(query: CustomerQuery): Observable<CustomerPage> {
    const search = query.search?.trim().toLowerCase() ?? '';
    const found = this.accounts.filter(
      account =>
        account.profiles.includes('ROLE_CUSTOMER') &&
        (!query.locale || query.locale === account.locale) &&
        `${account.displayName ?? ''} ${account.email}`.toLowerCase().includes(search),
    );
    const counts = { all: 0, active: 0, pending: 0, deactivated: 0, trash: 0 };
    for (const account of found) {
      counts[account.status] += 1;
      if (account.status !== 'trash') counts.all += 1;
    }
    const items = found.filter(account =>
      query.status ? account.status === query.status : account.status !== 'trash',
    );
    const value = (account: CustomerAccount): string =>
      query.sort === 'name'
        ? (account.displayName ?? account.email)
        : query.sort === 'email'
          ? account.email
          : query.sort === 'state'
            ? account.status
            : query.sort === 'lastLogin'
              ? (account.lastLoginAt ?? '')
              : account.createdAt;
    items.sort(
      (a, b) =>
        (query.direction === 'desc' ? -1 : 1) * value(a).localeCompare(value(b)) ||
        a.id.localeCompare(b.id),
    );
    return fakeResponse(
      {
        items: items.slice((query.page - 1) * query.size, query.page * query.size),
        total: items.length,
        page: query.page,
        size: query.size,
        pages: Math.max(1, Math.ceil(items.length / query.size)),
        counts,
      },
      this.options,
    );
  }
  public one(id: string): Observable<CustomerAccount> {
    const account = this.accounts.find(account => account.id === id);
    return account
      ? fakeResponse(account, this.options)
      : fakeFailure(new ApiError(404), this.options);
  }
  public invite(request: CustomerInvite): Observable<CustomerAccount> {
    const existing = this.accounts.find(
      account => account.email.toLowerCase() === request.email.trim().toLowerCase(),
    );
    if (existing)
      return fakeFailure(
        new ApiError(409, {
          code: 'account_exists',
          accountId: existing.id,
          violations: [
            { field: 'email', code: existing.status === 'trash' ? 'trash' : 'customer' },
          ],
        }),
        this.options,
      );
    const account: CustomerAccount = {
      id: '00000000-0000-7000-8000-' + String(++this.sequence).padStart(12, '0'),
      email: request.email.trim(),
      displayName: request.displayName ?? null,
      locale: request.locale ?? 'en',
      status: 'pending',
      profiles: ['ROLE_CUSTOMER'],
      version: 1,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      invitation: {
        state: 'open',
        delivery: 'queued',
        expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      },
      registered: false,
      registeredAt: null,
      confirmedAt: null,
      invitedAt: new Date().toISOString(),
      registrationExpired: false,
    };
    this.accounts = [...this.accounts, account];
    return fakeResponse(account, this.options);
  }
  public edit(
    account: CustomerRevision,
    displayName: string | null,
    locale: Locale,
  ): Observable<CustomerAccount> {
    return this.change(account, current => ({ ...current, displayName, locale }));
  }
  public act(
    account: CustomerRevision,
    action: CustomerAction,
    _notify: boolean,
  ): Observable<CustomerAccount | null> {
    const current = this.accounts.find(item => item.id === account.id);
    if (!current) return fakeFailure(new ApiError(404), this.options);
    if (current.version !== account.version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (action === 'delete') {
      if (current.status !== 'trash')
        return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
      this.accounts = this.accounts.filter(item => item.id !== current.id);
      return fakeResponse(null, this.options);
    }
    if (action === 'trash') this.prior.set(current.id, current.status);
    const status =
      action === 'trash'
        ? 'trash'
        : action === 'deactivate'
          ? 'deactivated'
          : action === 'restore'
            ? (this.prior.get(current.id) ?? 'pending')
            : action === 'reactivate'
              ? (current.reactivationStatus ?? 'pending')
              : current.status;
    return this.change(account, item => ({
      ...item,
      status,
      reactivationStatus:
        action === 'deactivate' ? (item.status === 'active' ? 'active' : 'pending') : null,
    }));
  }
  public bulk(
    items: readonly CustomerRevision[],
    action: CustomerAction,
    notify: boolean,
  ): Observable<readonly CustomerResult[]> {
    return forkJoin(
      items.map(item =>
        this.act(item, action, notify).pipe(
          map((): CustomerResult => ({ id: item.id, status: 'ok' })),
          catchError((error: unknown) =>
            of<CustomerResult>({
              id: item.id,
              status: 'failed',
              code: error instanceof ApiError ? (error.code ?? 'not_found') : 'store_unavailable',
            }),
          ),
        ),
      ),
    );
  }
  public export(id: string): Observable<unknown> {
    return this.one(id);
  }
  private change(
    revision: CustomerRevision,
    update: (account: CustomerAccount) => CustomerAccount,
  ): Observable<CustomerAccount> {
    const current = this.accounts.find(account => account.id === revision.id);
    if (!current) return fakeFailure(new ApiError(404), this.options);
    if (current.version !== revision.version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    const account = { ...update(current), version: current.version + 1 };
    this.accounts = this.accounts.map(item => (item.id === account.id ? account : item));
    return fakeResponse(account, this.options);
  }
}
