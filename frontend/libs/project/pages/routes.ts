// Register build-out page slugs before localizedRoutes() runs during module load.
import './page-slugs';
import { inject, RESPONSE_INIT } from '@angular/core';
import { type CanMatchFn, type ResolveFn, type Routes } from '@angular/router';
import { markUnavailable, SiteApi, toApiError } from '@basic/api';
import { homePageDesignated, loadManagedPage, resolveHomePage } from '@basic/contexts/blog';
import {
  isLocale,
  SUPPORTED_LOCALES,
  TOPIC_SLUGS,
  TOPICS,
  type Topic,
  topicUrl,
} from '@basic/i18n';
import { eligible, reading } from '@basic/pages-default/starter-topics/reading';
import { styleguideAccess, styleguideRoutes } from '@basic/pages-default/styleguide';
import { NOT_FOUND_SEO } from '@basic/templates';
import { catchError, firstValueFrom, map, of } from 'rxjs';

import { STARTER_PRESENTATION } from '../site';

/**
 * The presentation page answers the start address of the plain starter while the installation has no home of its own:
 * `home.starter` of `GET /api/site` (the seeded home Page untouched on v4, no designated home on v3; older servers
 * without the field: no designated home). A build-out has the switch off for good. If the settings cannot be read
 * (an error, a 5xx, a timeout) the route does not match, and the home route below answers 503 as before (issue 1133);
 * a definite 404 (no site settings) shows the presentation, like the start page before.
 */
export const starterPresentation: CanMatchFn = () =>
  STARTER_PRESENTATION
    ? inject(SiteApi)
        .get()
        .pipe(
          map(eligible),
          catchError(error => of(toApiError(error).status === 404)),
        )
    : false;

function resolveTopic(id: Topic): ResolveFn<unknown> {
  return async route => {
    const response = inject(RESPONSE_INIT, { optional: true });
    if (response) {
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      response.headers = headers;
    }
    const lang = route.parent?.paramMap.get('lang');
    const missing = (): unknown => {
      if (response) response.status = 404;
      return { seo: NOT_FOUND_SEO, status: 404 };
    };
    if (
      !STARTER_PRESENTATION ||
      !isLocale(lang) ||
      route.url.some(segment => Object.keys(segment.parameters).length)
    )
      return missing();
    let site;
    try {
      site = await firstValueFrom(inject(SiteApi).get());
    } catch (error) {
      if (toApiError(error).status !== 404) {
        markUnavailable(response);
        return {
          status: 503,
          seo: { titleKey: 'blog.error', canonicalPath: null, alternates: [] },
        };
      }
    }
    if (site && !eligible(site)) return missing();
    const view = await reading(id, lang, site?.home);
    const { title, description } = view.articles[id];
    return {
      view,
      seo: {
        titleKey: 'starter.meta.title',
        title,
        description,
        siteNameSuffix: true,
        canonicalPath: topicUrl(id, lang),
        alternates: SUPPORTED_LOCALES.map(locale => ({ locale, path: topicUrl(id, locale) })),
      },
    };
  };
}

/**
 * Child routes of the language prefix (`/:lang/...`), wired in by apps/public/src/app/app.routes.ts (R-23-14). A
 * project adds its pages here; the style guide (its pages below `/:lang/styleguide`) comes from the default pages.
 * The app adds the Contact and legal routes after these. `data.seo` feeds the page metadata
 * (apps/public/src/app/seo/page-meta.ts): title and description keys, `indexable: false` for noindex. A page with
 * localized addresses (issue 423) is listed with `localizedRoutes(page, ...)`, giving it a route per address of the
 * slug table (`page-slugs.ts` for the build-out's pages); the style guide is a developer reference with English paths.
 */
export const pageRoutes: Routes = [
  // the plain starter explains the project at the start address, on both content models, while the installation has
  // no home of its own; a build-out sets STARTER_PRESENTATION to false (bin/starter-init.sh)
  {
    path: '',
    pathMatch: 'full',
    canMatch: [starterPresentation],
    loadComponent: () =>
      import('@basic/pages-default/starter-start').then(module => module.StarterStartPage),
    data: { seo: { titleKey: 'starter.meta.title', descriptionKey: 'starter.meta.description' } },
  },
  // a site that designates a home Page shows it at the start address (demo sets)
  {
    path: '',
    pathMatch: 'full',
    canMatch: [homePageDesignated],
    resolve: { page: resolveHomePage },
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
    loadComponent: loadManagedPage,
  },
  {
    path: '',
    loadComponent: () => import('@basic/pages-default/start').then(module => module.StartPage),
    data: { seo: { titleKey: 'home.title', descriptionKey: 'seo.start.description' } },
  },
  // the overview and one page per layer and component group, each loaded with its route
  { path: 'styleguide', canMatch: [styleguideAccess], children: styleguideRoutes },
  ...(STARTER_PRESENTATION ? TOPICS : []).flatMap(id =>
    Object.values(TOPIC_SLUGS[id]).map((path): Routes[number] => ({
      path,
      pathMatch: 'full',
      canMatch: [
        (route, _segments, snapshot) => {
          const lang = snapshot.paramMap.get('lang');
          return STARTER_PRESENTATION && isLocale(lang) && route.path === TOPIC_SLUGS[id][lang];
        },
      ],
      resolve: { page: resolveTopic(id) },
      loadComponent: () =>
        import('@basic/pages-default/starter-topics').then(module => module.StarterTopicPage),
    })),
  ),
];
