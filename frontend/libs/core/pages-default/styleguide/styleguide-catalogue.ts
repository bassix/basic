import { inject } from '@angular/core';
import { type CanActivateFn, type Route, Router, type Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';

import { STYLEGUIDE_PAGES, pageOfSection } from './styleguide-pages';
import { STYLEGUIDE_SCOPE } from './styleguide-texts';

/**
 * An address of the former one-page style guide (`/<lang>/styleguide#actions-links`) leads to the page that has the
 * section now (`/<lang>/styleguide/components/actions#actions-links`). The fragment never reaches the server, so the
 * overview renders first and the browser follows on its first navigation.
 */
export const formerSection: CanActivateFn = route => {
  const found = route.fragment === null ? null : pageOfSection(route.fragment);
  const lang = route.pathFromRoot.find(item => item.paramMap.has('lang'))?.paramMap.get('lang');

  return found === null || !lang || route.routeConfig?.path === found.page.path
    ? true
    : inject(Router).createUrlTree(['/', lang, 'styleguide', ...found.page.path.split('/')], {
        queryParams: route.queryParams,
        fragment: found.anchor,
      });
};

/** The page component of each path, each in a chunk of its own. */
export const STYLEGUIDE_LOADERS: Readonly<Record<string, Route['loadComponent']>> = {
  '': () => import('./pages/overview-page').then(m => m.OverviewPage),
  principles: () => import('./pages/principles-page').then(m => m.PrinciplesPage),
  basics: () => import('./pages/basics-page').then(m => m.BasicsPage),
  components: () => import('./pages/components-page').then(m => m.ComponentsPage),
  'components/actions': () => import('./pages/actions-page').then(m => m.ActionsPage),
  forms: () => import('./pages/forms-page').then(m => m.FormsPage),
  'components/navigation': () => import('./pages/navigation-page').then(m => m.NavigationPage),
  'components/feedback': () => import('./pages/feedback-page').then(m => m.FeedbackPage),
  'components/overlays': () => import('./pages/overlays-page').then(m => m.OverlaysPage),
  'content-formatting': () => import('./pages/formatting-page').then(m => m.FormattingPage),
  'components/data': () => import('./pages/data-page').then(m => m.DataPage),
  'components/media': () => import('./pages/media-page').then(m => m.StyleguideMedia),
  'components/cms': () => import('./pages/cms-page').then(m => m.CmsPage),
  templates: () => import('./pages/templates-page').then(m => m.TemplatesPage),
  email: () => import('./pages/email-page').then(m => m.EmailPage),
  features: () => import('./pages/features-page').then(m => m.FeaturesPage),
  'build-outs': () =>
    import('./build-outs/build-outs-page/build-outs-page').then(m => m.BuildOutsPage),
  applications: () => import('./pages/applications-page').then(m => m.ApplicationsPage),
};

/**
 * The routes of the style guide below `/:lang/styleguide`: the overview and one lazily loaded page per layer and per
 * component group (STYLEGUIDE_PAGES). The parent route uses `styleguideAccess`, so a refused overview falls through
 * to the public 404 instead of matching a parent without a child. None is for search engines.
 * The scope belongs to the route: projected examples are created by the page, outside the layout's injector.
 */
export const styleguideRoutes: Routes = STYLEGUIDE_PAGES.map(({ path, key }) => ({
  path,
  pathMatch: 'full',
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  ...(['', 'components/data', 'templates', 'features'].includes(path)
    ? { canActivate: [formerSection] }
    : {}),
  data: {
    seo: {
      titleKey: `seo.styleguide.${path === '' ? 'title' : `pages.${key}`}`,
      ...(path === '' ? { descriptionKey: 'seo.styleguide.description' } : {}),
      indexable: false,
    },
  },
  loadComponent: STYLEGUIDE_LOADERS[path],
}));
