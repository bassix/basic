import {
  HttpClient,
  HttpContext,
  HttpContextToken,
  HttpErrorResponse,
  type HttpEvent,
} from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { isLocale } from '@basic/i18n';
import { catchError, type Observable, of, throwError } from 'rxjs';

import { editorProblem } from '../contexts/content/api/editor-problem';
import { mediaConflict } from '../contexts/media/api/media-conflict';

import { API_VIOLATION_CODES, ApiError, type ApiViolation } from './api-error';
import { MUTATION_REQUEST } from './mutation-deadline';
import { taxonomyConflict } from './taxonomy-conflict';

export { MUTATION_DEADLINE_MS } from './mutation-deadline';

export type ApiParams = Readonly<Record<string, string | number>>;

/** A batch caller handles one refused item while keeping its permitted page visible. */
export const CALLER_HANDLES_FORBIDDEN = new HttpContextToken<boolean>(() => false);
export interface ApiMutationOptions {
  readonly handleForbidden?: boolean;
}

export interface ApiGetOptions<T = never> extends ApiMutationOptions {
  /**
   * False keeps the request out of the transfer cache (the SSR response copy): for single-use values such as form
   * tokens. The default is the cache of Angular, which sends a GET of the server render only once.
   */
  readonly cache?: boolean;
  /** Decode a 503 that represents a domain state before error sanitisation drops its body. */
  readonly onUnavailable?: (body: unknown) => T;
}

const VIOLATION_CODES = new Set<string>(API_VIOLATION_CODES);
// a top-level field and up to two dotted segments: `name`, `extra.topic`, `owner.name`, `representatives.1.name`
// and the deeper path of a block value: `blocks.0.translations.en.cards.1.title`
const VIOLATION_FIELD =
  /^(?:[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9_-]+){0,2}|blocks(?:\.[A-Za-z0-9_-]+){1,7})$/;

const CONTENT_BLOCK_FIELD = /^contents\.[0-9]{1,2}\.blocks(?:\.[A-Za-z0-9_-]+){1,7}$/;

/** The problem body as an object (it may arrive as JSON text); null for anything else. */
function problemBody(body: unknown): {
  code?: unknown;
  violations?: unknown;
  locale?: unknown;
  references?: unknown;
  dependants?: unknown;
  accountId?: unknown;
  customerId?: unknown;
} | null {
  let problem = body;

  if (typeof problem === 'string') {
    try {
      problem = JSON.parse(problem);
    } catch {
      return null;
    }
  }

  return typeof problem === 'object' ? problem : null;
}

/** The `code` of a problem body; undefined for anything else. */
function problemCode(body: unknown): string | undefined {
  const code = problemBody(body)?.code;

  return typeof code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : undefined;
}

/** Only the staff-only account conflict may carry a bounded account reference. */
function existingAccount(body: unknown, status: number): string | undefined {
  const id = problemBody(body)?.accountId;
  return status === 409 &&
    problemCode(body) === 'account_exists' &&
    typeof id === 'string' &&
    /^[0-9a-fA-F-]{36}$/.test(id)
    ? id
    : undefined;
}

/** Only the conflict of a customer address may carry a bounded customer reference (plan 31, R-31-01). */
function existingCustomer(body: unknown, status: number): string | undefined {
  const id = problemBody(body)?.customerId;
  return status === 409 &&
    problemCode(body) === 'customer_exists' &&
    typeof id === 'string' &&
    /^[0-9a-fA-F-]{36}$/.test(id)
    ? id
    : undefined;
}

/**
 * The `violations` of a validation problem, kept only when field and code have the documented shape, so that a
 * response can never smuggle a text into the error the pages show.
 */
function problemViolations(body: unknown): ApiViolation[] {
  const violations = problemBody(body)?.violations;

  if (!Array.isArray(violations)) {
    return [];
  }

  return violations.flatMap((item: unknown): ApiViolation[] => {
    const {
      field: given,
      propertyPath,
      code,
    } = (item ?? {}) as { field?: unknown; propertyPath?: unknown; code?: unknown };
    const candidate = given ?? propertyPath;
    const field =
      typeof candidate === 'string'
        ? candidate.replace(/\[([a-z]{2}|[0-9]{1,2})\]/g, '.$1')
        : candidate;

    return typeof field === 'string' &&
      (VIOLATION_FIELD.test(field) || CONTENT_BLOCK_FIELD.test(field)) &&
      typeof code === 'string' &&
      VIOLATION_CODES.has(code)
      ? [{ field, code: code as ApiViolation['code'] }]
      : [];
  });
}

/** Only finite field-specific Page route feedback is exposed to the workspace. */
function pageRoute(body: unknown): string | undefined {
  const rows = problemBody(body)?.violations;
  if (!Array.isArray(rows)) return undefined;
  for (const item of rows as readonly unknown[]) {
    if (
      typeof item === 'object' &&
      item !== null &&
      'field' in item &&
      item.field === 'slugs' &&
      'code' in item &&
      typeof item.code === 'string' &&
      ['route_confirmation', 'route_collision', 'reserved_route'].includes(item.code)
    )
      return item.code;
    // removing the last placement of a Page would detach saved listing selections: the operator must confirm
    if (
      typeof item === 'object' &&
      item !== null &&
      'field' in item &&
      item.field === 'page' &&
      'code' in item &&
      item.code === 'membership_confirmation'
    )
      return item.code;
  }
  return undefined;
}

/** The path and id a `route_collision` violation names, kept only in a plain shape so no text gets in. */
function routeConflict(body: unknown): { path: string; id: string } | undefined {
  const rows = problemBody(body)?.violations;
  if (!Array.isArray(rows)) return undefined;
  for (const item of rows as readonly unknown[]) {
    const { field, code, path, id } = (item ?? {}) as Record<string, unknown>;
    if (
      field === 'slugs' &&
      code === 'route_collision' &&
      typeof path === 'string' &&
      path.length <= 400 &&
      /^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u.test(path) &&
      typeof id === 'string' &&
      /^[A-Za-z0-9-]{1,64}$/.test(id)
    )
      return { path, id };
  }
  return undefined;
}

/** `Retry-After` as whole seconds; the HTTP-date form and anything else is undefined. */
function retryAfter(header: string | null): number | undefined {
  return header !== null && /^\d{1,9}$/.test(header.trim()) ? Number(header.trim()) : undefined;
}

const explanations = new WeakMap<HttpErrorResponse, string>();

/** Notes that the person has read the cause of this refusal, in the text with this key. */
export function explainRefusal(error: HttpErrorResponse, explanation: string): void {
  explanations.set(error, explanation);
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  if (error instanceof HttpErrorResponse) {
    const locale = problemBody(error.error)?.locale;
    return new ApiError(error.status, {
      locale:
        error.status === 409 && problemCode(error.error) === 'name_taken' && isLocale(locale)
          ? locale
          : undefined,
      code: problemCode(error.error),
      accountId: existingAccount(error.error, error.status),
      customerId: existingCustomer(error.error, error.status),
      editor: error.status === 409 ? editorProblem(problemBody(error.error)) : undefined,
      pageRoute: pageRoute(error.error),
      routeConflict: routeConflict(error.error),
      media: error.status === 409 ? mediaConflict(problemBody(error.error)) : undefined,
      retryAfter: retryAfter(error.headers.get('Retry-After')),
      violations: problemViolations(error.error),
      explanation: explanations.get(error),
      dependants: error.status === 409 ? problemBody(error.error)?.dependants : undefined,
      references: error.status === 422 ? problemBody(error.error)?.references : undefined,
      taxonomy:
        error.status === 409 && problemCode(error.error) === 'name_conflict'
          ? taxonomyConflict(problemBody(error.error))
          : undefined,
    });
  }

  return new ApiError(0);
}

/**
 * The one door to the backend API: a GET with query parameters, a POST with a JSON body, or the PATCH and DELETE of
 * the admin, whose failure is an `ApiError`. Paths are relative (`/api/...`); on the server `provideApiBaseUrl`
 * points them at the backend. Each mutation attempt stops waiting after `MUTATION_DEADLINE_MS` on the network,
 * with code `mutation_timeout`. Callers retain their draft, must not infer a rollback and never retry automatically.
 */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);

  public get<T>(
    path: string,
    params: ApiParams = {},
    options: ApiGetOptions<T> = {},
  ): Observable<T> {
    return this.http
      .get<T>(path, {
        params: { ...params },
        transferCache: options.cache ?? true,
        context: this.context(options),
      })
      .pipe(
        catchError((error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 503 && options.onUnavailable) {
            return of(options.onUnavailable(error.error));
          }

          return throwError(() => toApiError(error));
        }),
      );
  }

  /** Sends `body` as `application/json`; the response is never cached. */
  public post<T>(path: string, body: unknown, options: ApiMutationOptions = {}): Observable<T> {
    return this.mutation(
      this.http.post<T>(path, body, {
        headers: { 'Content-Type': 'application/json' },
        context: this.context(options).set(MUTATION_REQUEST, true),
      }),
    );
  }

  /** Multipart exception (R-95-41): the browser supplies the boundary; XHR reports upload progress. */
  public upload<T>(
    path: string,
    file: File,
    fields: Readonly<Record<string, string>> = {},
  ): Observable<HttpEvent<T>> {
    const body = new FormData();

    body.append('file', file);
    for (const [key, value] of Object.entries(fields)) body.append(key, value);

    return this.mutation(
      this.http.post<T>(path, body, {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        observe: 'events',
        reportProgress: true,
        context: new HttpContext().set(MUTATION_REQUEST, true),
      }),
    );
  }

  /** Sends `body` as a JSON merge patch (`application/merge-patch+json`, RFC 7396). */
  public patch<T>(path: string, body: unknown, options: ApiMutationOptions = {}): Observable<T> {
    return this.mutation(
      this.http.patch<T>(path, body, {
        headers: { 'Content-Type': 'application/merge-patch+json' },
        context: this.context(options).set(MUTATION_REQUEST, true),
      }),
    );
  }

  /** Deletes without a body; the JSON content type is what the same-origin check of the backend asks of a write. */
  public delete(
    path: string,
    params: ApiParams = {},
    options: ApiMutationOptions = {},
  ): Observable<void> {
    return this.mutation(
      this.http.delete<void>(path, {
        params: { ...params },
        headers: { 'Content-Type': 'application/json' },
        context: this.context(options).set(MUTATION_REQUEST, true),
      }),
    );
  }

  /** Versioned deletion also carries explicit consent to changed child addresses. */
  public deleteBody<T>(
    path: string,
    body: unknown,
    options: ApiMutationOptions = {},
  ): Observable<T> {
    return this.mutation(
      this.http.delete<T>(path, {
        body,
        headers: { 'Content-Type': 'application/json' },
        context: this.context(options).set(MUTATION_REQUEST, true),
      }),
    );
  }

  /** Replaces the resource at `path` with `body` as `application/json`. */
  public put<T>(path: string, body: unknown, options: ApiMutationOptions = {}): Observable<T> {
    return this.mutation(
      this.http.put<T>(path, body, {
        headers: { 'Content-Type': 'application/json' },
        context: this.context(options).set(MUTATION_REQUEST, true),
      }),
    );
  }

  private mutation<T>(request: Observable<T>): Observable<T> {
    return request.pipe(catchError((error: unknown) => throwError(() => toApiError(error))));
  }

  private context(options: ApiMutationOptions): HttpContext {
    return new HttpContext().set(CALLER_HANDLES_FORBIDDEN, options.handleForbidden === true);
  }
}
