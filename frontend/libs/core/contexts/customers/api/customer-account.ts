import { Injectable, inject } from '@angular/core';
import { type SetPasswordRequest } from '@basic/contexts/accounts/api';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

export interface RegisterAccountRequest extends FormToken {
  readonly email: string;
  readonly name: string;
  readonly locale: Locale;
  readonly hp: string;
}

/** Customer entry and own-data operations. Callers run only after hydration; no personal transfer state. */
@Injectable({ providedIn: 'root' })
export class CustomerAccountApi {
  private readonly api = inject(ApiClient);

  public register(request: RegisterAccountRequest): Observable<void> {
    return this.api.post<void>('/api/account/register', request);
  }

  public check(token: string, guard: FormToken, hp: string, confirm: boolean): Observable<void> {
    return this.api.post<void>(confirm ? '/api/account/confirm/check' : '/api/password/check', {
      token,
      hp,
      ...guard,
    });
  }

  public confirm(request: SetPasswordRequest): Observable<void> {
    return this.api.post<void>('/api/account/confirm', request);
  }

  public export(): Observable<unknown> {
    return this.api.get<unknown>('/api/account/export', {}, { cache: false });
  }

  public close(password: string): Observable<void> {
    return this.api.post<void>('/api/account/close', { password });
  }
}
