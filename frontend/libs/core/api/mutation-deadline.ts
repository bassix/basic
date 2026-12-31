import { HttpContextToken, type HttpInterceptorFn } from '@angular/common/http';
import { mergeMap, takeUntil, throwError, timer } from 'rxjs';

import { ApiError } from './api-error';

/** Time on the network per mutation attempt, including progress; expiry leaves the outcome unknown. */
export const MUTATION_DEADLINE_MS = 30_000;
export const MUTATION_REQUEST = new HttpContextToken(() => false);

/**
 * Last interceptor, after authentication: each call to next(request), including a confirmed retry, owns a fresh
 * deadline. A completed/refused attempt tears its timer down before a human password prompt can open.
 */
export const mutationDeadlineInterceptor: HttpInterceptorFn = (request, next) =>
  request.context.get(MUTATION_REQUEST)
    ? next(request).pipe(
        takeUntil(
          timer(MUTATION_DEADLINE_MS).pipe(
            mergeMap(() => throwError(() => new ApiError(0, { code: 'mutation_timeout' }))),
          ),
        ),
      )
    : next(request);
