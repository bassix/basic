import { type HttpInterceptorFn } from '@angular/common/http';
import { computed, Injectable, Injector, inject, signal } from '@angular/core';
import { take, tap } from 'rxjs';

import { SiteApi, type SitePublic } from '../contexts/website/api/site';

import { toApiError } from './api-client';

export function isOriginRefused(error: unknown): boolean {
  const problem = toApiError(error);
  return problem.status === 403 && problem.code === 'origin_refused';
}

/** The public settings carry the configured origin independently of any failed mutation. */
export function siteOrigin(site: SitePublic): string | null {
  const origin = site.blog?.origin;
  if (typeof origin !== 'string' || !URL.canParse(origin)) return null;
  const url = new URL(origin);
  return ['https:', 'http:'].includes(url.protocol) && url.origin === origin ? origin : null;
}

@Injectable({ providedIn: 'root' })
export class OriginRefusal {
  private readonly injector = inject(Injector);
  private readonly count = signal(0);
  private readonly address = signal<string | null>(null);
  public readonly announced = this.count.asReadonly();
  public readonly refused = computed(() => this.announced() > 0);
  public readonly origin = this.address.asReadonly();

  /** Show the warning immediately, even if the public settings cannot be loaded. */
  public record(): void {
    this.count.update(value => value + 1);
    if (this.count() !== 1) return;
    this.injector
      .get(SiteApi)
      .get()
      .pipe(take(1))
      .subscribe({
        next: site => this.address.set(siteOrigin(site)),
        error: () => this.address.set(null),
      });
  }
}

/** Observe local API writes only. The caller still receives the failure and releases its busy state. */
export const originRefusalInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    return next(request);
  }
  const refusal = inject(OriginRefusal);
  return next(request).pipe(
    tap({
      error: (error: unknown) => {
        if (isOriginRefused(error)) refusal.record();
      },
    }),
  );
};
