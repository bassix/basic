import { inject } from '@angular/core';
import { type CanActivateFn, type Route, Router } from '@angular/router';
import { isLocale, localizeSegments, pagePaths } from '@basic/i18n';

/**
 * A page address of another language than the one of the address (an old English address such as `/de/contact`,
 * reached by a client navigation) leads to the address in the language of the address (`/de/kontakt`); the SSR server
 * answers such a request with a 301 itself (server/slug-redirect.ts).
 */
export const slugOfLanguage: CanActivateFn = route => {
  const lang = route.parent?.paramMap.get('lang');
  const segments = route.url.map(segment => segment.path);
  const target = isLocale(lang) ? localizeSegments(segments, lang) : segments;

  return target.join('/') === segments.join('/')
    ? true
    : inject(Router).createUrlTree(['/', lang, ...target], {
        queryParams: route.queryParams,
        fragment: route.fragment ?? undefined,
      });
};

/**
 * One route per localized address of a page (`/de/kontakt`, `/en/contact`; issues 409, 423), each with the guard that
 * leads an address of another language to the one of the address. `page` names the page in the slug table of
 * `@basic/i18n` (the legal pages, `CORE_PAGE_SLUGS`, or a build-out's `definePageSlugs`); `route` is everything else of
 * the route. A child list of a page (`contact/thanks` below `contact`) is a page of its own.
 */
export function localizedRoutes(page: string, route: Omit<Route, 'path'>): Route[] {
  const paths = pagePaths(page);

  if (paths.length === 0) {
    throw new Error(`The page "${page}" has no localized addresses.`);
  }

  return paths.map(path => ({
    ...route,
    path,
    canActivate: [slugOfLanguage, ...(route.canActivate ?? [])],
  }));
}
