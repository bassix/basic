import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';

import { type AdminMe } from './auth';

/**
 * The body of `PATCH /api/me` (R-32-33): only the display name (null or empty removes it), the language, and whether
 * the language is fixed in the profile (`true`) or follows the website (`false`); left out, the choice stays as it is.
 */
export interface ProfileChange {
  readonly version?: string;
  readonly displayName?: string | null;
  readonly locale?: Locale;
  readonly localeChosen?: boolean;
}

/** The body of `POST /api/me/change-password`: the current password proves the person, the new one replaces it. */
export interface PasswordChange {
  readonly currentPassword: string;
  readonly newPassword: string;
}

export interface SignedInDevice {
  readonly id: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastUsedAt: string;
  readonly rememberedUntil: string | null;
  readonly current: boolean;
}
export interface SignedInDevices {
  readonly items: readonly SignedInDevice[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

/**
 * The own account of the signed-in staff member (R-32-33, R-32-23): name and language, and the password with the
 * current one. `HttpMeApi` talks to the backend, `FakeMeApi` (`@basic/api/fake`) to the fake session.
 */
export abstract class MeApi {
  public abstract devices(page?: number): Observable<SignedInDevices>;
  public abstract endDevice(id: string): Observable<void>;
  public abstract endOtherDevices(): Observable<void>;
  public abstract confirmPassword(password: string): Observable<void>;

  /** Changes name or language; answers with the whole account. 422 `validation` on `displayName` or `locale`. */
  public abstract update(change: ProfileChange): Observable<AdminMe>;

  /**
   * Changes the password: 204, the current session continues with a new cookie and every other session ends. 422
   * `validation` on `currentPassword` (`invalid`) or `newPassword`, or `password_check_unavailable`.
   */
  public abstract changePassword(change: PasswordChange): Observable<void>;
}

@Injectable()
export class HttpMeApi extends MeApi {
  private readonly api = inject(ApiClient);
  public devices(page = 1): Observable<SignedInDevices> {
    return this.api.get<SignedInDevices>('/api/me/devices', { page }, { cache: false });
  }
  public endDevice(id: string): Observable<void> {
    return this.api.post<void>(`/api/me/devices/${encodeURIComponent(id)}/end`, {});
  }
  public endOtherDevices(): Observable<void> {
    return this.api.post<void>('/api/me/devices/end-others', {});
  }
  public confirmPassword(password: string): Observable<void> {
    return this.api.post<void>('/api/login/confirm', { password });
  }

  public update(change: ProfileChange): Observable<AdminMe> {
    return this.api.patch<AdminMe>('/api/me', change);
  }

  public changePassword(change: PasswordChange): Observable<void> {
    return this.api.post<void>('/api/me/change-password', change);
  }
}
