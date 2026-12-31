import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { map, type Observable } from 'rxjs';

import { ApiClient, type ApiMutationOptions } from '../../../../api/api-client';

import { type AdminProfile } from './auth';

/** The profiles in the order the admin offers them; `ROLE_ADMIN` is never preselected (R-32-31 step 1). */
export const ADMIN_PROFILES: readonly AdminProfile[] = [
  'ROLE_ADMIN',
  'ROLE_EDITORIAL',
  'ROLE_CONTACT',
];

export type StaffStatus = 'pending' | 'active' | 'deactivated' | 'trash';

/** `invalidated`: the account's security version moved on (profile change), so the link is dead (R-32-30). */
export type InvitationState = 'open' | 'expired' | 'revoked' | 'invalidated';

/** The state of the invitation mail (R-95-51); `queued` stays while no mail transport works (R-32-31 step 4). */
export type MailDelivery = 'queued' | 'sending' | 'accepted' | 'unknown' | 'failed' | 'cancelled';

/** The newest invitation of a `pending` account. */
export interface StaffInvitation {
  readonly state: InvitationState;
  /** ISO 8601; the invitation was issued 48 hours before. */
  readonly expiresAt: string;
  /** Null while no mail was asked for. */
  readonly delivery: MailDelivery | null;
}

/** One account of `GET /api/admin/users` (R-32-34): never a hash, a token or the security version. */
export interface StaffAccount {
  readonly id: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly status: StaffStatus;
  readonly reactivationStatus?: 'pending' | 'active' | null;
  readonly restorationStatus?: 'pending' | 'active' | 'deactivated' | null;
  readonly profiles: readonly AdminProfile[];
  readonly locale: Locale;
  readonly createdAt: string;
  readonly lastLoginAt: string | null;
  /** Only for `pending` accounts, else null. */
  readonly invitation: StaffInvitation | null;
}

/** The optional filters of the user list; `search` matches the name or the address, the others are exact. */
export interface StaffFilter {
  readonly includeTrash?: boolean;
  readonly search?: string;
  readonly profile?: AdminProfile;
  readonly status?: StaffStatus;
}

export interface StaffPageQuery extends StaffFilter {
  readonly linkedId?: string;
  readonly page: number;
  readonly size: number;
  readonly sort?: 'created' | 'name' | 'email' | 'state' | 'lastLogin';
  readonly direction?: 'asc' | 'desc';
}

export interface StaffAccountPage {
  readonly items: readonly StaffAccount[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly size: number;
  readonly counts: Readonly<Record<StaffStatus | 'all', number>>;
}

/** The body of `POST /api/admin/users/invitations`; without `locale` the server takes the site default. */
export interface StaffInvitationRequest {
  readonly email: string;
  readonly displayName?: string | null;
  readonly locale?: Locale;
  readonly profiles: readonly AdminProfile[];
}

/** How long an invitation link lives (R-32-31). */
export const INVITATION_LIFETIME_MS = 48 * 60 * 60 * 1000;

/**
 * The user management of the admin API (R-32-31, R-32-34, R-32-35), only for administrators; the server decides with
 * `users.read`, `users.invite`, `users.revoke`, `users.profiles`, `users.deactivate` and
 * `users.delete`. Failures are `ApiError`s:
 * `invite` 409 for an address in use, `reinvite` and `revokeInvitation` 422 for an account that is no longer
 * `pending`, `changeProfiles` and `deactivate` 409 `last_admin` when no active administrator would remain.
 */
export abstract class UsersAdminApi {
  /** Normal accounts matching the filter, oldest first; includeTrash explicitly includes trashed accounts. */
  public abstract list(filter?: StaffFilter): Observable<readonly StaffAccount[]>;

  public abstract page(query: StaffPageQuery): Observable<StaffAccountPage>;
  public abstract profiles(id: string): Observable<StaffAccount>;

  /** A new `pending` account with an open invitation and its queued mail. */
  public abstract invite(request: StaffInvitationRequest): Observable<StaffAccount>;

  /** A new invitation for a `pending` account; every earlier link dies. */
  public abstract reinvite(id: string): Observable<StaffAccount>;

  public abstract endSessions(id: string): Observable<StaffAccount>;

  public abstract revokeInvitation(id: string): Observable<StaffAccount>;

  /**
   * Replaces the profiles; an open invitation of a `pending` account becomes `invalidated`. Leaving `ROLE_CUSTOMER` out
   * for an account that holds it erases the customer data, so the server refuses that with 409
   * `customer_access_removal` unless `removeCustomerAccess` says it is wanted, and with 409 `customers_module_off`
   * while the module Customers is off.
   */
  public abstract changeProfiles(
    id: string,
    profiles: readonly AdminProfile[],
    removeCustomerAccess?: boolean,
  ): Observable<StaffAccount>;

  /** Deactivates the account and ends sessions and links; explicit reactivation preserves credentials and profiles. */
  public abstract deactivate(id: string, options?: ApiMutationOptions): Observable<StaffAccount>;

  public abstract reactivate(
    id: string,
    options?: ApiMutationOptions,
    notify?: boolean,
  ): Observable<StaffAccount>;

  public abstract trash(id: string, options?: ApiMutationOptions): Observable<StaffAccount>;

  public abstract restore(id: string, options?: ApiMutationOptions): Observable<StaffAccount>;

  /**
   * Deletes an account in the trash permanently (`users.delete`);409 state_conflict otherwise.
   * 409 `own_account` protects the signed-in
   * administrator's own account, 409 `last_admin` when no active administrator would remain.
   */
  public abstract remove(id: string, options?: ApiMutationOptions): Observable<void>;
}

const USERS = '/api/admin/users';

@Injectable()
export class HttpUsersAdminApi extends UsersAdminApi {
  private readonly api = inject(ApiClient);
  public profiles(id: string): Observable<StaffAccount> {
    return this.api.get(`${this.path(id)}/profiles`, {}, { cache: false });
  }

  /** Complete directory contract retained for existing nonpaged callers. */
  public list(filter: StaffFilter = {}): Observable<readonly StaffAccount[]> {
    return this.api
      .get<{ items: readonly StaffAccount[] }>(USERS, this.params(filter), { cache: false })
      .pipe(map(list => list.items));
  }

  public page(query: StaffPageQuery): Observable<StaffAccountPage> {
    if (query.linkedId)
      return this.api.get<StaffAccount>(this.path(query.linkedId), {}, { cache: false }).pipe(
        map(item => ({
          items: [item],
          page: 1,
          pages: 1,
          total: 1,
          size: query.size,
          counts: { all: 1, pending: 0, active: 0, deactivated: 0, trash: 0, [item.status]: 1 },
        })),
      );
    return this.api.get(
      USERS,
      {
        ...this.params(query),
        page: query.page,
        size: query.size,
        sort: query.sort ?? 'created',
        direction: query.direction ?? 'asc',
      },
      { cache: false },
    );
  }

  private params(filter: StaffFilter): Record<string, string> {
    return {
      ...(filter.includeTrash ? { includeTrash: '1' } : {}),
      ...(filter.search?.trim() ? { q: filter.search.trim() } : {}),
      ...(filter.profile ? { profile: filter.profile } : {}),
      ...(filter.status ? { status: filter.status } : {}),
    };
  }

  public invite(request: StaffInvitationRequest): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${USERS}/invitations`, request);
  }

  public reinvite(id: string): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${this.path(id)}/invite`, {});
  }

  public endSessions(id: string): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${this.path(id)}/end-sessions`, {});
  }

  public revokeInvitation(id: string): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${this.path(id)}/revoke-invitation`, {});
  }

  public changeProfiles(
    id: string,
    profiles: readonly AdminProfile[],
    removeCustomerAccess = false,
  ): Observable<StaffAccount> {
    return this.api.patch<StaffAccount>(
      `${this.path(id)}/profiles`,
      removeCustomerAccess ? { profiles, removeCustomerAccess } : { profiles },
    );
  }

  public deactivate(id: string, options: ApiMutationOptions = {}): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${this.path(id)}/deactivate`, {}, options);
  }

  public reactivate(
    id: string,
    options: ApiMutationOptions = {},
    notify = false,
  ): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${this.path(id)}/reactivate`, { notify }, options);
  }

  public trash(id: string, options: ApiMutationOptions = {}): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${this.path(id)}/trash`, {}, options);
  }

  public restore(id: string, options: ApiMutationOptions = {}): Observable<StaffAccount> {
    return this.api.post<StaffAccount>(`${this.path(id)}/restore`, {}, options);
  }

  public remove(id: string, options: ApiMutationOptions = {}): Observable<void> {
    return this.api.delete(this.path(id), {}, options);
  }

  private path(id: string): string {
    return `${USERS}/${encodeURIComponent(id)}`;
  }
}
