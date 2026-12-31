import { RESPONSE_INIT, inject } from '@angular/core';
import { type CanMatchFn } from '@angular/router';
import { SessionApi, canEnterAdmin, markUnavailable, toApiError } from '@basic/api';
import { catchError, identity, map, of, timeout } from 'rxjs';

/** How long a server render waits for the session check. The browser waits for the answer. */
const SESSION_TIMEOUT_MS = 4000;

/**
 * A refused route falls through to the public 404 without creating any style guide component. Only a visitor without a
 * session or without the right is refused. When the check fails or takes too long, the guide stays closed as well, but
 * the server answers 503 with Retry-After: a slow machine says nothing about the address (issue 3053).
 */
export const styleguideAccess: CanMatchFn = () => {
  const response = inject(RESPONSE_INIT, { optional: true });

  if (response !== null) {
    const headers = response.headers ? Object.fromEntries(new Headers(response.headers)) : {};

    response.headers = { ...headers, 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
  }

  const refuse = (): false => {
    if (response !== null) response.status = 404;

    return false;
  };

  return inject(SessionApi)
    .me()
    .pipe(
      response === null ? identity : timeout({ first: SESSION_TIMEOUT_MS }),
      map(account => canEnterAdmin(account) || refuse()),
      catchError((error: unknown) => {
        if ([401, 403].includes(toApiError(error).status)) return of(refuse());

        markUnavailable(response);

        return of(false);
      }),
    );
};
