import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, inject, signal } from '@angular/core';
import { ApiError, toApiError } from '@basic/api';
import { RefusalNotice } from '@basic/components';
import { catchError, defer, type Observable, throwError } from 'rxjs';

/**
 * Nobody knows what became of the request: it may have reached the server, and the application has not answered. That
 * is the deadline, a connection that failed or dropped (status 0), an answer of the edge in place of the application
 * (502 and above; ours carry a `code`) and a success whose body cannot be read. Whoever asks must claim neither that
 * the change was saved nor that it was not. A question that was cancelled or a fault of the page is no such request.
 */
export function outcomeUnknown(error: unknown): boolean {
  if (!(error instanceof ApiError) && !(error instanceof HttpErrorResponse)) return false;

  const { status, code } = toApiError(error);

  return code === 'mutation_timeout' || (code === undefined && (status < 400 || status >= 502));
}

/** Seconds to wait after a rate limit (429), at least one; `null` after every other answer. */
export function rateLimitWait(error: unknown): number | null {
  const { status, retryAfter } = toApiError(error);

  return status === 429 ? Math.max(1, retryAfter ?? 60) : null;
}

interface Recovery {
  readonly retry: () => void | Promise<unknown>;
  readonly reload: () => void | Promise<unknown>;
}

/**
 * What an admin save says when more is known than "it failed": an unknown outcome, a rate limit or a cause that the
 * server names (`RefusalNotice`). It keeps the owner's draft and baseline, releases its busy state and suppresses its
 * generic failure; `bx-admin-save-recovery` shows it, in every owner. Only an explicit retry resends; reload
 * deliberately replaces the draft. A save calls `clear()` after its guards and before it checks the form, so nothing
 * said about the one before stays beside an error of a field.
 * Create per editor, so independent forms and dialogs cannot replace one another's recovery actions.
 */
export class AdminSaveFailure {
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly notice = inject(RefusalNotice);
  private readonly recovery = signal<Recovery | null>(null);
  private readonly cause = signal('');
  private readonly limit = signal<number | null>(null);
  private readonly handled = signal(false);
  /** The notice at the edge of the page that names the cause of this owner's last refusal. */
  private refused: number | null = null;
  private generation = 0;
  public readonly unknown = computed(() => this.recovery() !== null);
  /** Key of the text that names the cause, while a dialog hides the notice at the edge of the page. */
  public readonly explanation = this.cause.asReadonly();
  /** The seconds to wait after a rate limit. */
  public readonly wait = this.limit.asReadonly();
  /** The person knows what became of the last request; a generic failure would only stand beside it. */
  public readonly told = this.handled.asReadonly();

  constructor() {
    this.destroy.onDestroy(() => {
      // The notice speaks to a person who has gone on as well.
      this.refused = null;
      this.clear();
    });
  }

  /** Whether the person has been told; without a `retry` an unknown outcome stays with the owner. */
  public capture(
    error: unknown,
    retry: Recovery['retry'] | null,
    reload: Recovery['reload'] = () => this.document.defaultView?.location.reload(),
  ): boolean {
    const { explanation } = toApiError(error);
    const wait = rateLimitWait(error);
    const recovery = retry !== null && outcomeUnknown(error) ? { retry, reload } : null;
    if (explanation === undefined && wait === null && recovery === null) return false;
    if (this.destroy.destroyed) return true;
    if (explanation !== undefined) {
      if (this.document.querySelector('dialog[open] bx-admin-save-recovery'))
        this.cause.set(this.notice.take(error) ?? '');
      else this.refused = this.notice.current();
    } else if (wait !== null) this.limit.set(wait);
    else this.recovery.set(recovery);
    this.handled.set(true);
    return true;
  }

  public clear(): void {
    this.generation += 1;
    this.recovery.set(null);
    this.cause.set('');
    this.limit.set(null);
    this.handled.set(false);
    if (this.refused !== null) this.notice.dismiss(this.refused);
    this.refused = null;
  }

  /** Closing or replacing a form invalidates the recovery of requests still in flight. */
  public requestCapture(
    retry: Recovery['retry'],
    reload?: Recovery['reload'],
    current: () => boolean = () => true,
  ): (error: unknown) => void {
    const generation = this.generation;
    return error => {
      if (generation === this.generation && current()) this.capture(error, retry, reload);
    };
  }

  public retry(): void {
    const action = this.recovery()?.retry;
    this.clear();
    void action?.();
  }

  public reload(): void {
    const action = this.recovery()?.reload;
    this.clear();
    void action?.();
  }
}

export interface AdminDraftMutation {
  readonly failure: AdminSaveFailure;
  readonly retry: Recovery['retry'];
  readonly reload?: Recovery['reload'];
  readonly current?: () => boolean;
}

/** Draft writes capture recovery at the request; bulk, upload and command workflows retain their own result UI. */
export type AdminMutationPolicy = AdminDraftMutation | 'outcome';

/**
 * Every admin mutation crosses this boundary before an owner's catch. Draft recovery therefore cannot be skipped
 * by a nested validation/read catch. Forward failures so success code never adopts an unconfirmed result, and let
 * the owner's finally release its controls. Neither policy retries a request automatically.
 */
export function adminMutation<T>(
  request: Observable<T>,
  policy: AdminMutationPolicy,
): Observable<T> {
  return defer(() => {
    if (policy !== 'outcome') policy.failure.clear();
    const capture =
      policy === 'outcome'
        ? undefined
        : policy.failure.requestCapture(policy.retry, policy.reload, policy.current);
    return request.pipe(
      catchError((error: unknown) => {
        capture?.(error);
        return throwError(() => error);
      }),
    );
  });
}
