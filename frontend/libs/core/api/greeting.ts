import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from './api-client';

/**
 * `GET /api/greeting`: the body is `{ name }`, validated by the caller. The generic transfer cache stays off because
 * the greeting hands its value over explicitly, together with its fallback.
 */
@Injectable({ providedIn: 'root' })
export class GreetingApi {
  private readonly api = inject(ApiClient);

  public name(): Observable<unknown> {
    return this.api.get<unknown>('/api/greeting', {}, { cache: false });
  }
}
