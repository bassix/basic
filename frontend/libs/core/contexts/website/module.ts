import { inject, RESPONSE_INIT } from '@angular/core';
import { type CanMatchFn, type Route } from '@angular/router';
import { LEGAL_PAGES, type LegalPageId } from '@basic/i18n';
import { LegalLinks } from '@basic/templates';
import { map } from 'rxjs';

import { localizedRoutes } from './public/localized-routes';

/** Separate metadata keys leave legal content headings and project SEO overrides independent. */
const LEGAL_SEO: Readonly<Record<LegalPageId, string>> = {
  'legal-notice': 'seo.legalNotice',
  privacy: 'seo.privacy',
  terms: 'seo.terms',
};

/**
 * The terms exist only while they are switched on (`legal.terms`, R-23-03). Switched off, the route does not match, so
 * the address is as unknown as any other: the not-found page with its metadata, and status 404 from the server render.
 * Settings that cannot be read let the page decide (the legal API keeps the same switch and answers 404 itself).
 */
export const termsSwitchedOn: CanMatchFn = () => {
  const response = inject(RESPONSE_INIT, { optional: true });

  return inject(LegalLinks).terms$.pipe(
    map(on => {
      if (on === false && response !== null) {
        response.status = 404;
      }

      return on !== false;
    }),
  );
};

/**
 * A legal page under each of its localized slugs (`/de/impressum`, issue 409); `data.slug` is the page of
 * `GET /api/legal/{locale}/{slug}`, which keeps the English slugs.
 */
const routesOf = (page: LegalPageId): Route[] =>
  localizedRoutes(page, {
    ...(page === 'terms' ? { canMatch: [termsSwitchedOn] } : {}),
    data: {
      slug: page,
      seo: {
        titleKey: `${LEGAL_SEO[page]}.title`,
        descriptionKey: `${LEGAL_SEO[page]}.description`,
        siteNameSuffix: true,
      },
    },
    loadComponent: () => import('./public/legal-page').then(module => module.LegalPage),
  });

/**
 * The legal pages of the starter (legal notice, privacy, terms) as child routes of the language prefix, wired in by
 * apps/public/src/app/app.routes.ts after the pages of the project: core pages (R-41-02), so a starter update never
 * changes the project's routes. The footer links come from `LEGAL_LINKS` of `@basic/templates`.
 */
export const legalRoutes: Route[] = LEGAL_PAGES.flatMap(routesOf);
