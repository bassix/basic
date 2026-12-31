import { type Route } from '@angular/router';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { STYLEGUIDE_PAGES } from '@basic/pages-default/styleguide';
import { NOT_FOUND_SEO } from '@basic/templates';
import { pageRoutes } from '@project/pages';
import { SITE_LOCALES } from '@project/site';

import { styleguideRoutes } from '../../../../../libs/core/pages-default/styleguide/styleguide-catalogue';
import { isTokenPage } from '../../server/token-page-headers';
import { routes } from '../app.routes';
import { BundledTranslationLoader } from '../i18n/translation-loader';

import { SEO_DATA, type SeoRouteData } from './page-meta';

function seoOf(list: readonly Route[]): SeoRouteData[] {
  return list.flatMap(route => [
    ...(route.data?.[SEO_DATA] === undefined ? [] : [route.data[SEO_DATA] as SeoRouteData]),
    ...seoOf(route.children ?? []),
  ]);
}

function lookup(catalogue: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalogue,
    );
}

describe('route data of the public app', () => {
  const all = [...seoOf(routes), ...seoOf(styleguideRoutes)];
  // The routes of `libs/project/pages/routes.ts` belong to the project: it may add pages, or keep a contact page of its
  // own ahead of the starter's (issue 2599). What the starter registers is counted without them.
  const own = new Set<Route>(pageRoutes);
  const starter = [
    ...seoOf(
      routes.map(route => ({
        ...route,
        children: route.children?.filter(child => !own.has(child)) ?? [],
      })),
    ),
    ...seoOf(styleguideRoutes),
  ];

  it('describes the style guide, the contact pages and the not-found page', () => {
    expect(starter.map(seo => seo.titleKey)).toEqual(
      expect.arrayContaining([
        'seo.styleguide.title',
        'seo.styleguide.pages.basics',
        'seo.styleguide.pages.applications',
        'seo.contact.title',
        'contact.thanks.title',
        'error.notFound.title',
      ]),
    );
    // Style guide pages, thanks under 7 addresses, 6 newsletter token and clean task routes,
    // 56 customer tasks, 25 distinct account-area routes (6 profile, 5 privacy, 7 security, 7 addresses) and the 2 not-found routes.
    expect(starter.filter(seo => seo.indexable === false)).toHaveLength(
      STYLEGUIDE_PAGES.length + 7 + 6 + 56 + 25 + 2,
    );
  });

  it('never indexes a route that carries a token, so it has no canonical, alternates or og:url', () => {
    const pages = routes[0]?.children ?? [];
    const carriers = pages.filter(
      page =>
        page.data?.['secretPathParams'] !== undefined ||
        ((page.data?.['secretQueryParams'] ?? []) as string[]).length > 0,
    );
    const tokenPages = pages.filter(page =>
      SUPPORTED_LOCALES.some(locale =>
        isTokenPage(`/${locale}/${page.path?.replace(':token', 'x')}`),
      ),
    );

    // every address the server marks as a token page, and every route that declares a secret, is noindex
    expect(tokenPages.length).toBeGreaterThan(0);
    for (const page of new Set([...tokenPages, ...carriers])) {
      expect({
        path: page.path,
        indexable: (page.data?.[SEO_DATA] as SeoRouteData).indexable,
      }).toEqual({
        path: page.path,
        indexable: false,
      });
    }
    // the two sources agree: a route with a secret is a token page of the header code
    expect(carriers.filter(page => !tokenPages.includes(page)).map(page => page.path)).toEqual([]);
  });

  it.each(SITE_LOCALES)(
    'has every title and description key in %s, at most 160 characters',
    async locale => {
      const catalogue = await new BundledTranslationLoader().getTranslation(locale);

      for (const seo of all) {
        expect(String(lookup(catalogue, seo.titleKey)).trim().length).toBeGreaterThan(0);
        expect({ key: seo.titleKey, title: typeof lookup(catalogue, seo.titleKey) }).toEqual({
          key: seo.titleKey,
          title: 'string',
        });

        if (seo.descriptionKey !== undefined) {
          const description = lookup(catalogue, seo.descriptionKey);

          expect({ key: seo.descriptionKey, type: typeof description }).toEqual({
            key: seo.descriptionKey,
            type: 'string',
          });
          expect((description as string).length).toBeLessThanOrEqual(160);
          expect((description as string).length).toBeGreaterThan(40);
          if (seo.descriptionKey === NOT_FOUND_SEO.descriptionKey) {
            expect((description as string).length).toBeGreaterThanOrEqual(50);
          }
        }
      }
    },
  );
});
