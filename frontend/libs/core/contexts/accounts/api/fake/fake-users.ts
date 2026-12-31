import { Injectable, inject } from '@angular/core';
import { map, type Observable } from 'rxjs';

import { ApiError, type ApiViolation } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import { FakeCustomerAccounts } from '../../../customers/api/fake/fake-customer-accounts';
import { type AdminProfile } from '../admin/auth';
import {
  INVITATION_LIFETIME_MS,
  type InvitationState,
  type MailDelivery,
  type StaffAccount,
  type StaffAccountPage,
  type StaffFilter,
  type StaffInvitation,
  type StaffInvitationRequest,
  type StaffPageQuery,
  UsersAdminApi,
} from '../admin/users';

import { FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL } from './fake-auth';

const MINUTE = 60_000;

/** An invitation issued `minutesAgo` minutes ago in this state, with this mail state. */
function invitation(
  state: InvitationState,
  minutesAgo: number,
  delivery: MailDelivery | null,
): StaffInvitation {
  const issued = Date.now() - minutesAgo * MINUTE;

  return { state, delivery, expiresAt: new Date(issued + INVITATION_LIFETIME_MS).toISOString() };
}

/** email, name, status, profiles, invitation: one sample per state of the user list (R-32-34). */
const SAMPLES: readonly (readonly [
  string,
  string | null,
  StaffAccount['status'],
  AdminProfile[],
  StaffAccount['invitation'],
])[] = [
  [FAKE_ADMIN.email, FAKE_ADMIN.displayName, 'active', ['ROLE_ADMIN'], null],
  [FAKE_CONTACT.email, FAKE_CONTACT.displayName, 'active', ['ROLE_CONTACT'], null],
  [FAKE_EDITORIAL.email, FAKE_EDITORIAL.displayName, 'active', ['ROLE_EDITORIAL'], null],
  [
    'nina@example.com',
    'Nina New',
    'pending',
    ['ROLE_EDITORIAL'],
    invitation('open', 5, 'accepted'),
  ],
  ['quinn@example.com', null, 'pending', ['ROLE_CONTACT'], invitation('open', 90, 'queued')],
  ['fay@example.com', 'Fay Failed', 'pending', ['ROLE_CONTACT'], invitation('open', 30, 'failed')],
  [
    'eli@example.com',
    'Eli Expired',
    'pending',
    ['ROLE_EDITORIAL'],
    invitation('expired', 3_000, 'accepted'),
  ],
  [
    'rob@example.com',
    'Rob Revoked',
    'pending',
    ['ROLE_EDITORIAL'],
    invitation('revoked', 600, 'cancelled'),
  ],
  [
    'ivy@example.com',
    'Ivy Invalidated',
    'pending',
    ['ROLE_CONTACT'],
    invitation('invalidated', 120, 'accepted'),
  ],
  ['dan@example.com', 'Dan Deactivated', 'deactivated', ['ROLE_CONTACT'], null],
];

/**
 * The fake user management (R-32-23): one account per state, changed like the backend of R-32-31 and R-32-35, with
 * `admin@example.com` as the only active administrator, so demoting or deactivating it answers 409 `last_admin`.
 * Changes live as long as the app.
 */
@Injectable()
export class FakeUsersAdminApi extends UsersAdminApi {
  private readonly customers = inject(FakeCustomerAccounts);
  private directory(): readonly StaffAccount[] {
    return [
      ...this.accounts,
      ...this.customers.accounts.filter(account =>
        account.profiles.some(profile => profile !== 'ROLE_CUSTOMER'),
      ),
    ];
  }
  public profiles(id: string): Observable<StaffAccount> {
    const account =
      this.accounts.find(account => account.id === id) ??
      this.customers.accounts.find(account => account.id === id);
    return account ? fakeResponse(account, this.options) : this.refuse(404);
  }
  private readonly priorStates = new Map<string, StaffAccount['status']>();
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private accounts: StaffAccount[] = SAMPLES.map(
    ([email, displayName, status, profiles, open], index) => ({
      id:
        [FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL][index]?.id ??
        `00000000-0000-4000-a000-${String(index + 1).padStart(12, '0')}`,
      email,
      displayName,
      status,
      profiles,
      locale: 'en',
      createdAt: new Date(Date.now() - (10 - index) * 1_440 * MINUTE).toISOString(),
      lastLoginAt:
        status === 'pending'
          ? null
          : new Date(Date.now() - (index + 1) * 60 * MINUTE).toISOString(),
      invitation: open,
    }),
  );

  public list(filter: StaffFilter = {}): Observable<readonly StaffAccount[]> {
    const needle = (filter.search ?? '').trim().toLowerCase();
    const candidates = this.directory();
    const matches = candidates.filter(
      account =>
        (filter.status === undefined || account.status === filter.status) &&
        (filter.includeTrash === true || filter.status === 'trash' || account.status !== 'trash') &&
        (filter.profile === undefined || account.profiles.includes(filter.profile)) &&
        (needle === '' ||
          account.email.toLowerCase().includes(needle) ||
          (account.displayName ?? '').toLowerCase().includes(needle)),
    );

    return fakeResponse(matches, this.options);
  }

  public page(query: StaffPageQuery): Observable<StaffAccountPage> {
    return this.list({
      search: query.search,
      ...(query.profile ? { profile: query.profile } : {}),
      includeTrash: true,
    }).pipe(
      map(all => {
        const counts = { all: 0, active: 0, pending: 0, deactivated: 0, trash: 0 };
        for (const account of all) {
          counts[account.status]++;
          if (account.status !== 'trash') counts.all++;
        }
        const pick = (account: StaffAccount): string => {
          switch (query.sort) {
            case 'name':
              return (account.displayName ?? account.email).toLowerCase();
            case 'email':
              return account.email.toLowerCase();
            case 'lastLogin':
              return account.lastLoginAt ?? '';
            case 'state':
              return account.status;
            default:
              return account.createdAt;
          }
        };
        const matches = all
          .filter(account =>
            query.status
              ? account.status === query.status
              : query.includeTrash === true || account.status !== 'trash',
          )
          .sort((a, b) => {
            const primary = (query.direction === 'desc' ? -1 : 1) * pick(a).localeCompare(pick(b));
            const name =
              query.sort === 'state'
                ? (a.displayName ?? a.email)
                    .toLowerCase()
                    .localeCompare((b.displayName ?? b.email).toLowerCase())
                : 0;
            return primary || name || a.id.localeCompare(b.id);
          });
        return {
          items: matches.slice((query.page - 1) * query.size, query.page * query.size),
          total: matches.length,
          page: query.page,
          size: query.size,
          pages: Math.max(1, Math.ceil(matches.length / query.size)),
          counts,
        };
      }),
    );
  }

  public invite(request: StaffInvitationRequest): Observable<StaffAccount> {
    const email = request.email.replace(/\s/g, '').toLowerCase();
    const violations: ApiViolation[] = [
      ...(/^[^@]+@[^@]+\.[^@]+$/.test(email) ? [] : [{ field: 'email', code: 'invalid' } as const]),
      ...(request.profiles.length > 0 ? [] : [{ field: 'profiles', code: 'required' } as const]),
    ];

    if (violations.length > 0) {
      return this.refuse(422, { code: 'validation', violations });
    }

    const existing = [...this.accounts, ...this.customers.accounts].find(
      account => account.email === email,
    );
    if (existing?.status === 'trash') {
      return this.refuse(409, {
        code: 'account_exists',
        accountId: existing.id,
        violations: [{ field: 'email', code: 'trash' }],
      });
    }

    if (existing) {
      return this.refuse(409, {
        code: 'account_exists',
        accountId: existing.id,
        violations: [
          {
            field: 'email',
            code: existing.profiles.includes('ROLE_CUSTOMER') ? 'customer' : 'staff',
          },
        ],
      });
    }

    const name = request.displayName?.trim() ?? '';
    const account: StaffAccount = {
      id: globalThis.crypto.randomUUID(),
      email,
      displayName: name === '' ? null : name,
      status: 'pending',
      profiles: [...request.profiles],
      locale: request.locale ?? 'en',
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      invitation: invitation('open', 0, 'queued'),
    };

    this.accounts = [...this.accounts, account];

    return fakeResponse(account, this.options);
  }

  public reinvite(id: string): Observable<StaffAccount> {
    return this.pending(id, () => ({ invitation: invitation('open', 0, 'queued') }));
  }

  public endSessions(id: string): Observable<StaffAccount> {
    return this.change(id, false, () => ({}));
  }

  public revokeInvitation(id: string): Observable<StaffAccount> {
    return this.pending(id, account =>
      account.invitation?.state === 'open'
        ? { invitation: { ...account.invitation, state: 'revoked', delivery: 'cancelled' } }
        : {},
    );
  }

  public changeProfiles(
    id: string,
    profiles: readonly AdminProfile[],
    removeCustomerAccess = false,
  ): Observable<StaffAccount> {
    const own = this.directory().find(account => account.id === id);
    const addingOwnCustomer =
      own !== undefined &&
      !own.profiles.includes('ROLE_CUSTOMER') &&
      profiles.includes('ROLE_CUSTOMER') &&
      profiles.length === own.profiles.length + 1 &&
      own.profiles.every(profile => profiles.includes(profile));
    if (id === FAKE_ADMIN.id && !addingOwnCustomer)
      return this.refuse(409, { code: 'own_account' });
    if (profiles.length === 0) {
      return this.refuse(422, {
        code: 'validation',
        violations: [{ field: 'profiles', code: 'required' }],
      });
    }

    const customer = this.customers.accounts.find(account => account.id === id);
    // as the API: a missing profile Customer erases the customer data, so it has to be said on purpose
    if (
      (own ?? customer)?.profiles.includes('ROLE_CUSTOMER') === true &&
      !profiles.includes('ROLE_CUSTOMER') &&
      !removeCustomerAccess
    )
      return this.refuse(409, { code: 'customer_access_removal' });

    if (customer) {
      const changed = { ...customer, profiles: [...profiles], version: customer.version + 1 };
      this.customers.accounts = this.customers.accounts.map(account =>
        account.id === id ? changed : account,
      );
      return fakeResponse(changed, this.options);
    }
    return this.change(id, !profiles.includes('ROLE_ADMIN'), account => ({
      profiles: [...profiles],
      invitation:
        account.invitation?.state === 'open'
          ? { ...account.invitation, state: 'invalidated' }
          : account.invitation,
    }));
  }

  public deactivate(id: string): Observable<StaffAccount> {
    if (id === FAKE_ADMIN.id) return this.refuse(409, { code: 'own_account' });
    if (this.directory().find(account => account.id === id)?.status === 'trash')
      return this.refuse(409, { code: 'state_conflict' });
    return this.change(id, true, account => ({
      status: 'deactivated',
      invitation: null,
      reactivationStatus:
        account.reactivationStatus ?? (account.status === 'pending' ? 'pending' : 'active'),
    }));
  }

  public reactivate(id: string): Observable<StaffAccount> {
    if (id === FAKE_ADMIN.id) return this.refuse(409, { code: 'own_account' });
    if (this.directory().find(account => account.id === id)?.status !== 'deactivated')
      return this.refuse(409, { code: 'state_conflict' });
    return this.change(id, false, account => ({
      status: account.reactivationStatus ?? 'active',
      reactivationStatus: null,
    }));
  }

  public trash(id: string): Observable<StaffAccount> {
    if (id === FAKE_ADMIN.id) return this.refuse(409, { code: 'own_account' });
    const prior = this.directory().find(account => account.id === id)?.status;
    if (prior === 'trash') return this.refuse(409, { code: 'state_conflict' });
    return this.change(id, true, account => {
      this.priorStates.set(id, account.status);
      return {
        status: 'trash',
        restorationStatus: prior ?? null,
        invitation: account.invitation ? { ...account.invitation, state: 'revoked' } : null,
      };
    });
  }

  public restore(id: string): Observable<StaffAccount> {
    const prior = this.priorStates.get(id);
    if (this.directory().find(account => account.id === id)?.status !== 'trash' || !prior)
      return this.refuse(409, { code: 'state_conflict' });
    this.priorStates.delete(id);
    return this.change(id, false, () => ({ status: prior, restorationStatus: null }));
  }

  public remove(id: string): Observable<void> {
    const account = this.directory().find(item => item.id === id);

    if (account === undefined) {
      return this.refuse(404);
    }

    if (id === FAKE_ADMIN.id) {
      return this.refuse(409, { code: 'own_account' });
    }

    if (isActiveAdmin(account) && this.directory().filter(isActiveAdmin).length === 1) {
      return this.refuse(409, { code: 'last_admin' });
    }

    if (account.status !== 'trash') return this.refuse(409, { code: 'state_conflict' });

    this.accounts = this.accounts.filter(item => item.id !== id);
    this.customers.accounts = this.customers.accounts.filter(item => item.id !== id);
    this.priorStates.delete(id);

    return fakeResponse(undefined, this.options);
  }

  /** A change of a `pending` account; any other status is refused like the backend (422 `not_pending`). */
  private pending(
    id: string,
    change: (account: StaffAccount) => Partial<StaffAccount>,
  ): Observable<StaffAccount> {
    const account = this.directory().find(item => item.id === id);

    if (account !== undefined && account.status !== 'pending') {
      return this.refuse(422, { code: 'validation' });
    }

    return this.change(id, false, change);
  }

  /** Applies a change; `demotes` marks one that takes the account out of the active administrators. */
  private change(
    id: string,
    demotes: boolean,
    change: (account: StaffAccount) => Partial<StaffAccount>,
  ): Observable<StaffAccount> {
    const account = this.directory().find(item => item.id === id);

    if (account === undefined) {
      return this.refuse(404);
    }

    if (demotes && isActiveAdmin(account) && this.directory().filter(isActiveAdmin).length === 1) {
      return this.refuse(409, { code: 'last_admin' });
    }

    const patch = change(account);
    const changed = { ...account, ...patch };

    this.accounts = this.accounts.map(item => (item.id === id ? changed : item));
    if (
      changed.profiles.includes('ROLE_CUSTOMER') ||
      this.customers.accounts.some(item => item.id === id)
    ) {
      this.customers.adopt(changed);
      this.accounts = this.accounts.filter(item => item.id !== id);
    }

    return fakeResponse(changed, this.options);
  }

  private refuse<T>(
    status: number,
    details?: ConstructorParameters<typeof ApiError>[1],
  ): Observable<T> {
    return fakeFailure(new ApiError(status, details), this.options);
  }
}

function isActiveAdmin(account: StaffAccount): boolean {
  return account.status === 'active' && account.profiles.includes('ROLE_ADMIN');
}
