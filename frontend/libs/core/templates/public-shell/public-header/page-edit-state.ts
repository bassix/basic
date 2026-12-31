import { Injectable, Injector, afterNextRender, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, type ActivatedRouteSnapshot } from '@angular/router';
import {
  PageEditApi,
  type ManagedPublicPage,
  type PageEditAccess,
  type PageEditTarget,
} from '@basic/api';
import { isLocale } from '@basic/i18n';
import { filter, firstValueFrom } from 'rxjs';

import { AccountState } from '../account-state';

/** Addresses contain fixed paths, encoded record identifiers and a validated site language only. */
export function pageEditAddress(target: PageEditTarget, access: PageEditAccess): string | null {
  if (!access.allowed || !isLocale(target.locale)) return null;
  const query = new URLSearchParams({ lang: target.locale });
  if (target.kind === 'page') {
    query.set('contentLocale', target.locale);
    return `/admin/content/pages/${encodeURIComponent(target.id)}?${query}`;
  }
  if (target.kind === 'content') {
    query.set('contentLocale', target.locale);
    return `/admin/content/${encodeURIComponent(target.id)}?${query}`;
  }
  if (target.kind === 'legal') {
    return `/admin/settings/legal/${target.id}/${target.locale}?${query}`;
  }
  if (!access.entryId || !access.root) return null;
  query.set('select', access.entryId);
  query.set('root', access.root);
  return `/admin/content/structure?${query}`;
}

export function managedEditTarget(page: ManagedPublicPage): PageEditTarget {
  if (page.contentModel === 'v4' && page.kind !== 'group') {
    return { kind: 'page', id: page.id, locale: page.locale };
  }
  return page.kind === 'page' && page.content !== null
    ? { kind: 'content', id: page.content.id, locale: page.locale }
    : page.content?.kind === 'post'
      ? { kind: 'content', id: page.content.id, locale: page.locale }
      : { kind: 'section', id: page.id, locale: page.locale };
}

function routeTarget(route: ActivatedRouteSnapshot): PageEditTarget | null {
  const page = route.data['page'] as
    | { status?: number; data?: ManagedPublicPage | null }
    | undefined;
  if (page?.status === 200 && page.data) return managedEditTarget(page.data);
  const slug: unknown = route.data['slug'];
  const locale = route.parent?.paramMap.get('lang');
  if (isLocale(locale) && ['legal-notice', 'privacy', 'terms'].includes(String(slug))) {
    return {
      kind: 'legal',
      id: slug === 'legal-notice' ? 'imprint' : (slug as 'privacy' | 'terms'),
      locale,
    };
  }
  return null;
}

/** No route, session or private API is observed by SSR. Stale replies cannot retarget the current page. */
@Injectable({ providedIn: 'root' })
export class PageEditState {
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly account = inject(AccountState);
  private readonly target = signal<PageEditTarget | null>(null);
  private readonly address = signal<string | null>(null);
  public readonly href = this.address.asReadonly();

  constructor() {
    const update = (): void => {
      let route = this.router.routerState.snapshot.root;
      while (route.firstChild) route = route.firstChild;
      this.target.set(routeTarget(route));
    };
    this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        if (this.hydrated) update();
      });
    afterNextRender(() => {
      this.hydrated = true;
      update();
    });
    effect(onCleanup => {
      const target = this.target();
      const permissions = this.account.permissions();
      const signedIn = this.account.signedIn();
      this.address.set(null);
      let current = true;
      onCleanup(() => {
        current = false;
      });
      const action =
        target?.kind === 'page'
          ? 'page.write'
          : target?.kind === 'legal'
            ? 'legal.write'
            : target?.kind === 'section'
              ? 'navigation.write'
              : 'blog.write';
      if (
        target === null ||
        !signedIn ||
        !permissions.includes('admin.access') ||
        !permissions.includes(action)
      )
        return;
      void firstValueFrom(this.injector.get(PageEditApi).check(target))
        .then(access => {
          if (current) this.address.set(pageEditAddress(target, access));
        })
        .catch(() => {
          /* A failed permission probe leaves the tool absent. */
        });
    });
  }

  private hydrated = false;
}
