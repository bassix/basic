import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import { type FormToken } from '../../../../api/form-token';
import {
  type AdminMe,
  AuthApi,
  type AuthForm,
  type ForgotPasswordRequest,
  type LoginRequest,
  type SetPasswordRequest,
} from '../admin/auth';
import { type ProfileChange } from '../admin/me';

/** Sample account of the fakes: an administrator with the sorted actions of `ROLE_ADMIN` (`PermissionCatalog`). */
export const FAKE_ADMIN: AdminMe = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@example.com',
  displayName: 'Ada Admin',
  locale: 'en',
  modules: ['website', 'admin', 'contact', 'pages', 'blog', 'media', 'newsletter', 'statistics'],
  profiles: ['ROLE_ADMIN'],
  permissions: [
    'account.access',
    'account.export',
    'admin.access',
    'modules.read',
    'customers.read',
    'customers.write',
    'customers.invite',
    'customers.delete',
    'modules.write',
    'blog.delete',
    'blog.publish',
    'content.language.manage',
    'content.publish',
    'blog.read',
    'blog.write',
    'contact.delete',
    'contact.read',
    'contact.release',
    'contact.reply',
    'contact.status',
    'insights.visitors',
    'legal.publish',
    'legal.read',
    'legal.write',
    'mail.accounts.read',
    'mail.accounts.write',
    'mail.outbox.manage',
    'mail.outbox.read',
    'mail.status.read.editorial',
    'mail.status.read.service',
    'me.email',
    'me.password',
    'me.read',
    'me.update',
    'media.delete',
    'media.publish',
    'media.read',
    'media.update',
    'media.upload',
    'navigation.write',
    'newsletter.campaigns.read',
    'newsletter.campaigns.send',
    'newsletter.campaigns.write',
    'newsletter.erase',
    'newsletter.export',
    'newsletter.import',
    'newsletter.import.confirmed',
    'newsletter.subscribers.read',
    'newsletter.subscribers.write',
    'operator.read',
    'operator.write',
    'settings.content.read',
    'settings.content.write',
    'settings.identity.read',
    'settings.identity.write',
    'settings.security.read',
    'settings.security.write',
    'users.deactivate',
    'users.delete',
    'users.invite',
    'users.profiles',
    'users.read',
    'users.revoke',
  ],
};

/** Sample contact-service account: its own account plus reading contact requests and setting their status. */
export const FAKE_CONTACT: AdminMe = {
  id: '00000000-0000-4000-8000-000000000002',
  email: 'contact@example.com',
  displayName: 'Carl Contact',
  locale: 'en',
  modules: ['website', 'admin', 'contact', 'pages', 'blog', 'media', 'newsletter', 'statistics'],
  profiles: ['ROLE_CONTACT'],
  permissions: [
    'account.access',
    'account.export',
    'admin.access',
    'contact.read',
    'contact.reply',
    'contact.status',
    'mail.outbox.read',
    'mail.status.read.service',
    'me.email',
    'me.password',
    'me.read',
    'me.update',
  ],
};

/** Sample editorial account: its own account, legal documents, blog and media (comments follow later). */
export const FAKE_EDITORIAL: AdminMe = {
  id: '00000000-0000-4000-8000-000000000003',
  email: 'editorial@example.com',
  displayName: 'Eda Editorial',
  locale: 'en',
  modules: ['website', 'admin', 'contact', 'pages', 'blog', 'media', 'newsletter', 'statistics'],
  profiles: ['ROLE_EDITORIAL'],
  permissions: [
    'account.access',
    'account.export',
    'admin.access',
    'blog.delete',
    'blog.publish',
    'content.language.manage',
    'content.publish',
    'blog.read',
    'blog.write',
    'insights.visitors',
    'legal.publish',
    'legal.read',
    'legal.write',
    'mail.outbox.read',
    'mail.status.read.editorial',
    'me.email',
    'me.password',
    'me.read',
    'me.update',
    'media.delete',
    'media.publish',
    'media.read',
    'media.update',
    'media.upload',
    'newsletter.campaigns.read',
    'newsletter.campaigns.write',
  ],
};

/** The password of every fake account. */
export const FAKE_PASSWORD = 'fake-password';
/** Signing in with this address answers 429 with this wait, to see the rate-limit notice. */
export const FAKE_LIMITED = { email: 'limited@example.com', retryAfter: 90 } as const;

/** Link tokens of the reset and invitation fakes: `expired` answers 410, every other token is accepted. */
export const FAKE_EXPIRED_LINK = 'expired';
/** A new password the fakes treat as found in the known leaks (422 `compromised`). */
export const FAKE_COMPROMISED_PASSWORD = 'password1234';
/** A new password for which the fakes cannot reach the leak check (422 `password_check_unavailable`). */
export const FAKE_UNCHECKED_PASSWORD = 'check-unavailable';

export const FAKE_PAGES: AdminMe = {
  ...FAKE_ADMIN,
  id: '00000000-0000-4000-8000-000000000004',
  email: 'pages@example.com',
  contentModel: 'v4',
  permissions: [
    ...FAKE_ADMIN.permissions,
    'page.read',
    'page.write',
    'page.publish',
    'page.delete',
    'page.language.manage',
    'content.read',
    'content.write',
    'content.delete',
    'structure.read',
    'structure.write',
    'taxonomy.read',
    'taxonomy.write',
  ],
};
const ACCOUNTS: readonly AdminMe[] = [FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL, FAKE_PAGES];
/** The fake session survives a reload of the tab, like the session cookie of the backend. */
const SESSION_KEY = 'bx_fake_admin_session';
/** Name and language changed through `FakeMeApi`, per account, for the life of the tab. */
const PROFILE_KEY = 'bx_fake_admin_profile:';

/** The fake account signed in in this tab with its changed name and language, or null. */
export function fakeSignedIn(storage: Storage | undefined): AdminMe | null {
  const id = storage?.getItem(SESSION_KEY) ?? null;
  const account = ACCOUNTS.find(candidate => candidate.id === id);

  return account === undefined ? null : withProfile(storage, account);
}

/** Stores a name and language change (and the language choice) of a fake account; answers the changed account. */
export function storeFakeProfile(
  storage: Storage | undefined,
  account: AdminMe,
  change: ProfileChange,
): AdminMe {
  const changed = {
    ...account,
    ...(change.displayName === undefined ? {} : { displayName: change.displayName?.trim() ?? '' }),
    ...(change.locale === undefined ? {} : { locale: change.locale }),
    ...(change.localeChosen === undefined ? {} : { localeChosen: change.localeChosen }),
  };

  storage?.setItem(
    PROFILE_KEY + account.id,
    JSON.stringify({
      displayName: changed.displayName,
      locale: changed.locale,
      localeChosen: changed.localeChosen === true,
    }),
  );

  return changed;
}

function withProfile(storage: Storage | undefined, account: AdminMe): AdminMe {
  const stored = storage?.getItem(PROFILE_KEY + account.id);

  return stored ? { ...account, ...(JSON.parse(stored) as Partial<AdminMe>) } : account;
}

/** The refusal of the password rules of the backend (R-95-31) for `password` in `field`, or null when it passes. */
export function fakePasswordRefusal(field: string, password: string): ApiError | null {
  const length = [...password].length;
  const code =
    length === 0
      ? 'required'
      : length < 8
        ? 'too_short'
        : length > 128
          ? 'too_long'
          : password === FAKE_COMPROMISED_PASSWORD
            ? 'compromised'
            : null;

  if (password === FAKE_UNCHECKED_PASSWORD) {
    return new ApiError(422, { code: 'password_check_unavailable' });
  }

  return code === null
    ? null
    : new ApiError(422, { code: 'validation', violations: [{ field, code }] });
}

/**
 * The fake identity API: signed out at first, signs in the fake accounts with `FAKE_PASSWORD`, and refuses everything
 * else with the one 401 of the backend (R-95-15).
 */
@Injectable()
export class FakeAuthApi extends AuthApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage;

  public me(): Observable<AdminMe> {
    const account = fakeSignedIn(this.storage);

    return account === null
      ? fakeFailure(new ApiError(401), this.options)
      : fakeResponse(account, this.options);
  }

  public formToken(form: AuthForm, previous?: FormToken): Observable<FormToken> {
    const now = Math.floor(Date.now() / 1000);

    return fakeResponse(
      { ts0: previous?.ts0 ?? now, ts: now, nonce: '0'.repeat(32), sig: form.padEnd(64, '0') },
      this.options,
    );
  }

  public login(request: LoginRequest): Observable<AdminMe> {
    const email = request.email.trim().toLowerCase();
    const account = ACCOUNTS.find(candidate => candidate.email === email);

    if (email === FAKE_LIMITED.email) {
      return fakeFailure(
        new ApiError(429, { code: 'rate_limited', retryAfter: FAKE_LIMITED.retryAfter }),
        this.options,
      );
    }

    if (account === undefined || request.password !== FAKE_PASSWORD || request.hp !== '') {
      return fakeFailure(new ApiError(401, { code: 'invalid_credentials' }), this.options);
    }

    this.storage?.setItem(SESSION_KEY, account.id);

    return fakeResponse(withProfile(this.storage, account), this.options);
  }

  public logout(): Observable<void> {
    this.storage?.removeItem(SESSION_KEY);

    return fakeResponse(undefined, this.options);
  }

  public forgotPassword(_request: ForgotPasswordRequest): Observable<void> {
    return fakeResponse(undefined, this.options);
  }

  public resetPassword(request: SetPasswordRequest): Observable<void> {
    return this.redeem(request);
  }

  public acceptInvitation(request: SetPasswordRequest): Observable<void> {
    return this.redeem(request);
  }

  public checkInvitation(token: string): Observable<void> {
    return this.check(token);
  }

  public checkPasswordReset(token: string): Observable<void> {
    return this.check(token);
  }

  private check(token: string): Observable<void> {
    return token === FAKE_EXPIRED_LINK
      ? fakeFailure(new ApiError(410, { code: 'link_invalid' }), this.options)
      : fakeResponse(undefined, this.options);
  }

  /** A link redemption: 410 for the expired link or a filled honeypot, the password rules, else done (no session). */
  private redeem(request: SetPasswordRequest): Observable<void> {
    if (request.token === FAKE_EXPIRED_LINK || request.hp !== '') {
      return fakeFailure(new ApiError(410, { code: 'link_invalid' }), this.options);
    }

    const refusal = fakePasswordRefusal('password', request.password);

    return refusal === null
      ? fakeResponse(undefined, this.options)
      : fakeFailure(refusal, this.options);
  }
}
