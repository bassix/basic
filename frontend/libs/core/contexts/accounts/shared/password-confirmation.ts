import { Injectable, Injector, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { isOriginRefused, MeApi, toApiError } from '@basic/api';
import { filter, firstValueFrom } from 'rxjs';

import { PageVisits } from './page-visits';

/**
 * One pending password prompt for concurrent refused actions; no password is retained after completion. A question
 * ends with "no" when the visit of its page is over (R-31-43, `PageVisits`); a navigation that still waits, for
 * example for "Save" in the leave question, has not ended it.
 */
@Injectable({ providedIn: 'root' })
export class PasswordConfirmation {
  public readonly open = signal(false);
  public readonly password = signal('');
  public readonly busy = signal(false);
  public readonly failed = signal(false);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly visits = inject(PageVisits);
  private visit = 0;
  private sessionGeneration: () => number = () => 0;
  private requestedFor = 0;
  private generation = 0;
  private pending: Promise<boolean> | null = null;
  private settle: ((confirmed: boolean) => void) | null = null;
  constructor() {
    this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        if (this.pending !== null && this.visits.current() !== this.visit) this.cancel();
      });
  }

  public request(sessionGeneration: () => number): Promise<boolean> {
    this.sessionGeneration = sessionGeneration;
    const visit = this.visits.current();
    if (
      this.pending !== null &&
      this.requestedFor === this.sessionGeneration() &&
      this.visit === visit
    )
      return this.pending;
    if (this.pending !== null) this.cancel();
    this.requestedFor = this.sessionGeneration();
    this.visit = visit;
    this.generation += 1;
    this.password.set('');
    this.failed.set(false);
    this.open.set(true);
    this.pending = new Promise(resolve => {
      this.settle = resolve;
    });
    return this.pending;
  }
  public cancel(): void {
    this.generation += 1;
    this.busy.set(false);
    this.open.set(false);
    this.password.set('');
    this.settle?.(false);
    this.pending = null;
    this.settle = null;
  }
  public async confirm(): Promise<void> {
    if (this.busy() || this.pending === null) return;
    if (this.requestedFor !== this.sessionGeneration()) {
      this.cancel();
      return;
    }
    const generation = this.generation;
    this.busy.set(true);
    this.failed.set(false);
    try {
      await firstValueFrom(this.injector.get(MeApi).confirmPassword(this.password()), {
        defaultValue: undefined,
      });
      if (generation !== this.generation) return;
      if (this.requestedFor !== this.sessionGeneration()) {
        this.cancel();
        return;
      }
      this.password.set('');
      this.open.set(false);
      this.settle?.(true);
      this.pending = null;
      this.settle = null;
    } catch (error: unknown) {
      if (generation !== this.generation) return;
      if (isOriginRefused(error)) {
        this.cancel();
        return;
      }
      this.failed.set(true);
      if (toApiError(error).status === 401) this.cancel();
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
