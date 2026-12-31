import { inject, type Provider, type Type } from '@angular/core';
import { type CanMatchFn, RedirectCommand, type Route, Router, type Routes } from '@angular/router';
import { AdminNavigationApi, CONTENT_MODEL_V4, PAGES_EDITOR, SiteApi } from '@basic/api';
import { AdminSession, guestOnly } from '@basic/contexts/accounts/admin/auth';
// Keep route metadata and guards separate from the barrel that also exports the lazy frame.
import { AdminForbidden } from '@basic/features/admin-layout/admin-forbidden';
import {
  adminPermitted,
  adminSignedIn,
  firstPermitted,
} from '@basic/features/admin-layout/admin-guards';
import { adminPage } from '@basic/features/admin-layout/admin-page';
import { confirmLeave } from '@basic/features/admin-layout/leave-guard';
import { LoadFailure } from '@basic/features/load-failure';
import { isMissingChunk } from '@basic/features/stale-build';
import { definePageSlugs } from '@basic/i18n';
import { PROJECT_PAGE_SLUGS } from '@project/page-slugs';
import { catchError, map, of } from 'rxjs';

import { MODULE_ROUTES, starterRoutes } from './module.routes';

// The saved-menu preview shares the website's localized page addresses.
definePageSlugs(PROJECT_PAGE_SLUGS);

/** The opt-in editor cannot be entered or loaded while the current content model is active. */
const contentV4: CanMatchFn = () =>
  inject(SiteApi)
    .get()
    .pipe(
      map(site => site.contentModel === 'v4'),
      catchError(() => of(false)),
    );

/** Creation requires its write permission even when the account may read existing records. */
function canCreate(kind: 'page' | 'content'): CanMatchFn {
  return async () => {
    const session = inject(AdminSession);
    const router = inject(Router);
    const account = session.me() ?? (await session.load());
    return account === null || session.can(kind + '.write')
      ? true
      : router.createUrlTree(['/content', kind === 'page' ? 'pages' : 'blocks']);
  };
}

const movedSections: Record<string, string> = {
  'settings-contact': '/contact/settings',
  'comments-settings-title': '/comments/settings',
  'settings-customers': '/customers/settings',
  'settings-usage': '/statistics/settings',
  'settings-blog': '/content/blog-settings',
  'mail-policy-preview': '/contact/settings',
};
const movedSettings: CanMatchFn = (route, segments, snapshot) => {
  const target = movedSections[snapshot.fragment ?? ''];
  return typeof target === 'string' ? adminRedirect(target)(route, segments, snapshot) : true;
};

/** Match before authentication so even sign-in returns to the canonical address, replacing legacy history. */
function adminRedirect(destination: string, kind?: 'page' | 'post'): CanMatchFn {
  return (_route, _segments, { params, queryParams, fragment }) => {
    const target =
      destination === '/settings/website' && fragment === 'settings-design'
        ? '/settings/design'
        : destination;
    if (_route.path?.endsWith('operator')) fragment ??= 'settings-operator';
    if (_route.path === 'settings/content') fragment ??= 'settings-legal';
    const router = inject(Router);
    const query = { ...queryParams };
    if (destination === '/content/pages' || destination === '/content/posts') delete query['kind'];
    if (kind !== undefined) query['kind'] = kind;
    const commands = destination.endsWith('/:id')
      ? [destination.slice(0, -4), params['id']]
      : [target];
    return new RedirectCommand(
      router.createUrlTree(commands, {
        queryParams: query,
        fragment: fragment ?? undefined,
      }),
      { replaceUrl: true },
    );
  };
}

function legacy(path: string, destination: string): Route {
  return { path, pathMatch: 'full', canMatch: [adminRedirect(destination)], children: [] };
}

const listByKind: CanMatchFn = (route, segments, snapshot) => {
  const kind: unknown = snapshot.queryParams['kind'];
  if (route.path === ':id') return adminRedirect('/content/pages/:id')(route, segments, snapshot);
  if (route.path === 'new' || route.path === 'blog/new') {
    const post = route.path === 'blog/new' || kind === 'post';
    return new RedirectCommand(
      inject(Router).createUrlTree([post ? '/content/posts' : '/content/pages'], {
        queryParams: { create: post ? 'post' : 'page' },
      }),
      { replaceUrl: true },
    );
  }
  if (kind !== 'post' && kind !== 'page' && route.data?.['legacyList']) return true;
  return adminRedirect(kind === 'post' ? '/content/posts' : '/content/pages')(
    route,
    segments,
    snapshot,
  );
};

/** The server's content model, known once per session and provided once for every page of the frame. */
const contentModelFromSession: Provider = {
  provide: CONTENT_MODEL_V4,
  useFactory: () => inject(AdminSession).me()?.contentModel === 'v4',
};

const pages = starterRoutes({
  adminPage,
  confirmLeave,
  PAGES_EDITOR,
  AdminNavigationApi,
  contentV4,
  listByKind,
  movedSettings,
  canCreate,
  legacy,
  adminRedirect,
  editorial: () => import('./editorial-editor.routes'),
  editor: () => import('./page-editor.routes'),
});

function hasNavigated(): boolean {
  try {
    return inject(Router, { optional: true })?.navigated === true;
  } catch {
    return false;
  }
}

function fallbackOrRethrow(navigated: boolean): (error: unknown) => Type<unknown> {
  return (error: unknown): Type<unknown> => {
    if (navigated && isMissingChunk(error)) {
      throw error;
    }

    return LoadFailure;
  };
}

const loadLogin = (): Promise<Type<unknown>> => {
  const navigated = hasNavigated();

  return import('@basic/contexts/accounts/admin/auth/login')
    .then(m => m.AdminLogin)
    .catch(fallbackOrRethrow(navigated));
};
const loadSetPassword = (): Promise<Type<unknown>> => {
  const navigated = hasNavigated();

  return import('@basic/contexts/accounts/admin/auth/set-password')
    .then(m => m.AdminSetPassword)
    .catch(fallbackOrRethrow(navigated));
};

// Start the form in parallel with the session check. Only the guarded route can display the form or its fallback.
const prepareLogin: CanMatchFn = () => {
  void loadLogin().catch(() => undefined);
  return true;
};

// Every admin page renders in the layout frame (R-32-01), which opens only for a signed-in account; a page opens only
// with the action it declares (R-32-13, R-32-32). A page registers with `adminPage` on its route: the title key, the
// layout mode (reading, form or workspace: its width in the frame), the action and its navigation entry; page
// packages replace `AdminPlaceholder` by their page. Sign-in is a sibling of the frame, like forgot password and the
// reset and invitation links (R-32-11, R-32-31); nginx serves index.html for every deep link and sends the two link
// pages with no-store and no referrer (R-95-37).
export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('@basic/features/admin-layout/admin-frame').then(m => m.AdminFrame),
    canActivate: [adminSignedIn],
    canActivateChild: [adminPermitted],
    providers: [contentModelFromSession],
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('@basic/features/admin-dashboard').then(m => m.AdminDashboard),
        data: adminPage({
          title: 'admin.nav.dashboard',
          list: true,
          layout: 'workspace',
        }),
      },
      ...['help', 'help/:chapter'].map(path => ({
        path,
        loadComponent: () =>
          import('@basic/features/admin-layout/admin-help/admin-help').then(m => m.AdminHelp),
        data: adminPage({ title: 'admin.help.title', layout: 'reading', hideHelp: true }),
      })),
      ...pages.optional,
      ...pages.beforeLegacy,
      // Match only the registered legacy shapes. IDs are single segments, never router commands.
      ...['contact/inbox', 'contact', 'contact-requests', 'communication/contact-requests'].flatMap(
        path => [legacy(path, '/contact/requests'), legacy(path + '/:id', '/contact/requests/:id')],
      ),
      legacy('outbox', '/email/outbox'),
      legacy('outbox/:id', '/email/outbox/:id'),
      legacy('communication/outbox', '/email/outbox'),
      legacy('communication/outbox/:id', '/email/outbox/:id'),
      legacy('communication/deliverability', '/email/delivery'),
      legacy('settings/mail-account', '/email/settings'),
      legacy('settings/communication', '/email/settings'),
      legacy('email/sender-account', '/email/settings'),
      legacy('settings/identity', '/settings/website'),
      legacy('settings/content', '/settings/legal'),
      legacy('settings/operator', '/settings/website'),
      legacy('operator', '/settings/website'),
      { path: 'legal', redirectTo: 'settings/legal' },
      legacy('settings/modules', '/modules'),
      legacy('communication/newsletter/lists', '/newsletter/lists'),
      legacy('communication/newsletter/subscribers', '/newsletter/subscribers'),
      legacy('communication/newsletter/subscribers/:id', '/newsletter/subscribers/:id'),
      {
        path: 'communication/newsletter',
        pathMatch: 'full',
        canMatch: [
          (route, segments, snapshot) =>
            adminRedirect(
              snapshot.queryParams['view'] === 'lists'
                ? '/newsletter/lists'
                : '/newsletter/subscribers',
            )(route, segments, snapshot),
        ],
        children: [],
      },
      legacy('communication/campaigns', '/newsletter/campaigns'),
      legacy('communication/campaigns/:id', '/newsletter/campaigns/:id'),
      legacy('pages', '/content/structure'),
      legacy('editorial/pages', '/content/pages'),
      legacy('editorial/pages/:id', '/content/pages/:id'),
      legacy('editorial/contents', '/content/blocks'),
      legacy('editorial/contents/:id', '/content/blocks/:id'),
      // the bare section address opens the first page of the section the account may read (issue 968)
      {
        path: 'communication',
        pathMatch: 'full',
        canActivate: [
          firstPermitted([
            {
              path: '/contact/requests',
              permission: 'contact.read',
              module: 'contact',
            },
            {
              path: '/newsletter/subscribers',
              permission: 'newsletter.subscribers.read',
              module: 'newsletter',
            },
            {
              path: '/newsletter/campaigns',
              permission: 'newsletter.campaigns.read',
              module: 'newsletter',
            },
            { path: '/email/delivery', permission: 'mail.accounts.read' },
            { path: '/email/outbox', permission: 'mail.outbox.read' },
          ]),
        ],
        children: [],
      },
      ...pages.beforeStructureRedirects,
      {
        path: 'structure/categories',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/categories')],
        children: [],
      },
      {
        path: 'structure/tags',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/tags')],
        children: [],
      },
      {
        path: 'blog/new',
        pathMatch: 'full',
        canMatch: [contentV4, listByKind],
        children: [],
      },
      {
        path: 'blog/new',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/new', 'post')],
        children: [],
      },
      {
        path: 'blog/taxonomies',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/categories')],
        children: [],
      },
      {
        path: 'blog/:id',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/:id')],
        children: [],
      },
      {
        path: 'blog',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/posts')],
        children: [],
      },
      // Content and Structure are two separate areas (issue 934); the old addresses keep working
      {
        path: 'pages/contents',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/pages')],
        children: [],
      },
      {
        path: 'pages/content/new',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/new', 'page')],
        children: [],
      },
      {
        path: 'pages/content/:id',
        pathMatch: 'full',
        canMatch: [adminRedirect('/content/:id')],
        children: [],
      },
      ...pages.beforeNavigationRedirect,
      { path: 'navigation', redirectTo: 'content' },
      ...pages.beforeModules,
      {
        path: 'modules',
        loadComponent: () => import('@basic/features/admin-modules').then(m => m.AdminModules),
        data: adminPage({
          title: 'admin.nav.modules',
          list: true,
          layout: 'form',
          permission: 'modules.read',
        }),
      },
      ...pages.afterModules,
      ...MODULE_ROUTES,
      {
        path: 'unavailable',
        loadComponent: () =>
          import('@basic/features/admin-layout/admin-unavailable').then(m => m.AdminUnavailable),
        data: adminPage({ title: 'admin.unavailable.title', layout: 'reading' }),
      },
      {
        path: 'forbidden',
        component: AdminForbidden,
        data: adminPage({ title: 'admin.forbidden.title', layout: 'reading' }),
      },
    ],
  },
  { path: 'login', loadComponent: loadLogin, canMatch: [prepareLogin], canActivate: [guestOnly] },
  {
    path: 'forgot-password',
    loadComponent: () => {
      const navigated = hasNavigated();

      return import('@basic/contexts/accounts/admin/auth/forgot-password')
        .then(m => m.AdminForgotPassword)
        .catch(fallbackOrRethrow(navigated));
    },
  },
  {
    path: 'email',
    data: { entry: 'admin' },
    loadComponent: () => {
      const navigated = hasNavigated();

      return import('@basic/contexts/accounts/admin/auth/email-confirm')
        .then(m => m.AdminEmailConfirm)
        .catch(fallbackOrRethrow(navigated));
    },
  },
  { path: 'reset-password', loadComponent: loadSetPassword, data: { purpose: 'reset' } },
  { path: 'invitation', loadComponent: loadSetPassword, data: { purpose: 'invite' } },
  { path: '**', redirectTo: '' },
];
