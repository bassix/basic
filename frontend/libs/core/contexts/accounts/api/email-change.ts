import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

export type AccountEntry = 'admin' | 'account';

export interface EmailChangeLink extends FormToken {
  readonly token: string;
  readonly hp: string;
}

/** Core operations shared by both entries. Checks disclose the target only after a signed, read-only POST. */
@Injectable({ providedIn: 'root' })
export class EmailChangeApi {
  private readonly api = inject(ApiClient);

  public request(newEmail: string, password: string, entry: AccountEntry): Observable<void> {
    return this.api.post<void>('/api/me/email', { newEmail, password, entry });
  }

  public check(entry: AccountEntry, request: EmailChangeLink): Observable<{ newEmail: string }> {
    return this.api.post<{ newEmail: string }>(`/api/account/email/${entry}/check`, request);
  }

  public confirm(entry: AccountEntry, request: EmailChangeLink): Observable<void> {
    return this.api.post<void>(`/api/account/email/${entry}/confirm`, request);
  }
}
