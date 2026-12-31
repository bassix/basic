import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { type FormToken } from '../../../../api/form-token';

/** The four fixed, combinable permission profiles (92 "Permissions"). */
export type AdminProfile = 'ROLE_ADMIN' | 'ROLE_EDITORIAL' | 'ROLE_CONTACT' | 'ROLE_CUSTOMER';

/** Shared gate for admin entry and public links; unknown or absent permissions fail closed. */
export function canEnterAdmin(account: Pick<AdminMe, 'permissions'> | null | undefined): boolean {
  return Array.isArray(account?.permissions) && account.permissions.includes('admin.access');
}

/** `GET /api/me`: the signed-in staff member with the actions their profiles allow (92 "API contract"). */
export interface AdminMe {
  readonly version?: string;
  readonly emailChangePending?: boolean;
  readonly accountEntries?: readonly { id: string; label: string; page: string }[];
  /** Present only for the opt-in v4 editor; the v3 account contract remains unchanged. */
  readonly contentModel?: 'v4';
  /** Full active module list for the signed-in admin; absent means off. */
  readonly modules?: readonly string[];
  readonly id: string;
  readonly email: string;
  /** Empty when the person has not set one; the UI then shows the e-mail address. */
  readonly displayName: string;
  readonly locale: Locale;
  /** True while the admin language is fixed in the profile; otherwise the admin follows the website's language. */
  readonly localeChosen?: boolean;
  readonly profiles: readonly AdminProfile[];
  readonly permissions: readonly string[];
}

/** The purposes of the signed form tokens of the anonymous admin forms (R-95-11). */
export type AuthForm =
  | 'login'
  | 'account-login'
  | 'forgot'
  | 'reset'
  | 'invite'
  | 'register'
  | 'confirm'
  | 'account-forgot'
  | 'account-reset'
  | 'email-change';

/** The body of `POST /api/login` (92 "Authentication"): the credentials, the honeypot and the `login` token. */
export interface LoginRequest extends FormToken {
  readonly email: string;
  readonly password: string;
  /** The honeypot: sent as the field was left, empty by a person. */
  readonly hp: string;
  readonly remember?: boolean;
}

/** The body of `POST /api/password/forgot` (R-95-34): the address, the honeypot and the `forgot` token. */
export interface ForgotPasswordRequest extends FormToken {
  readonly email: string;
  readonly hp: string;
}

/**
 * The body of `POST /api/password/reset` and `POST /api/invitations/accept`: the token of the link, the new password,
 * the honeypot and the `reset` or `invite` form token.
 */
export interface SetPasswordRequest extends FormToken {
  readonly token: string;
  readonly password: string;
  readonly hp: string;
}

/**
 * The identity part of the admin API (R-32-23): an abstract class, so it is the injection token as well. The UI only
 * knows this contract; `HttpAuthApi` talks to the backend, `FakeAuthApi` (`@basic/api/fake`) serves sample data in
 * specs and the development configuration. Failures are `ApiError`s.
 */
export abstract class AuthApi {
  /** The signed-in account; fails with status 401 without a session. */
  public abstract me(): Observable<AdminMe>;

  /** A form token of `form`; with `previous` a refresh that keeps its `ts0`. */
  public abstract formToken(form: AuthForm, previous?: FormToken): Observable<FormToken>;

  /**
   * Signs in and answers with the account. Every refusal of the credentials (unknown, wrong, pending, deactivated,
   * honeypot) is the same 401 (R-95-15); 422 `token_expired` asks for a fresh token, 429 carries `Retry-After`.
   */
  public abstract login(request: LoginRequest): Observable<AdminMe>;

  /** Ends the session on the server. */
  public abstract logout(): Observable<void>;

  /** Asks for a reset link; the answer is the same 202 for every address (R-95-34). */
  public abstract forgotPassword(request: ForgotPasswordRequest): Observable<void>;

  /**
   * Sets a new password through a reset link. 410 `link_invalid` for any problem of the link, 422 `validation` on the
   * password or `password_check_unavailable` (the link stays usable). Success ends every session of the account.
   */
  public abstract resetPassword(request: SetPasswordRequest): Observable<void>;

  /** Sets the first password through an invitation link; the answers are those of `resetPassword`, no session. */
  public abstract acceptInvitation(request: SetPasswordRequest): Observable<void>;

  /**
   * Asks, without consuming anything, whether an invitation link can still be used: done when it can, 410
   * `link_invalid` for every dead link (unknown, expired, revoked, replaced, used), so the page shows it at once.
   */
  public abstract checkInvitation(token: string): Observable<void>;

  /** The same read-only question for a reset link (`POST /api/password/check`), answered like `checkInvitation`. */
  public abstract checkPasswordReset(token: string): Observable<void>;
}

const SESSION_REQUESTS =
  /^\/api\/(?:login|logout|forms\/token|password\/(?:forgot|check|reset)|invitations\/(?:accept|check))(?:[?#]|$)/;

/**
 * Whether a request is one of the session's own (sign-in, sign-out, the form token, reading the account) or of the
 * anonymous link pages (forgot, reset, invitation): their 401 and 403 answer the caller (wrong credentials, nobody
 * signed in), not the admin's interceptor (R-32-13).
 */
export function isSessionRequest(url: string, method: string): boolean {
  return (
    url === '/api/login/confirm' ||
    SESSION_REQUESTS.test(url) ||
    (url === '/api/me' && method === 'GET')
  );
}

@Injectable()
export class HttpAuthApi extends AuthApi {
  private readonly api = inject(ApiClient);

  public me(): Observable<AdminMe> {
    return this.api.get<AdminMe>('/api/me', {}, { cache: false });
  }

  public formToken(form: AuthForm, previous?: FormToken): Observable<FormToken> {
    return this.api.get<FormToken>('/api/forms/token', { form, ...previous }, { cache: false });
  }

  public login(request: LoginRequest): Observable<AdminMe> {
    return this.api.post<AdminMe>('/api/login', request);
  }

  public logout(): Observable<void> {
    return this.api.post<void>('/api/logout', {});
  }

  public forgotPassword(request: ForgotPasswordRequest): Observable<void> {
    return this.api.post<void>('/api/password/forgot', request);
  }

  public resetPassword(request: SetPasswordRequest): Observable<void> {
    return this.api.post<void>('/api/password/reset', request);
  }

  public acceptInvitation(request: SetPasswordRequest): Observable<void> {
    return this.api.post<void>('/api/invitations/accept', request);
  }

  public checkInvitation(token: string): Observable<void> {
    return this.api.post<void>('/api/invitations/check', { token });
  }

  public checkPasswordReset(token: string): Observable<void> {
    return this.api.post<void>('/api/password/check', { token });
  }
}
