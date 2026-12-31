import { type Routes } from '@angular/router';
import { managedPageRoutes } from '@basic/contexts/blog';
import { contactRoutes } from '@basic/contexts/contact';
import { customerAccountRoutes } from '@basic/contexts/customers';
import { newsletterRoutes } from '@basic/contexts/newsletter/public';
import { legalRoutes } from '@basic/contexts/website';
import { definePageSlugs } from '@basic/i18n';
import { NOT_FOUND_SEO } from '@basic/templates';
import { contactProviders, PROJECT_PAGE_SLUGS, pageRoutes } from '@project/pages';

import { localeMatch } from './i18n/locale-match';
import { localeResolver } from './i18n/locale-resolver';
import { PublicLayout } from './layout/public-layout';
import { SEO_DATA } from './seo/page-meta';

// the build-out's page addresses join the slug table before any route, link or alternate is built (issue 423)
definePageSlugs(PROJECT_PAGE_SLUGS);

const notFound = {
  path: '**',
  loadComponent: () => import('@basic/templates/not-found').then(m => m.NotFoundPage),
  data: { [SEO_DATA]: NOT_FOUND_SEO },
};

// Every page lives below one of seven language prefixes: /en, /de, /pl, /fr, /es, /nl, /it. A path without a supported
// prefix never reaches the router on the SSR server (server.ts redirects it first); in the browser it renders the
// not-found page in the default language.
export const routes: Routes = [
  {
    path: ':lang',
    canMatch: [localeMatch],
    component: PublicLayout,
    resolve: { locale: localeResolver },
    // the project's pages first, then the Contact, legal and newsletter pages of the core (R-41-02)
    children: [
      ...customerAccountRoutes,
      ...pageRoutes,
      ...contactRoutes(contactProviders),
      ...legalRoutes,
      ...newsletterRoutes,
      ...managedPageRoutes,
      notFound,
    ],
  },
  {
    path: '**',
    component: PublicLayout,
    resolve: { locale: localeResolver },
    children: [notFound],
  },
];
