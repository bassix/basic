import {
  type HttpInterceptorFn,
  provideHttpClient,
  withFetch,
  withInterceptors,
  withXhr,
} from '@angular/common/http';
import { type EnvironmentProviders } from '@angular/core';

import { mutationDeadlineInterceptor } from './mutation-deadline';
import { originRefusalInterceptor } from './origin-refusal';

/** HttpClient for the public app: `fetch` (SSR), and the transfer cache that `provideClientHydration` switches on. */
export function provideApi(): EnvironmentProviders {
  return provideHttpClient(
    withFetch(),
    withInterceptors([originRefusalInterceptor, mutationDeadlineInterceptor]),
  );
}

/**
 * HttpClient for the admin (R-32-04): `XMLHttpRequest`, the backend that reports upload progress, and the
 * interceptors of the app (the answer to 401 and 403, R-32-13).
 */
export function provideAdminApi(...interceptors: HttpInterceptorFn[]): EnvironmentProviders {
  return provideHttpClient(
    withXhr(),
    withInterceptors([originRefusalInterceptor, ...interceptors, mutationDeadlineInterceptor]),
  );
}
