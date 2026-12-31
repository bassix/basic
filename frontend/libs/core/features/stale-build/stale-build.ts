import { DOCUMENT, isPlatformBrowser, Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, Injector, inject, PLATFORM_ID, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationEnd,
  type NavigationError,
  NavigationSkipped,
  NavigationStart,
  Router,
} from '@angular/router';
import { filter, take } from 'rxjs';

/**
 * Browser messages emitted when a dynamic import hits a chunk removed by a newer release
 * (issue 2807).
 */
const MISSING_CHUNK_MESSAGES: readonly string[] = [
  'Failed to fetch dynamically imported module',
  'error loading dynamically imported module',
  'Importing a module script failed',
];

const PROBE_TIMEOUT_MS = 5000;

function isChunkErrorObject(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || error instanceof HttpErrorResponse) {
    return false;
  }

  const name = 'name' in error && typeof error.name === 'string' ? error.name : '';

  if (name === 'ChunkLoadError') {
    return true;
  }

  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';

  return MISSING_CHUNK_MESSAGES.some(text => message.includes(text));
}

/**
 * True only when `error` (or its immediate `cause`) is a failed dynamic import of a missing JS
 * chunk, never for HTTP responses or ordinary application errors.
 */
export function isMissingChunk(error: unknown): boolean {
  if (error instanceof HttpErrorResponse) {
    return false;
  }

  if (isChunkErrorObject(error)) {
    return true;
  }

  return (
    typeof error === 'object' &&
    error !== null &&
    'cause' in error &&
    isChunkErrorObject(error.cause)
  );
}

/** Opens a target address with a full page load; injectable so tests can replace it. */
@Injectable({ providedIn: 'root' })
export class PageLoader {
  private readonly document = inject(DOCUMENT);

  public open(url: string): void {
    this.document.defaultView?.location.assign(url);
  }
}

/** Holds whether a stale-build reload could not recover a missing lazy chunk (issue 2807). */
@Injectable({ providedIn: 'root' })
export class StaleBuild {
  private readonly document = inject(DOCUMENT);
  private readonly loader = inject(PageLoader);
  private readonly platform = inject(PLATFORM_ID);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly state = signal(false);
  private readonly failedTarget = signal<string | null>(null);
  private pending: Promise<boolean> | null = null;
  private attempt = 0;
  private watching = false;

  public readonly failed = this.state.asReadonly();
  public readonly target = this.failedTarget.asReadonly();

  public markFailed(target?: string): void {
    this.watchNavigations();
    this.state.set(true);
    this.failedTarget.set(target !== undefined && target !== '' ? target : null);
  }

  /**
   * The router takes the address of a failed navigation back. On the first one of a document that is the address of the
   * start page, although the visitor reads the wanted page: a bookmark or a shared link would lead elsewhere (issue
   * 3036). The router reports the error to the application after it has done so.
   */
  public keepAddress(failure: NavigationError): void {
    const location = this.injector.get(Location);

    this.injector
      .get(Router)
      .events.pipe(
        filter(event => event === failure),
        take(1),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => location.replaceState(failure.url));
  }

  public leave(target: string): Promise<boolean> {
    this.watchNavigations();
    this.attempt += 1;
    const attempt = this.attempt;
    const request = this.probe(target, attempt);
    this.pending = request;

    return request;
  }

  public leaving(): Promise<boolean> {
    return this.pending ?? Promise.resolve(false);
  }

  private async probe(target: string, attempt: number): Promise<boolean> {
    const view = this.document.defaultView;

    if (view === null) {
      this.markFailed(target);
      return false;
    }

    let status: number;

    try {
      const response = await view.fetch(target, {
        method: 'HEAD',
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'follow',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      status = response.status;
    } catch {
      if (this.attempt === attempt) {
        this.markFailed(target);
      }
      return false;
    }

    if (this.attempt !== attempt) {
      return false;
    }

    if (status < 500) {
      this.loader.open(target);
      return true;
    }

    this.markFailed(target);
    return false;
  }

  private watchNavigations(): void {
    if (this.watching || !isPlatformBrowser(this.platform)) {
      return;
    }

    const router = this.injector.get(Router, null, { optional: true });

    if (router === null) {
      return;
    }

    this.watching = true;
    router.events
      .pipe(
        filter(
          event =>
            event instanceof NavigationStart ||
            event instanceof NavigationEnd ||
            event instanceof NavigationSkipped,
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(event => {
        this.attempt += 1;
        this.pending = null;
        if (!(event instanceof NavigationStart)) {
          this.state.set(false);
          this.failedTarget.set(null);
        }
      });
  }
}

/**
 * Router error handler (`withNavigationErrorHandler`): after a release, an open tab asks for lazy
 * chunks that no longer exist. After a completed navigation, verify that the server responds
 * before triggering a full page load; on the first navigation of a document, show the notice
 * instead of looping.
 */
export const openInNewBuild = (event: NavigationError): undefined => {
  if (!isMissingChunk(event.error) || !isPlatformBrowser(inject(PLATFORM_ID))) {
    return undefined;
  }

  const target = inject(Location).prepareExternalUrl(event.url);
  const stale = inject(StaleBuild);

  if (inject(Router).navigated) {
    void stale.leave(target);
    return undefined;
  }

  stale.markFailed(target);
  stale.keepAddress(event);

  return undefined;
};
