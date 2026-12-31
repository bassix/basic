import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

import { type AdminMe } from './admin/auth';

/** `GET /api/session` for a visitor: nothing but the answer that nobody is signed in. */
export interface AnonymousSession {
  readonly authenticated: false;
}

/** `GET /api/session` for a signed-in person; it never carries permissions (R-32-15). */
export interface StaffSession {
  readonly authenticated: true;
  readonly displayName: string | null;
}

export type SessionPublic = AnonymousSession | StaffSession;

/**
 * The session of the person at the browser, for the website. The session cookie is `HttpOnly` and `GET /api/me`
 * answers 401 to every visitor, so this endpoint tells who is signed in. The answer is personal: it stays out of the
 * transfer cache, and only the browser asks (the server render is anonymous, R-32-14).
 */
@Injectable({ providedIn: 'root' })
export class SessionApi {
  private readonly api = inject(ApiClient);

  public get(): Observable<SessionPublic> {
    return this.api.get<SessionPublic>('/api/session', {}, { cache: false });
  }

  /** Route guards and browser menus read permissions without the SSR transfer cache. */
  public me(): Observable<AdminMe> {
    return this.api.get<AdminMe>('/api/me', {}, { cache: false });
  }

  /** Ends the session; `ApiClient` sends the JSON content type the same-origin check of the backend asks of a write. */
  public logout(): Observable<void> {
    return this.api.post<void>('/api/logout', {});
  }
}
