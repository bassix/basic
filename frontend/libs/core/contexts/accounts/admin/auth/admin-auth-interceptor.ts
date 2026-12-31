import { type HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  CALLER_HANDLES_FORBIDDEN,
  explainRefusal,
  isOriginRefused,
  isSessionRequest,
  toApiError,
} from '@basic/api';
import { RefusalNotice } from '@basic/components';
import { isKnownLocale } from '@basic/i18n';
import { catchError, from, of, switchMap, tap, throwError } from 'rxjs';

import { PageVisits } from '../../shared/page-visits';
import { safeReturnTo } from '../../shared/return-to';

import { AdminSession } from './admin-session';

const localizedEndpoint = new RegExp(
  String.raw`^\/api\/admin\/(?:blog|navigation|structure|pages|contents?` +
    String.raw`|newsletter\/(?:lists|campaigns)|mail-account|media|settings\/content)(?:\/|$)`,
);

// These codes also cover ordinary conflicts. Never replace the editor's slug confirmation
// or report a disabled language for a collision with a published path.
function languageRefusal(error: HttpErrorResponse): string | undefined {
  const problem = toApiError(error);
  if (problem.status === 409) {
    const body: unknown = error.error;
    if (
      typeof body !== 'object' ||
      body === null ||
      !('locale' in body) ||
      !isKnownLocale(body.locale) ||
      !('pageId' in body) ||
      typeof body.pageId !== 'string' ||
      'path' in body
    )
      return undefined;
    if (problem.code === 'route_collision') return 'admin.languageRefusal.address';
    if (problem.code === 'name_conflict') return 'admin.languageRefusal.taxonomy';
  }
  if (
    problem.status === 422 &&
    problem.code === 'validation' &&
    problem.violations.some(({ code }) => code === 'language_disabled')
  )
    return 'admin.languageRefusal.translation';
  return undefined;
}

const mediaEndpoint = new RegExp(String.raw`^\/api\/admin\/media(?:\/|$)`);

/**
 * A backup holds the storage of media for a while (issue 2095), and saving an entry, a category or a page needs it.
 * One notice for all of them (`RefusalNotice`); the media library shows the same sentence next to the file.
 */
function storageBusy(url: string, error: HttpErrorResponse): string | undefined {
  return error.status === 503 &&
    toApiError(error).code === 'storage_busy' &&
    !mediaEndpoint.test(url)
    ? 'media.error.storageBusy'
    : undefined;
}

/**
 * The admin's answer to a lost session or a missing right on any request (R-32-13): 401 forgets the account and opens
 * the sign-in page with a notice and the current page as `returnTo` (a session ended by the server, for example after
 * a changed `securityVersion`, R-32-30); 403 shows the notice page in place of the current page (the address stays).
 * The request still fails for its caller, so no page renders data of a refused request. A 403 for the page's address
 * (`origin_refused`) is no missing right: the origin notice names the address to use, so the page stays. A password
 * question opens, and the request is sent again, only during the visit that sent it (R-31-43, `PageVisits`).
 */
export const adminAuthInterceptor: HttpInterceptorFn = (request, next) => {
  const router = inject(Router);
  const session = inject(AdminSession);
  const injector = inject(Injector);
  const generation = session.generation();
  const own = isSessionRequest(request.url, request.method);
  const visits = inject(PageVisits);
  const visit = visits.current();
  const stayed = (): boolean => visits.current() === visit;
  if (request.method !== 'GET') injector.get(RefusalNotice).clear(request.url);

  return next(request).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status === 403 && toApiError(error).code === 'password_confirmation_required') {
        return from(import('../../shared/password-confirmation')).pipe(
          switchMap(({ PasswordConfirmation }) =>
            generation === session.generation() && stayed()
              ? from(injector.get(PasswordConfirmation).request(() => session.generation()))
              : of(false),
          ),
          switchMap(confirmed => (confirmed && stayed() ? next(request) : throwError(() => error))),
        );
      }
      if (!own && error.status === 401) {
        const returnTo = safeReturnTo(router.url, '/admin/', 'login');

        session.clear();
        void router.navigate(['/login'], {
          queryParams: { notice: 'ended', ...(returnTo === null ? {} : { returnTo }) },
        });
      } else if (
        !own &&
        error.status === 403 &&
        !isOriginRefused(error) &&
        !request.context.get(CALLER_HANDLES_FORBIDDEN)
      ) {
        void router.navigate(['/forbidden'], { skipLocationChange: true });
      }

      return throwError(() => error);
    }),
    tap({
      error: (error: HttpErrorResponse) => {
        if (generation !== session.generation() || request.method === 'GET') return;
        const key =
          storageBusy(request.url, error) ??
          (localizedEndpoint.test(request.url) ? languageRefusal(error) : undefined);
        if (!key) return;
        injector.get(RefusalNotice).show(key, request.url);
        // Beside other violations the form still has fields to mark.
        if (toApiError(error).violations.every(({ code }) => code === 'language_disabled'))
          explainRefusal(error, key);
      },
    }),
  );
};
