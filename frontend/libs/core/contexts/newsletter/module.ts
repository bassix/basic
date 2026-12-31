import { type Routes } from '@angular/router';

/**
 * The token pages of the newsletter (R-30-13, R-30-15, R-30-17) as child routes of the language prefix, wired in by
 * apps/public/src/app/app.routes.ts like the legal pages: core routes, so a starter update never changes the project's
 * routes. The addresses are the same in every language (the token is the address's second half) and never indexed.
 * Clean addresses let a language switch continue from memory; without that memory they show the dead-link state.
 */
export const newsletterRoutes: Routes = [
  {
    path: 'newsletter/confirm/:token',
    data: {
      kind: 'confirm',
      secretPathParams: ['token'],
      seo: { titleKey: 'newsletter.confirm.title', indexable: false },
    },
    loadComponent: () =>
      import('./public/newsletter-token-page').then(module => module.NewsletterTokenPage),
  },
  {
    path: 'newsletter/unsubscribe/:token',
    data: {
      kind: 'unsubscribe',
      secretPathParams: ['token'],
      seo: { titleKey: 'newsletter.unsubscribe.title', indexable: false },
    },
    loadComponent: () =>
      import('./public/newsletter-token-page').then(module => module.NewsletterTokenPage),
  },
  {
    path: 'newsletter/preferences/:token',
    data: {
      secretPathParams: ['token'],
      seo: { titleKey: 'newsletter.preferences.title', indexable: false },
    },
    loadComponent: () =>
      import('./public/newsletter-preferences-page').then(
        module => module.NewsletterPreferencesPage,
      ),
  },
].flatMap(route => [route, { ...route, path: route.path.replace('/:token', '') }]);
