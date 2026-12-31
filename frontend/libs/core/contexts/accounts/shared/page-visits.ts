import { inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

/**
 * Counts the visits of pages: a new one begins with another path, a change of query or fragment stays in it. What was
 * asked for on one visit is over with it, also when the same path is opened again (R-31-43). The number is read from
 * the router too, not from `NavigationEnd` alone: a page that loads its data while it is put up has its URL already.
 */
@Injectable({ providedIn: 'root' })
export class PageVisits {
  private readonly router = inject(Router);
  private path = this.pathNow();
  private visit = 0;

  constructor() {
    this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.current());
  }

  public current(): number {
    const path = this.pathNow();
    if (path !== this.path) {
      this.path = path;
      this.visit += 1;
    }
    return this.visit;
  }

  private pathNow(): string {
    return this.router.url.split(/[?#]/)[0] ?? '';
  }
}
