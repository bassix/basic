import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

/**
 * The signed-in customer as they see themselves (`GET /api/customer/me`): name and phone are `null` when the
 * customer has none or when staff entered them without sharing.
 */
export interface CustomerSelf {
  /** The id of the customer account. */
  readonly id: string;
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly phone: string | null;
  readonly locale: string;
  readonly displayName: string | null;
  /** True while a link for a new address is open; the new address itself is never part of this answer. */
  readonly emailChangePending: boolean;
  /** What a change has to name: a number over what the customer sees, sent back as it came. It is no counter. */
  readonly version: number;
}

/** What a customer may change about themselves; the address is no member (plan 31, R-31-05). */
export interface CustomerSelfChanges {
  readonly firstName?: string | null;
  readonly lastName?: string | null;
  readonly phone?: string | null;
  readonly locale?: string;
}

export interface CustomerDevice {
  readonly id: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastUsedAt: string;
  /** Until when "stay signed in" holds; `null` for a device that only has its session. */
  readonly rememberedUntil: string | null;
  readonly current: boolean;
}

export interface CustomerDevicePage {
  readonly items: readonly CustomerDevice[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

/** The body of the two link routes: the token of the link, the honeypot and the `email-change` form token. */
export interface CustomerEmailLink extends FormToken {
  readonly token: string;
  readonly hp: string;
}

/** A comment of the signed-in customer; the session says who writes. The form token has the purpose `comment`. */
export interface CustomerComment extends FormToken {
  readonly post: string;
  readonly locale: string;
  readonly message: string;
  readonly hp: string;
  /** Asked for only while the customer has no name of their own to show (`displayName` is `null`). */
  readonly name?: string;
  readonly parent?: string;
  readonly challenge?: string;
}

/**
 * Own details, password, e-mail address, devices and data of the customer area (plan 31, section 6.1). Every answer is
 * personal: reads stay out of the transfer cache, and only the browser asks. The staff routes under `/api/me` are
 * never called here.
 */
@Injectable({ providedIn: 'root' })
export class CustomerSelfApi {
  private readonly api = inject(ApiClient);

  public me(): Observable<CustomerSelf> {
    return this.api.get<CustomerSelf>('/api/customer/me', {}, { cache: false });
  }

  /**
   * 409 `version_conflict`, when what the customer sees has changed, carries `currentVersion`; 422 names the refused
   * fields.
   */
  public change(version: number, changes: CustomerSelfChanges): Observable<CustomerSelf> {
    return this.api.patch<CustomerSelf>('/api/customer/me', { version, ...changes });
  }

  /** This browser stays signed in; every other session and device of the account ends. */
  public changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.api.post<void>('/api/customer/change-password', { currentPassword, newPassword });
  }

  /** Always 202 for a correct password, for a free address and for one another customer holds. */
  public requestEmailChange(newEmail: string, password: string): Observable<void> {
    return this.api.post<void>('/api/customer/email', { newEmail, password });
  }

  /**
   * Reads the new address of a link without using it up; every dead link is 410 `link_invalid`. Without a session of
   * the account that asked for the link the answer is 401 `sign_in_required`, and the link still works afterwards.
   */
  public checkEmailChange(link: CustomerEmailLink): Observable<{ readonly newEmail: string }> {
    return this.api.post<{ readonly newEmail: string }>('/api/customer/email/check', link);
  }

  /** Changes the address in a session of the account that asked; that browser stays signed in. 401 as for the check. */
  public confirmEmailChange(link: CustomerEmailLink): Observable<void> {
    return this.api.post<void>('/api/customer/email/confirm', link);
  }

  public devices(page = 1): Observable<CustomerDevicePage> {
    return this.api.get<CustomerDevicePage>('/api/customer/devices', { page }, { cache: false });
  }

  /** 403 `password_confirmation_required` in a session restored by "stay signed in". */
  public endDevice(id: string): Observable<void> {
    return this.api.post<void>(`/api/customer/devices/${encodeURIComponent(id)}/end`, {});
  }

  public endOtherDevices(): Observable<void> {
    return this.api.post<void>('/api/customer/devices/end-others', {});
  }

  /** The step-up of a remembered session; a wrong password is 422 and spends the sign-in windows. */
  public confirmPassword(password: string): Observable<void> {
    return this.api.post<void>('/api/customer/login/confirm', { password });
  }

  /** The own data for a file `account.json`; five an hour, then 429 with the waiting time. */
  public export(): Observable<unknown> {
    return this.api.get<unknown>('/api/customer/export', {}, { cache: false });
  }

  /**
   * Closes the account: the address book is gone, every session ends, this one included. A wrong password is 422 and
   * spends the sign-in windows; 409 means that nothing changed and the customer can try again.
   */
  public close(password: string): Observable<void> {
    return this.api.post<void>('/api/customer/close', { password });
  }

  /** 202 for every comment that was taken, also one that waits; the answer never says which. */
  public comment(comment: CustomerComment): Observable<{ readonly status: 'accepted' }> {
    return this.api.post<{ readonly status: 'accepted' }>('/api/customer/comments', comment);
  }
}
