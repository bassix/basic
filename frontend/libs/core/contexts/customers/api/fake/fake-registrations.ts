import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiError, type ApiViolation } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import {
  type Registration,
  type RegistrationAction,
  type RegistrationPage,
  type RegistrationQuery,
  type RegistrationRevision,
  RegistrationsApi,
} from '../registrations';

/** Registrations in memory with the states, revisions and refusals of the HTTP adapter. */
@Injectable()
export class FakeRegistrationsApi extends RegistrationsApi {
  public readonly source = FAKE_API_MARKER;
  public registrations: Registration[] = [];
  /** Addresses that have an account by now, so a restore is refused. */
  public accounts: string[] = [];
  private readonly options = inject(FAKE_API_OPTIONS);

  public page(query: RegistrationQuery): Observable<RegistrationPage> {
    const search = query.search?.trim().toLowerCase() ?? '';
    const found = this.registrations.filter(one =>
      `${one.firstName ?? ''} ${one.lastName ?? ''} ${one.email}`.toLowerCase().includes(search),
    );
    const counts = { all: 0, pending: 0, expired: 0, trash: 0 };
    for (const { status } of found) {
      counts[status] += 1;
      if (status !== 'trash') counts.all += 1;
    }
    const value = (one: Registration): string =>
      query.sort === 'email' ? one.email : one.pendingSince;
    const items = found
      .filter(({ status }) => (query.view ? status === query.view : status !== 'trash'))
      .sort(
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

  public act(
    revision: RegistrationRevision,
    action: RegistrationAction,
  ): Observable<Registration | null> {
    const current = this.registrations.find(one => one.id === revision.id);
    if (!current) return fakeFailure(new ApiError(404), this.options);
    if (current.version !== revision.version) return this.refused('version_conflict');
    const refusal = this.refusal(current, action);
    if (refusal !== null) return refusal;
    if (action === 'delete') {
      this.registrations = this.registrations.filter(one => one.id !== current.id);
      return fakeResponse(null, this.options);
    }
    const next: Registration = {
      ...current,
      status: action === 'trash' ? 'trash' : 'pending',
      linkExpiresAt: null,
      pendingSince: action === 'restore' ? new Date().toISOString() : current.pendingSince,
      version: current.version + 1,
    };
    this.registrations = this.registrations.map(one => (one.id === next.id ? next : one));
    return fakeResponse(next, this.options);
  }

  private refusal(current: Registration, action: RegistrationAction): Observable<never> | null {
    if (action === 'delete')
      return current.status === 'pending' ? this.refused('state_conflict') : null;
    if ((action === 'trash') === (current.status === 'trash'))
      return this.refused('state_conflict');
    if (action === 'trash') return null;
    if (this.accounts.includes(current.email)) return this.refused('state_conflict', 'has_account');
    return this.registrations.some(one => one.email === current.email && one.status === 'pending')
      ? this.refused('state_conflict', 'pending')
      : null;
  }

  private refused(code: string, violation?: ApiViolation['code']): Observable<never> {
    return fakeFailure(
      new ApiError(409, {
        code,
        ...(violation ? { violations: [{ field: 'email', code: violation }] } : {}),
      }),
      this.options,
    );
  }
}
