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
import { type AdminMe } from '../admin/auth';
import { MeApi, type PasswordChange, type ProfileChange, type SignedInDevices } from '../admin/me';

import { FAKE_PASSWORD, fakePasswordRefusal, fakeSignedIn, storeFakeProfile } from './fake-auth';

/**
 * The fake own account: changes name and language of the fake session (kept for the tab, so `FakeAuthApi.me()` reads
 * them back) and checks a password change against `FAKE_PASSWORD`; sign-in keeps `FAKE_PASSWORD`.
 */
@Injectable()
export class FakeMeApi extends MeApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage;

  public devices(): Observable<SignedInDevices> {
    return fakeSignedIn(this.storage) === null
      ? fakeFailure(new ApiError(401), this.options)
      : fakeResponse({ items: [], total: 0, page: 1, pages: 1 }, this.options);
  }
  public endDevice(_id: string): Observable<void> {
    return fakeResponse(undefined, this.options);
  }
  public endOtherDevices(): Observable<void> {
    return fakeResponse(undefined, this.options);
  }
  public confirmPassword(password: string): Observable<void> {
    return password === FAKE_PASSWORD
      ? fakeResponse(undefined, this.options)
      : fakeFailure(this.violation('password', 'invalid'), this.options);
  }
  public update(change: ProfileChange): Observable<AdminMe> {
    const account = fakeSignedIn(this.storage);

    if (account === null) {
      return fakeFailure(new ApiError(401), this.options);
    }

    if ((change.displayName?.trim().length ?? 0) > 100) {
      return fakeFailure(this.violation('displayName', 'too_long'), this.options);
    }

    return fakeResponse(storeFakeProfile(this.storage, account, change), this.options);
  }

  public changePassword(change: PasswordChange): Observable<void> {
    if (fakeSignedIn(this.storage) === null) {
      return fakeFailure(new ApiError(401), this.options);
    }

    const refusal =
      fakePasswordRefusal('newPassword', change.newPassword) ??
      (change.currentPassword === FAKE_PASSWORD
        ? null
        : this.violation('currentPassword', 'invalid'));

    return refusal === null
      ? fakeResponse(undefined, this.options)
      : fakeFailure(refusal, this.options);
  }

  private violation(field: string, code: 'invalid' | 'too_long'): ApiError {
    return new ApiError(422, { code: 'validation', violations: [{ field, code }] });
  }
}
