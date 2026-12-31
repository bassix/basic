import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, PRIMARY_OUTLET, Router, type UrlTree } from '@angular/router';
import { type Locale, SUPPORTED_LOCALES, isLocale, localizeSegments } from '@basic/i18n';
import { filter, map } from 'rxjs';

import { publicRouteUrl } from '../page-anchor/public-route-url';

/**
 * The address of the current page in every language: the first path segment (the language) is replaced, the rest of the
 * path, the query string and the fragment stay; a legal page takes its slug in that language (`/de/impressum` to
 * `/fr/mentions-legales`). On a page the router does not know (the not-found page) the sub-path means nothing in the
 * other language, so the link goes to the root of that language.
 */
@Injectable({ providedIn: 'root' })
export class LanguageLinks {
  private readonly router = inject(Router);
  private readonly current = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.read()),
    ),
    { initialValue: this.read() },
  );

  /** One address per supported language. */
  public readonly targets = computed<Readonly<Record<Locale, UrlTree>>>(() => {
    const { tree, known, alternates } = this.current();
    const rest = known
      ? (tree.root.children[PRIMARY_OUTLET]?.segments.slice(1).map(segment => segment.path) ?? [])
      : [];
    const extras = known
      ? { queryParams: tree.queryParams, fragment: tree.fragment ?? undefined }
      : {};

    return Object.fromEntries(
      SUPPORTED_LOCALES.map(locale => [
        locale,
        alternates === undefined
          ? this.router.createUrlTree(['/', locale, ...localizeSegments(rest, locale)], extras)
          : this.router.parseUrl(
              alternates.find(alternate => alternate.locale === locale)?.path ?? `/${locale}`,
            ),
      ]),
    ) as Record<Locale, UrlTree>;
  });
  /** v4 exposes only published alternates; all existing v3 language controls keep their behavior. */
  public readonly available = computed(() => this.current().available ?? null);

  private read(): {
    tree: UrlTree;
    known: boolean;
    alternates?: readonly { readonly locale: Locale; readonly path: string }[];
    available?: readonly Locale[];
  } {
    let route = this.router.routerState.snapshot.root;

    while (route.firstChild) {
      route = route.firstChild;
    }

    const page = route.data['page'] as
      | {
          seo?: { alternates?: readonly { readonly locale: Locale; readonly path: string }[] };
          data?: {
            contentModel?: 'v4';
            tag?: {
              alternates: readonly { readonly locale: Locale; readonly path: string }[];
            } | null;
          };
        }
      | undefined;
    const alternates = page?.data?.tag?.alternates ?? page?.seo?.alternates;
    return {
      tree: publicRouteUrl(this.router),
      known: route.routeConfig?.path !== '**',
      alternates,
      ...(page?.data?.contentModel === 'v4'
        ? {
            available: (alternates ?? []).flatMap(row =>
              isLocale(row.locale) ? [row.locale] : [],
            ),
          }
        : {}),
    };
  }
}

/** The supported languages with `order` first, in this order; the others follow in the order of the site. */
export function orderedLocales(order: readonly Locale[]): readonly Locale[] {
  const first = order.filter(locale => SUPPORTED_LOCALES.includes(locale));

  return first.length === 0 ? SUPPORTED_LOCALES : [...new Set([...first, ...SUPPORTED_LOCALES])];
}
