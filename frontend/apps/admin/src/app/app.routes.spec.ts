import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import {
  ApplicationRef,
  Component,
  createComponent,
  createEnvironmentInjector,
  EnvironmentInjector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  type CanActivateFn,
  type CanMatchFn,
  convertToParamMap,
  provideRouter,
  type Route,
  Router,
  RouterOutlet,
  RoutesRecognized,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  AdminContentApi,
  AdminNavigationApi,
  ApiError,
  AuthApi,
  MailAccountApi,
  ModuleState,
  OperatorAdminApi,
  OutboxApi,
  SettingsAdminApi,
  SiteApi,
  UsersAdminApi,
} from '@basic/api';
import { FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL, FAKE_PAGES } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminBlogTaxonomy } from '@basic/contexts/blog/admin/blog';
import { BlogAdminApi, BlogTaxonomyApi } from '@basic/contexts/blog/api';
import { ContactRequestsApi } from '@basic/contexts/contact';
import { ContentPlacements } from '@basic/contexts/content/admin/content';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import {
  crumbsOf,
  currentOf,
  entriesOf,
  navigationOf,
  pageOf,
  STARTER_ADMIN_MODULES,
} from '@basic/features/admin-layout';
import { moduleSettings } from '@basic/features/admin-modules';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { type AdminLayoutMode } from '@basic/templates';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, NEVER, of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../libs/core/testing/dialog';
import { frame as renderFrame } from '../../../../libs/core/testing/dom';
import { settle } from '../../../../libs/core/testing/settle';

import { routes } from './app.routes';

// The subject is the starter's route table: a build-out's own modules (R-42-13) add routes that their specs cover.
jest.mock('@project/admin', () => ({ PROJECT_ADMIN_MODULES: [] }));

@Component({
  selector: 'bx-test-taxonomy-frame',
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
class TaxonomyFrame {}

@Component({ selector: 'bx-test-taxonomy-destination', template: 'Structure destination' })
class TaxonomyDestination {}

/** The navigation of the admin app for an account with these actions (R-32-32): the title keys in order. */
function navigation(permissions: readonly string[]): string[] {
  const allowed = new Set(permissions);

  return entriesOf(
    navigationOf(
      STARTER_ADMIN_MODULES,
      permission => (permission === undefined ? true : allowed.has(permission)),
      () => true,
    ),
  ).map(entry => entry.title);
}

/** The navigation as the person sees it: a home without entries by its name, else the home with its entries. */
function tree(permissions: readonly string[]): (string | [string, string[]])[] {
  const allowed = new Set(permissions);

  return navigationOf(
    STARTER_ADMIN_MODULES,
    permission => (permission === undefined ? true : allowed.has(permission)),
    () => true,
  ).map(home =>
    home.opens === undefined ? [home.title, home.entries.map(e => e.title)] : home.opens.title,
  );
}

/** The route tree with its lazy children loaded, so a guard also sees the pages of a lazy chunk. */
async function loaded(children: readonly Route[]): Promise<Route[]> {
  return Promise.all(
    children.map(async route => {
      const lazy = typeof route.loadChildren === 'function' ? await route.loadChildren() : [];
      const own = route.children ?? (Array.isArray(lazy) ? lazy : []);

      return { ...route, children: await loaded(own) };
    }),
  );
}

/** Every page of the frame (a route that renders a component) with the mode it gets: its own, or its parent page's. */
function modes(
  children: readonly Route[],
  parent = '',
  inherited?: AdminLayoutMode,
): [string, AdminLayoutMode | undefined][] {
  return children.flatMap(route => {
    const path = [parent, route.path ?? ''].filter(Boolean).join('/');
    const mode = pageOf(route)?.layout ?? inherited;
    const own: [string, AdminLayoutMode | undefined][] =
      route.component !== undefined || route.loadComponent !== undefined ? [[path, mode]] : [];

    return [...own, ...modes(route.children ?? [], path, mode)];
  });
}

/** Whether a route of the tree has the address (parent and child paths joined), or a child below it does. */
function hasRoute(routes: readonly Route[], address: string, parent = ''): boolean {
  return routes.some(route => {
    const path = [parent, route.path ?? ''].filter(Boolean).join('/');

    return path === address || hasRoute(route.children ?? [], address, path);
  });
}

describe('admin routes', () => {
  function routeRouter(account = FAKE_ADMIN, off?: string): Router {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: SiteApi, useValue: { get: () => of({ contentModel: account.contentModel }) } },
        {
          provide: ModuleState,
          useValue: { active: (id?: string) => !id || id !== off, adopt: jest.fn() },
        },
        { provide: AuthApi, useValue: { me: () => of(account) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    return TestBed.inject(Router);
  }

  it.each([
    ['/content', '/content/pages'],
    ['/content/new', '/content/pages?create=page'],
    ['/content/new?kind=post', '/content/posts?create=post'],
    ['/blog/new', '/content/posts?create=post'],
    ['/blog/7', '/content/pages/7'],
    ['/content/7', '/content/pages/7'],
  ])('routes v4 %s to %s', async (source, target) => {
    const router = routeRouter(FAKE_PAGES);
    await router.navigateByUrl(source);
    expect(router.url).toBe(target);
  });
  it.each([FAKE_ADMIN, FAKE_PAGES])('resolves module screens for $id', async account => {
    const v4 = account.contentModel === 'v4';
    const screens = {
      '/contact/requests': 'AdminContactInbox',
      '/contact/requests/7': 'AdminContactDetail',
      '/email/outbox': 'AdminOutbox',
      '/email/outbox/7': 'AdminOutboxDetail',
      '/email/delivery': 'AdminMailDeliverability',
      '/email/settings': 'EmailSettingsPage',
      '/newsletter/subscribers': 'AdminNewsletterSubscribers',
      '/newsletter/subscribers/7': 'AdminNewsletterSubscribers',
      '/newsletter/lists': 'AdminNewsletterSubscribers',
      '/newsletter/campaigns': 'AdminNewsletterCampaigns',
      '/newsletter/settings': 'AdminNewsletterSettings',
      '/newsletter/campaigns/7': 'AdminNewsletterCampaignEditor',
      '/modules': 'AdminModules',
      '/content/pages': v4 ? 'AdminPageList' : 'AdminContent',
      '/content/posts': v4 ? 'AdminPageList' : 'AdminContent',
      ...(v4 ? {} : { '/content/7': 'AdminBlogEditor' }),
      '/content/structure': 'AdminNavigation',
      ...(v4
        ? {
            '/content/blocks': 'AdminPageList',
            '/content/blocks/7': 'AdminContentDetail',
            '/content/pages/7': 'AdminPageEditorRoute',
          }
        : {}),
    };
    for (const [url, name] of Object.entries(screens)) {
      TestBed.resetTestingModule();
      const router = routeRouter(account);
      await router.navigateByUrl(url);
      let leaf = router.routerState.snapshot.root;
      while (leaf.firstChild) leaf = leaf.firstChild;
      expect([router.url, leaf.component?.name]).toEqual([url, name]);
    }
    if (!v4) {
      TestBed.resetTestingModule();
      const router = routeRouter(account);
      await router.navigateByUrl('/content/blocks');
      expect(router.url).toBe('/');
    }
  });

  it.each([
    ['/settings/identity', 'settings-customers', '/customers/settings'],
    ['/settings/website', 'settings-customers', '/customers/settings'],
    ['/settings/content', 'settings-contact', '/contact/settings'],
    ['/settings/legal', 'comments-settings-title', '/comments/settings'],
    ['/settings/security', 'settings-usage', '/statistics/settings'],
    ['/settings/mail-account', 'mail-policy-preview', '/contact/settings'],
    ['/email/sender-account', 'mail-policy-preview', '/contact/settings'],
    ['/email/sender-account', 'mail-imap', '/email/settings'],
    ['/settings/content', 'settings-blog', '/content/blog-settings'],
  ])('moves %s#%s with its query and anchor', async (from, anchor, to) => {
    const router = routeRouter({ ...FAKE_ADMIN, contentModel: 'v4' });
    await router.navigateByUrl(from + '?q=a#' + anchor);
    expect(router.url).toBe(to + '?q=a#' + anchor);
  });
  it.each([
    ['/contact/inbox', '/contact/requests'],
    [
      '/contact/inbox/7?status=read&assignment=mine&page=2&size=50&search=A%26B&sort=name&direction=asc',
      '/contact/requests/7?status=read&assignment=mine&page=2&size=50&search=A%26B&sort=name&direction=asc',
    ],
    ['/contact/inbox/%2F%2Fexample.invalid', '/contact/requests/%2F%2Fexample.invalid'],
    ['/contact/7', '/contact/requests/7'],
    ['/contact-requests/7', '/contact/requests/7'],
    ['/communication/contact-requests', '/contact/requests'],
    ['/communication/contact-requests/7', '/contact/requests/7'],
    [
      '/communication/contact-requests/%2F%2Fexample.invalid',
      '/contact/requests/%2F%2Fexample.invalid',
    ],
    ['/outbox/7', '/email/outbox/7'],
    ['/communication/outbox', '/email/outbox'],
    ['/communication/outbox/7', '/email/outbox/7'],
    ['/communication/deliverability', '/email/delivery'],
    ['/communication/newsletter', '/newsletter/subscribers'],
    ['/communication/newsletter/subscribers', '/newsletter/subscribers'],
    ['/communication/newsletter/subscribers/7', '/newsletter/subscribers/7'],
    ['/communication/newsletter?view=lists', '/newsletter/lists?view=lists'],
    ['/communication/campaigns', '/newsletter/campaigns'],
    ['/communication/campaigns/7', '/newsletter/campaigns/7'],
    ['/settings/mail-account', '/email/settings'],
    ['/settings/communication', '/email/settings'],
    ['/email/sender-account', '/email/settings'],
    ['/settings/modules', '/modules'],
    ['/pages', '/content/structure'],
    ['/editorial/pages/new', '/content/pages/new'],
    ['/editorial/contents/new', '/content/blocks/new'],
    ['/editorial/pages', '/content/pages'],
    ['/editorial/pages/7', '/content/pages/7'],
    ['/editorial/contents', '/content/blocks'],
    ['/editorial/contents/7', '/content/blocks/7'],
    ['/content?kind=page', '/content/pages'],
    ['/content?kind=post', '/content/posts'],
  ])('keeps state from %s at %s', async (from, to) => {
    const router = routeRouter(FAKE_PAGES);
    const withState = (url: string) => url + (url.includes('?') ? '&' : '?') + 'q=a&q=b#rows';
    await router.navigateByUrl(withState(from));
    expect(router.url).toBe(withState(to));
  });

  it('refuses a bookmarked request without contact.read', async () => {
    const router = routeRouter(FAKE_EDITORIAL);
    await router.navigateByUrl('/contact/inbox/7?status=new');
    expect(router.url).toBe('/forbidden');
  });

  it.each([
    ['/contact/inbox/7', 'contact', '/unavailable?module=contact'],
    ['/communication/contact-requests/7', 'contact', '/unavailable?module=contact'],
    ['/communication/campaigns/7', 'newsletter', '/unavailable?module=newsletter'],
    ['/content?kind=post', 'blog', '/unavailable?module=blog'],
    ['/settings/modules', undefined, '/forbidden'],
    ['/contact/settings', 'contact', '/unavailable?module=contact'],
    ['/newsletter/settings', 'newsletter', '/unavailable?module=newsletter'],
    ['/customers/settings', 'customer_account', '/unavailable?module=customer_account'],
    ['/customers/settings', 'customers', '/unavailable?module=customers'],
    ['/customers/registrations', 'customers', '/unavailable?module=customers'],
    ['/comments/settings', 'comments', '/unavailable?module=comments'],
    ['/statistics/settings', 'statistics', '/unavailable?module=statistics'],
    ['/content/blog-settings', 'blog', '/unavailable?module=blog'],
  ] as const)('checks the destination guard for %s', async (url, off, expected) => {
    const router = routeRouter(
      off
        ? { ...FAKE_ADMIN, permissions: FAKE_ADMIN.permissions.filter(p => p !== 'contact.delete') }
        : FAKE_CONTACT,
      off,
    );
    await router.navigateByUrl(url);
    expect(router.url).toBe(expected);
  });

  it.each(['/newsletter/campaigns/7', '/content/pages/7'])(
    'refuses %s without the editor read permission',
    async url => {
      const router = routeRouter({ ...FAKE_PAGES, permissions: ['admin.access'] });
      await router.navigateByUrl(url);
      expect(router.url).toBe('/forbidden');
    },
  );

  it.each([
    { path: 'pages', permission: 'page.read' },
    { path: 'blocks', permission: 'content.read' },
  ])('shows $path only under v4 with its read permission', ({ path, permission }) => {
    const children = routes[0]?.children ?? [];
    const list = children.find(route => route.path === 'content/' + path);
    expect(pageOf(list)).toMatchObject({ contentModel: 'v4', permission });
    const visible = (contentV4: boolean, permissions: readonly string[]): string[] =>
      entriesOf(
        navigationOf(
          STARTER_ADMIN_MODULES,
          action => action === undefined || permissions.includes(action),
          () => true,
          contentV4,
        ),
      ).map(entry => entry.href);
    expect(visible(false, [permission])).not.toContain('/content/' + path);
    expect(visible(true, [])).not.toContain('/content/' + path);
    expect(visible(true, [permission])).toContain('/content/' + path);
    for (const route of children.filter(
      route =>
        route.path?.startsWith('content/' + path) && pageOf(route)?.permission === permission,
    ))
      expect(route.canMatch).toHaveLength(route.path?.endsWith('/new') ? 2 : 1);
  });

  it('contributes subscriber search to the command palette from the Newsletter home', () => {
    const home = STARTER_ADMIN_MODULES.find(module => module.id === 'newsletter');
    expect(home?.search).toContainEqual({
      group: 'admin.nav.subscribers',
      provider: 'newsletter',
      list: '/newsletter/subscribers',
      parameter: 'search',
    });
  });

  // the rail shows only the icons: each starter home has its own, written out by hand (it was one per entry before)
  it('gives every starter home its own icon on the rail', () => {
    const expected = {
      dashboard: 'dashboard',
      content: 'edit_note',
      media: 'photo_library',
      contact: 'badge',
      comments: 'chat_bubble',
      newsletter: 'send',
      customers: 'account_circle',
      statistics: 'bar_chart',
      mail: 'mail',
      users: 'group',
      settings: 'settings',
      modules: 'grid_view',
    };
    const actual = Object.fromEntries(STARTER_ADMIN_MODULES.map(home => [home.id, home.icon]));

    expect(actual).toEqual(expected);
    expect(new Set(Object.values(actual)).size).toBe(STARTER_ADMIN_MODULES.length);
  });

  // written out by hand, not derived from the descriptors: what a person clicking this label must reach
  it('links every entry of the sidebar to its own route and query', () => {
    const table: readonly (readonly [
      string,
      string,
      string,
      Record<string, string> | undefined,
    ])[] = [
      ['dashboard', 'admin.nav.dashboard', '/', undefined],
      ['content', 'admin.nav.pages', '/content/pages', undefined],
      ['content', 'admin.nav.pages', '/content/pages', undefined],
      ['content', 'admin.nav.posts', '/content/posts', undefined],
      ['content', 'admin.nav.contents', '/content/blocks', undefined],
      ['content', 'admin.pages.structureTitle', '/content/structure', undefined],
      ['content', 'admin.nav.settings', '/content/blog-settings', undefined],
      ['media', 'admin.moduleNames.media', '/media', undefined],
      ['contact', 'admin.nav.contact', '/contact/requests', undefined],
      ['contact', 'admin.nav.settings', '/contact/settings', undefined],
      ['comments', 'admin.nav.moderation', '/comments', undefined],
      ['comments', 'admin.nav.settings', '/comments/settings', undefined],
      ['newsletter', 'admin.nav.subscribers', '/newsletter/subscribers', undefined],
      ['newsletter', 'admin.nav.newsletterLists', '/newsletter/lists', undefined],
      [
        'newsletter',
        'admin.nav.newsletterSegments',
        '/newsletter/subscribers',
        { view: 'segments' },
      ],
      ['newsletter', 'admin.nav.campaigns', '/newsletter/campaigns', undefined],
      ['newsletter', 'admin.nav.settings', '/newsletter/settings', undefined],
      ['customers', 'admin.customers.title', '/customers', undefined],
      ['customers', 'admin.nav.settings', '/customers/settings', undefined],
      ['statistics', 'admin.moduleSettings.overview', '/statistics', undefined],
      ['statistics', 'admin.nav.settings', '/statistics/settings', undefined],
      ['mail', 'mail.title', '/email/outbox', undefined],
      ['mail', 'admin.nav.mailDeliverability', '/email/delivery', undefined],
      ['mail', 'admin.nav.settings', '/email/settings', undefined],
      ['users', 'admin.nav.users', '/users', undefined],
      ['settings', 'admin.settings.area.all', '/settings', undefined],
      ['settings', 'admin.settings.area.website', '/settings/website', undefined],
      ['settings', 'admin.settings.area.design', '/settings/design', undefined],
      ['settings', 'admin.settings.area.legal', '/settings/legal', undefined],
      ['settings', 'admin.settings.area.protection', '/settings/form-protection', undefined],
      ['settings', 'admin.settings.area.security', '/settings/security', undefined],
      ['modules', 'admin.nav.modules', '/modules', undefined],
    ];
    const actual = STARTER_ADMIN_MODULES.flatMap(home =>
      (home.opens === undefined ? home.entries : [home.opens]).map(
        entry => [home.id, entry.title, entry.route, entry.query] as const,
      ),
    );

    expect(actual).toEqual(table);
  });

  it.each([false, true])('shows Customers only when active and readable (active=%s)', active => {
    const navigation = (read: boolean): string[] =>
      entriesOf(
        navigationOf(
          STARTER_ADMIN_MODULES,
          permission => permission !== 'customers.read' || read,
          module => module === undefined || (module === 'customers' && active),
        ),
      ).map(entry => entry.href);

    expect(navigation(true).includes('/customers')).toBe(active);
    expect(navigation(false)).not.toContain('/customers');
    expect(navigation(true)).not.toContain('/customers/settings');
  });

  it('keeps every entry of the sidebar on a route that guards it with the same permission and module', () => {
    const children = routes[0]?.children ?? [];
    const entries = STARTER_ADMIN_MODULES.flatMap(home =>
      home.opens === undefined ? home.entries : [home.opens],
    );

    for (const entry of entries) {
      const path = entry.route === '/' ? '' : entry.route.slice(1);
      const page = pageOf(
        children.find(
          route =>
            route.path === path &&
            pageOf(route)?.contentModel === (entry.contentModel === 'v4' ? 'v4' : undefined),
        ),
      );

      expect({ route: entry.route, permission: page?.permission }).toEqual({
        route: entry.route,
        permission: entry.permission,
      });
      expect(page?.alternativePermissions).toEqual(entry.alternativePermissions);
      expect({ route: entry.route, permissionV4: page?.permissionV4 }).toEqual({
        route: entry.route,
        permissionV4: entry.permissionV4,
      });

      // the content model: an entry of the v4 model sits on a route of that model and no other entry on one
      expect({ route: entry.route, contentModel: page?.contentModel }).toEqual({
        route: entry.route,
        contentModel: entry.contentModel === 'v4' ? 'v4' : undefined,
      });

      // Query variants share the module guard of their list.
      if (entry.query === undefined) {
        expect({ route: entry.route, module: page?.module }).toEqual({
          route: entry.route,
          module: entry.module,
        });
      } else if (page?.module !== undefined) {
        expect({ route: entry.route, module: entry.module }).toEqual({
          route: entry.route,
          module: page.module,
        });
      }

      // a further address of the entry names a route that exists, so a typo fails here and not silently
      for (const { route } of entry.also ?? []) {
        expect({ also: route, found: hasRoute(children, route.slice(1)) }).toEqual({
          also: route,
          found: true,
        });
      }
    }
  });

  it('gates the real contact, newsletter and insights pages by their owning module', async () => {
    const gated: string[] = [];
    const visit = (children: readonly Route[], parent = '', inherited?: string): void => {
      for (const route of children) {
        const path = [parent, route.path ?? ''].filter(Boolean).join('/');
        const declared: unknown = route.data?.['module'];
        const module = typeof declared === 'string' ? declared : inherited;
        const permission = pageOf(route)?.permission ?? '';
        const expected = path.startsWith('contact/requests')
          ? 'contact'
          : path.startsWith('newsletter/subscribers') ||
              path.startsWith('newsletter/campaigns') ||
              permission.startsWith('newsletter.')
            ? 'newsletter'
            : path.startsWith('insights') || permission.startsWith('insights.')
              ? 'statistics'
              : undefined;

        if (expected !== undefined) {
          expect({ path, module }).toEqual({ path, module: expected });
          gated.push(expected);
        }

        visit(route.children ?? [], path, module);
      }
    };

    visit(await loaded(routes[0]?.children ?? []));
    expect(gated).toEqual(expect.arrayContaining(['contact', 'newsletter']));
  });

  it('loads the frame and inactive-module notice through lazy component boundaries', async () => {
    const frame = routes[0];
    const unavailable = frame?.children?.find(route => route.path === 'unavailable');
    const { AdminFrame, AdminUnavailable } = await import('@basic/features/admin-layout');

    expect(frame?.component).toBeUndefined();
    expect(await frame?.loadComponent?.()).toBe(AdminFrame);
    expect(unavailable?.component).toBeUndefined();
    expect(await unavailable?.loadComponent?.()).toBe(AdminUnavailable);
  });

  it('keeps sign-in guarded and separates the two password link purposes', async () => {
    const auth = await import('@basic/contexts/accounts/admin/auth');
    const login = routes.find(route => route.path === 'login');
    expect(login?.canActivate).toEqual([auth.guestOnly]);
    expect(login?.component).toBeUndefined();
    expect(await login?.loadComponent?.()).toBe(auth.AdminLogin);
    for (const [path, purpose] of [
      ['reset-password', 'reset'],
      ['invitation', 'invite'],
    ]) {
      const route = routes.find(item => item.path === path);
      expect(route?.component).toBeUndefined();
      expect(route?.data?.['purpose']).toBe(purpose);
      expect(await route?.loadComponent?.()).toBe(auth.AdminSetPassword);
    }
  });

  it('loads password recovery on demand', async () => {
    const route = routes.find(item => item.path === 'forgot-password');
    expect(route?.component).toBeUndefined();
    const component = await route?.loadComponent?.();
    expect(component).toBe(
      (await import('@basic/contexts/accounts/admin/auth')).AdminForgotPassword,
    );
  });

  it('nests subscriber details under Newsletter with its permission and the Newsletter home as breadcrumb', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const newsletter = routes[0]?.children?.find(route => route.path === 'newsletter/subscribers');
    expect(pageOf(newsletter)?.permission).toBe('newsletter.subscribers.read');
    expect(newsletter?.children?.map(route => route.path)).toEqual(['', ':id']);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/newsletter/subscribers/person');
    const homes = navigationOf(
      STARTER_ADMIN_MODULES,
      () => true,
      () => true,
    );
    const current = currentOf(homes, router.url);
    expect(crumbsOf(router.routerState.snapshot.root, routes[0]?.children?.[0], current)).toEqual([
      { title: 'admin.nav.dashboard', href: '/' },
      { title: 'admin.moduleNames.newsletter' },
      { title: 'admin.nav.subscribers', href: '/newsletter/subscribers' },
      { title: 'admin.newsletter.detail', href: '/newsletter/subscribers/person' },
    ]);
  });

  it.each([
    ['page', 'admin.nav.pages'],
    ['post', 'admin.nav.posts'],
  ])('gives the editor of a %s the breadcrumb of its entry', async (kind, entry) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/content/item');
    const homes = navigationOf(
      STARTER_ADMIN_MODULES,
      () => true,
      () => true,
    );
    const current = currentOf(homes, router.url, { kind });
    const crumbs = crumbsOf(router.routerState.snapshot.root, routes[0]?.children?.[0], current);

    expect(crumbs.map(crumb => crumb.title).slice(0, 3)).toEqual([
      'admin.nav.dashboard',
      'admin.moduleNames.pages',
      entry,
    ]);
  });

  it('gives the user list, where a user is opened, the breadcrumb Dashboard > Users', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/users');
    const homes = navigationOf(
      STARTER_ADMIN_MODULES,
      () => true,
      () => true,
    );
    const current = currentOf(homes, router.url);
    const crumbs = crumbsOf(router.routerState.snapshot.root, routes[0]?.children?.[0], current);

    expect(crumbs.map(crumb => crumb.title)).toEqual(['admin.nav.dashboard', 'admin.nav.users']);
  });

  it('redirects the legacy newsletter lists path to the lists page while retaining filters', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/communication/newsletter/lists?locale=de#selection');
    expect(router.url).toBe('/newsletter/lists?locale=de#selection');
  });

  it.each([
    ['/blog?kind=page', '/content/posts'],
    ['/blog/new?kind=page', '/content/new?kind=post'],
    ['/blog/item?kind=page', '/content/item?kind=page'],
    ['/blog/taxonomies?root=custom', '/content/categories?root=custom'],
    ['/structure/categories?root=custom', '/content/categories?root=custom'],
    ['/structure/tags?search=launch', '/content/tags?search=launch'],
    ['/pages/contents?kind=post', '/content/pages'],
    ['/pages/content/new?kind=post', '/content/new?kind=page'],
    ['/pages/content/item?kind=post', '/content/item?kind=post'],
    [
      '/blog/%2F%2Fevil.example?returnTo=https:%2F%2Fevil.example',
      '/content/%2F%2Fevil.example?returnTo=https:%2F%2Fevil.example',
    ],
  ])('replaces %s with %s, retaining query state and the fragment', async (legacy, canonical) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: SiteApi, useValue: { get: () => of({ contentModel: 'v3' }) } },
        { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    const location = TestBed.inject(Location);
    const replace = jest.spyOn(location, 'replaceState');
    const push = jest.spyOn(location, 'go');
    const withState = (url: string) =>
      url +
      (url.includes('?') ? '&' : '?') +
      'q=launch&status=draft&language=de&sort=title&dir=asc&page=2#selection';

    await router.navigateByUrl(withState(legacy));

    expect(router.url).toBe(withState(canonical));
    expect(replace).toHaveBeenCalledWith(withState(canonical), '', expect.any(Object));
    expect(push).not.toHaveBeenCalled();
  });

  it.each(['categories', 'tags'])(
    'matches the static Content %s route before the item editor',
    async kind => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter(routes),
          {
            provide: AuthApi,
            useValue: {
              me: () => of({ ...FAKE_EDITORIAL, permissions: ['admin.access', 'blog.read'] }),
            },
          },
          { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
        ],
      });
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/content/' + kind);
      let leaf = router.routerState.snapshot.root;
      while (leaf.firstChild) leaf = leaf.firstChild;
      expect(leaf.routeConfig?.path).toBe(kind);
      expect(leaf.data['taxonomyKind']).toBe(kind);
      expect(pageOf(leaf.routeConfig)).toEqual({
        title:
          kind === 'categories' ? 'admin.pages.area.blogCategories' : 'admin.pages.area.blogTags',
        list: true,
        permission: 'blog.read',
        module: 'blog',
        layout: 'workspace',
      });
      expect(leaf.routeConfig?.canDeactivate).toHaveLength(1);
    },
  );

  // Issue 560: lists, dashboards and content editors with side controls are workspaces; focused settings use forms.
  // Contact conversations use a list and reading pane; the missing-permission notice stays reading width.
  it('give every page of the frame its layout mode explicitly (issue 560)', async () => {
    expect(modes(await loaded(routes[0]?.children ?? []))).toEqual([
      ['', 'workspace'],
      ['help', 'reading'],
      ['help/:chapter', 'reading'],
      ['contact/settings', 'form'],
      ['contact/requests', 'workspace'],
      ['contact/requests/:id', 'workspace'],
      ['comments/settings', 'form'],
      ['comments', 'workspace'],
      ['comments/:id', 'workspace'],
      ['newsletter/settings', 'form'],
      ['newsletter/subscribers', 'workspace'],
      ['newsletter/subscribers/:id', 'workspace'],
      ['newsletter/lists', 'workspace'],
      ['newsletter/campaigns', 'workspace'],
      ['newsletter/campaigns/:id', 'workspace'],
      ['customers/settings', 'form'],
      ['customers', 'workspace'],
      ['customers/registrations', 'workspace'],
      ['customers/legacy/:id', 'form'],
      ['customers/:id', 'form'],
      ['statistics/settings', 'form'],
      ['statistics', 'workspace'],
      ['email/settings', 'form'],
      ['email/delivery', 'form'],
      ['email/outbox', 'workspace'],
      ['email/outbox/:id', 'workspace'],
      ['content/blog-settings', 'form'],
      ['media', 'workspace'],
      ['content/structure', 'workspace'],
      ['content/pages', 'workspace'],
      ['content/pages/new', 'workspace'],
      ['content/pages/:id', 'workspace'],
      ['content/blocks', 'workspace'],
      ['content/blocks/new', 'workspace'],
      ['content/blocks/:id', 'workspace'],
      ['content/pages', 'workspace'],
      ['content/posts', 'workspace'],
      ['content/posts', 'workspace'],
      ['content/categories', 'workspace'],
      ['content/tags', 'workspace'],
      ['content', 'workspace'],
      ['content/new', 'workspace'],
      ['content/:id', 'workspace'],
      ['settings', 'workspace'],
      ['settings/website', 'form'],
      ['settings/design', 'form'],
      ['settings/legal', 'form'],
      ['settings/form-protection', 'form'],
      ['settings/security', 'form'],
      ['settings/legal/:kind/:locale', 'form'],
      ['modules', 'form'],
      ['users/:id', 'workspace'],
      ['users', 'workspace'],
      ['profile', 'form'],
      ['unavailable', 'reading'],
      ['forbidden', 'reading'],
    ]);
  });

  it('shows the contact service its own homes only: contact requests and the mail outbox (issue 968)', () => {
    expect(tree(FAKE_CONTACT.permissions)).toEqual([
      'admin.nav.dashboard',
      ['admin.moduleNames.contact', ['admin.nav.contact']],
      ['admin.moduleNames.email', ['mail.title']],
    ]);
  });

  it('shows editorial staff content, media, the outbox and the legal texts (SR-07)', () => {
    expect(tree(FAKE_EDITORIAL.permissions)).toEqual([
      'admin.nav.dashboard',
      ['admin.moduleNames.pages', ['admin.nav.pages', 'admin.nav.posts']],
      'admin.moduleNames.media',
      ['admin.moduleNames.newsletter', ['admin.nav.campaigns']],
      ['admin.moduleNames.statistics', ['admin.moduleSettings.overview']],
      ['admin.moduleNames.email', ['mail.title']],
      ['admin.nav.settings', ['admin.settings.area.all', 'admin.settings.area.legal']],
    ]);
    expect(navigation(FAKE_CONTACT.permissions)).not.toContain('admin.settings.area.legal');
  });

  it('shows an administrator every home, the work slot before the foot, as the issue lists them', () => {
    expect(tree(FAKE_ADMIN.permissions)).toEqual([
      'admin.nav.dashboard',
      [
        'admin.moduleNames.pages',
        ['admin.nav.pages', 'admin.nav.posts', 'admin.pages.structureTitle', 'admin.nav.settings'],
      ],
      'admin.moduleNames.media',
      ['admin.moduleNames.contact', ['admin.nav.contact', 'admin.nav.settings']],
      [
        'admin.moduleNames.newsletter',
        [
          'admin.nav.subscribers',
          'admin.nav.newsletterLists',
          'admin.nav.newsletterSegments',
          'admin.nav.campaigns',
          'admin.nav.settings',
        ],
      ],
      ['admin.moduleNames.customers', ['admin.customers.title', 'admin.nav.settings']],
      ['admin.moduleNames.statistics', ['admin.moduleSettings.overview', 'admin.nav.settings']],
      [
        'admin.moduleNames.email',
        ['mail.title', 'admin.nav.mailDeliverability', 'admin.nav.settings'],
      ],
      'admin.nav.users',
      [
        'admin.nav.settings',
        [
          'admin.settings.area.all',
          'admin.settings.area.website',
          'admin.settings.area.design',
          'admin.settings.area.legal',
          'admin.settings.area.protection',
          'admin.settings.area.security',
        ],
      ],
      'admin.nav.modules',
    ]);
  });

  it('shows a home by its entries alone: one settings right opens it without any other (issue 968)', () => {
    expect(tree(['settings.security.read'])).toEqual([
      'admin.nav.dashboard',
      ['admin.moduleNames.statistics', ['admin.nav.settings']],
      // The sending limit moved to E-mail and keeps its right.
      ['admin.moduleNames.email', ['admin.nav.settings']],
      [
        'admin.nav.settings',
        [
          'admin.settings.area.all',
          'admin.settings.area.protection',
          'admin.settings.area.security',
        ],
      ],
    ]);
    expect(tree(['mail.accounts.read'])).toEqual([
      'admin.nav.dashboard',
      ['admin.moduleNames.newsletter', ['admin.nav.settings']],
      ['admin.moduleNames.email', ['admin.nav.mailDeliverability', 'admin.nav.settings']],
    ]);
    expect(tree(['admin.access'])).toEqual(['admin.nav.dashboard']);
  });

  it('have no entry for areas that do not exist yet: news and comments', () => {
    const titles = navigation([
      ...FAKE_ADMIN.permissions,
      'news.read',
      'media.read',
      'comments.read',
    ]);

    expect(titles.filter(title => /news(?!letter)|comment/.test(title))).toEqual([]);
  });

  it.each(['pages', 'blocks'])(
    'restricts the v4 %s list to v4 and uses the existing editor guard for the lazy list',
    async path => {
      const children = routes[0]?.children ?? [];
      const entries = (v4: boolean): string[] =>
        entriesOf(
          navigationOf(
            STARTER_ADMIN_MODULES,
            () => true,
            () => true,
            v4,
          ),
        ).map(entry => entry.href);
      expect(entries(false).includes('/content/' + path)).toBe(path === 'pages');
      expect(entries(true)).toContain('/content/' + path);
      const list = children.find(route => route.path === 'content/' + path);
      expect(list?.loadChildren).toEqual(expect.any(Function));
      const leaf = (await loaded([list ?? {}]))[0]?.children?.find(route => route.path === '');
      expect(leaf?.loadComponent).toEqual(expect.any(Function));
      expect(await leaf?.loadComponent?.()).toBe(
        (await import('@basic/contexts/content/admin/page-list')).AdminPageList,
      );
      expect(list?.canMatch).toEqual(
        children.find(route => route.path === 'content/' + path + '/:id')?.canMatch,
      );
    },
  );

  it('count new contact requests on the requests and failed mails on the outbox', () => {
    expect(
      entriesOf(
        navigationOf(
          STARTER_ADMIN_MODULES,
          () => true,
          () => true,
        ),
      ).flatMap(entry => (entry.badge === undefined ? [] : [[entry.href, entry.badge]])),
    ).toEqual([
      ['/contact/requests', 'contactNew'],
      ['/email/outbox', 'outboxFailed'],
    ]);
  });

  it('open every settings area only with its own read action and no parent right (R-33-20, issue 968)', () => {
    const children = routes[0]?.children ?? [];
    const areas = children.filter(
      route =>
        ((route.path ?? '').startsWith('settings/') ||
          ['modules', 'email/settings'].includes(route.path ?? '')) &&
        pageOf(route) !== undefined,
    );

    expect(areas.map(route => [route.path, pageOf(route)?.permission])).toEqual([
      ['email/settings', 'mail.accounts.read'],
      ['settings/website', 'settings.identity.read'],
      ['settings/design', 'settings.identity.read'],
      ['settings/legal', 'settings.content.read'],
      ['settings/form-protection', 'settings.security.read'],
      ['settings/security', 'settings.security.read'],
      ['settings/legal/:kind/:locale', 'legal.read'],
      ['modules', 'modules.read'],
    ]);
    // every form confirms unsaved changes; the legal list and the module list have no form of their own
    const lists = ['modules'];

    expect(
      areas.every(route => lists.includes(route.path ?? '') || route.canDeactivate?.length === 1),
    ).toBe(true);
    // no settings parent: the right to read one area never depends on another
    expect(pageOf(children.find(route => route.path === 'settings'))?.layout).toBe('workspace');
  });

  it('registers the source-scoped Outbox separately from account maintenance', () => {
    const outbox = routes[0]?.children?.find(item => item.path === 'email/outbox');
    expect(outbox ? pageOf(outbox)?.permission : undefined).toBe('mail.outbox.read');
    expect(outbox?.children?.map(route => route.path)).toEqual(['', ':id']);
    expect(navigation(FAKE_CONTACT.permissions)).toContain('mail.title');
    expect(navigation(FAKE_EDITORIAL.permissions)).toContain('mail.title');
    expect(navigation(['admin.access', 'mail.accounts.read'])).not.toContain('mail.title');
  });

  it('asks before the Users list is left with an open dialog', () => {
    const users = routes[0]?.children?.filter(route =>
      ['users', 'users/:id'].includes(route.path ?? ''),
    );
    expect(users?.map(route => route.canDeactivate?.length)).toEqual([1, 1]);
  });

  it('protects mail account maintenance with its own read permission and confirms unsaved changes', () => {
    const route = routes[0]?.children?.find(item => item.path === 'email/settings');
    expect(route ? pageOf(route)?.permission : undefined).toBe('mail.accounts.read');
    expect(route?.canDeactivate).toHaveLength(1);
    expect(navigation(['admin.access', 'mail.accounts.read'])).not.toContain('mail.title');
  });

  it.each([
    ['contact service', FAKE_CONTACT],
    ['editorial staff', FAKE_EDITORIAL],
  ])('does not load mail account details for %s', async (_, account) => {
    const mail = { get: jest.fn(), save: jest.fn() };
    expect(tree(account.permissions)).toContainEqual(['admin.moduleNames.email', ['mail.title']]);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(account) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
        { provide: MailAccountApi, useValue: mail },
      ],
    });
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/email/settings');

    expect(router.url).toBe('/forbidden');
    expect(mail.get).not.toHaveBeenCalled();
  });

  it.each([
    ['/contact/inbox/7', '/login?returnTo=%2Fcontact%2Frequests%2F7'],
    ['/contact', '/login?returnTo=%2Fcontact%2Frequests'],
    ['/contact/7', '/login?returnTo=%2Fcontact%2Frequests%2F7'],
    ['/contact-requests', '/login?returnTo=%2Fcontact%2Frequests'],
    ['/outbox', '/login?returnTo=%2Femail%2Foutbox'],
    ['/outbox/7', '/login?returnTo=%2Femail%2Foutbox%2F7'],
    ['/users', '/login?returnTo=%2Fusers'],
    ['/structure/categories', '/login?returnTo=%2Fcontent%2Fcategories'],
    ['/structure/tags', '/login?returnTo=%2Fcontent%2Ftags'],
    ['/blog/taxonomies', '/login?returnTo=%2Fcontent%2Fcategories'],
  ])('send an anonymous visitor from %s to %s', async (url, expected) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => throwError(() => new ApiError(401)) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);

    await router.navigateByUrl(url);

    expect(router.url).toBe(expected);
  });

  it('never opens the operator page, nor asks for its data, without operator.read', async () => {
    const operator = { get: jest.fn(), rules: jest.fn(), save: jest.fn() };

    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_CONTACT) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
        { provide: OperatorAdminApi, useValue: operator },
      ],
    });
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/settings/operator');

    expect(router.url).not.toBe('/settings/operator');
    expect(operator.get).not.toHaveBeenCalled();
  });

  it.each([
    ['contact service', FAKE_CONTACT],
    ['editorial staff', FAKE_EDITORIAL],
  ])('give the %s no users entry, page or user list (R-32-34)', async (_, account) => {
    const users = { list: jest.fn() };

    expect(navigation(account.permissions)).not.toContain('admin.nav.users');
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(account) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
        { provide: UsersAdminApi, useValue: users },
      ],
    });
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/users');

    expect(router.url).not.toBe('/users');
    expect(users.list).not.toHaveBeenCalled();
  });

  it.each([
    ['/settings/security', 'settings.security.read'],
    ['/settings', 'settings.security.read'],
  ])(
    'opens a settings area with its own right alone, also from %s (issue 968)',
    async (url, right) => {
      const account = { ...FAKE_ADMIN, permissions: ['admin.access', right] };

      TestBed.configureTestingModule({
        providers: [
          provideRouter(routes),
          { provide: AuthApi, useValue: { me: () => of(account) } },
          { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
          { provide: SettingsAdminApi, useValue: { get: () => NEVER, save: jest.fn() } },
        ],
      });
      const router = TestBed.inject(Router);

      await router.navigateByUrl(url);

      expect(router.url).toBe(url);
    },
  );

  it.each([
    [{ ...FAKE_ADMIN, permissions: ['admin.access'] }, '/forbidden'],
    [
      { ...FAKE_ADMIN, permissions: ['admin.access', 'newsletter.campaigns.read'] },
      '/newsletter/campaigns',
    ],
    [FAKE_CONTACT, '/contact/requests'],
    [
      {
        ...FAKE_ADMIN,
        permissions: ['admin.access', 'contact.read', 'newsletter.subscribers.read'],
      },
      '/contact/requests',
    ],
    [{ ...FAKE_ADMIN, permissions: ['admin.access', 'mail.accounts.read'] }, '/email/delivery'],
    [
      { ...FAKE_ADMIN, permissions: ['admin.access', 'mail.accounts.read', 'mail.outbox.read'] },
      '/email/delivery',
    ],
    [FAKE_EDITORIAL, '/newsletter/campaigns'],
    [{ ...FAKE_ADMIN, permissions: ['admin.access', 'mail.outbox.read'] }, '/email/outbox'],
  ])(
    'opens the first page of the Communication section the account may read (issue 968)',
    async (account, expected) => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter(routes),
          { provide: AuthApi, useValue: { me: () => of(account) } },
          { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
          { provide: ContactRequestsApi, useValue: { list: () => NEVER } },
          { provide: OutboxApi, useValue: { list: () => NEVER } },
        ],
      });
      const router = TestBed.inject(Router);

      await router.navigateByUrl('/communication?q=1#rows');

      expect(router.url).toBe(expected + '?q=1#rows');
    },
  );

  it('sends the bare settings address to the notice page when no area may be read', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_CONTACT) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/settings');

    expect(router.url).toBe('/forbidden');
  });

  it.each([
    ['/operator', '/settings/website#settings-operator', FAKE_CONTACT],
    ['/operator?x=1#top', '/settings/website?x=1#top', FAKE_CONTACT],
    ['/settings/identity#settings-design', '/settings/design#settings-design', FAKE_CONTACT],
    [
      '/settings/security#settings-budgets',
      '/settings/form-protection#settings-budgets',
      FAKE_CONTACT,
    ],
    [
      '/settings/content#settings-cookie-notice',
      '/settings/legal#settings-cookie-notice',
      FAKE_CONTACT,
    ],
    ['/legal', '/settings/legal', FAKE_CONTACT],
    ['/legal/privacy/en', '/settings/legal/privacy/en', FAKE_CONTACT],
    ['/settings/communication', '/email/settings', FAKE_CONTACT],
    ['/settings/operator', '/settings/website#settings-operator', FAKE_EDITORIAL],
    ['/blog/new', '/content/new?kind=post', FAKE_CONTACT],
  ])('moves the old address %s to %s (issue 968)', async (url, expected, account) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(account) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);
    const recognized: string[] = [];

    router.events.subscribe(event => {
      if (event instanceof RoutesRecognized) {
        recognized.push(event.urlAfterRedirects);
      }
    });
    await router.navigateByUrl(url);

    // the redirect led to the new address; the account lacks its right, so nothing loads there
    expect(recognized[0]).toBe(expected);
  });

  it.each([
    '/blog',
    '/blog/new',
    '/blog/p',
    '/pages/contents',
    '/pages/content/new',
    '/pages/content/p',
  ])('refuses %s without blog.read before loading data', async url => {
    const blog = { browse: jest.fn(), get: jest.fn(), categories: jest.fn() };
    const content = { list: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_CONTACT) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
        { provide: BlogAdminApi, useValue: blog },
        { provide: AdminContentApi, useValue: content },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    expect(router.url).toBe('/forbidden');
    expect(blog.browse).not.toHaveBeenCalled();
    expect(blog.get).not.toHaveBeenCalled();
    expect(blog.categories).not.toHaveBeenCalled();
    expect(content.list).not.toHaveBeenCalled();
  });

  it.each([
    '/content/categories',
    '/content/tags',
    '/structure/categories',
    '/structure/tags',
    '/blog/taxonomies',
  ])('refuses %s without blog.read before requesting taxonomy data', async url => {
    const taxonomy = { list: jest.fn(), get: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_CONTACT) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
        { provide: BlogTaxonomyApi, useValue: taxonomy },
      ],
    });

    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);

    expect(router.url).toBe('/forbidden');
    expect(taxonomy.list).not.toHaveBeenCalled();
    expect(taxonomy.get).not.toHaveBeenCalled();
  });

  it('redirects the legacy taxonomy address while preserving its query and fragment', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_EDITORIAL) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/blog/taxonomies?lang=de&search=launch#selection');

    expect(router.url).toBe('/content/categories?lang=de&search=launch#selection');
  });

  it('registers Content and Structure as two areas: content-only access never reaches menu administration (#934)', () => {
    const children = routes[0]?.children ?? [];
    const pages = children.find(route => route.path === 'content/structure');
    const content = children.find(route => route.path === 'content');
    expect(pageOf(pages)?.permission).toBe('navigation.write');
    expect(pageOf(content)?.permission).toBe('blog.read');
    expect(pages?.children?.find(route => route.path === '')?.canDeactivate?.length).toBe(1);
    const reachable = (action: string): string[] =>
      entriesOf(
        navigationOf(
          STARTER_ADMIN_MODULES,
          permission => permission === action,
          () => true,
        ),
      ).map(entry => entry.href);
    expect(reachable('blog.read')).toContain('/content/pages');
    // Taxonomy management belongs to Content; Structure still requires navigation.write.
    expect(reachable('blog.read')).not.toContain('/content/structure');
    expect(children.find(route => route.path === 'navigation')?.redirectTo).toBe('content');
  });

  it('open the user list for an administrator', async () => {
    const users = { list: jest.fn(() => of([])) };

    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
        { provide: UsersAdminApi, useValue: users },
      ],
    });
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/users');

    expect(router.url).toBe('/users');
  });
});

it.each([
  { path: 'pages', kind: 'page', write: true },
  { path: 'blocks', kind: 'content', write: true },
  { path: 'pages', kind: 'page', write: false },
  { path: 'blocks', kind: 'content', write: false },
])(
  'loads the account before deciding creation of $path (write: $write)',
  async ({ path, kind, write }) => {
    const api = {
      me: jest.fn(() =>
        of({
          ...FAKE_ADMIN,
          permissions: [kind + '.read', ...(write ? [kind + '.write'] : [])],
        }),
      ),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthApi, useValue: api },
        { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
      ],
    });
    const route = routes[0]?.children?.find(route => route.path === 'content/' + path + '/new');
    const guard = route?.canMatch?.[1] as CanMatchFn | undefined;
    if (typeof guard !== 'function') throw new Error('Missing creation guard');
    const router = TestBed.inject(Router);
    expect(TestBed.inject(AdminSession).me()).toBeNull();
    const result = await TestBed.runInInjectionContext(() =>
      guard(route ?? {}, [], router.routerState.snapshot.root),
    );
    expect(api.me).toHaveBeenCalledTimes(1);
    expect(result).toEqual(write ? true : router.createUrlTree(['/content', path]));
  },
);

it('lets the frame send a signed-out creation visit to sign-in with the complete return address', async () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter(routes),
      { provide: AuthApi, useValue: { me: () => throwError(() => new ApiError(401)) } },
      { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
    ],
  });
  const route = routes[0]?.children?.find(route => route.path === 'content/pages/new');
  const guard = route?.canMatch?.[1] as CanMatchFn | undefined;
  if (typeof guard !== 'function') throw new Error('Missing creation guard');
  const router = TestBed.inject(Router);
  expect(
    await TestBed.runInInjectionContext(() =>
      guard(route ?? {}, [], router.routerState.snapshot.root),
    ),
  ).toBe(true);
  const signedIn = routes[0]?.canActivate?.[0] as CanActivateFn | undefined;
  if (typeof signedIn !== 'function') throw new Error('Missing frame guard');
  const url = '/content/pages/new?root=nav%3Amain&parentId=selected';
  const destination = await TestBed.runInInjectionContext(() =>
    signedIn(router.routerState.snapshot.root, { root: router.routerState.snapshot.root, url }),
  );
  expect(destination).toEqual(router.createUrlTree(['/login'], { queryParams: { returnTo: url } }));
});

// Issue 2105: the content model is provided once on the frame, so every area asks the address of its server's model.
it.each(['accept', 'refuse', 'error', 'supersede', 'local-action'] as const)(
  'retains a category draft until real Structure navigation succeeds (%s)',
  async outcome => {
    const frame = routes[0];
    const content = frame?.children?.find(route => route.path === 'content');
    const category = content?.children?.find(route => route.path === 'categories');
    const pages = frame?.children?.find(route => route.path === 'content/structure');
    const structure = pages?.children?.[0];
    if (!frame || !content || !category || !pages || !structure)
      throw new Error('Missing production taxonomy or Structure route');
    const failure = new Error('Structure navigation failed');
    const destination = new Subject<boolean>();
    const destinationEntered = new Subject<void>();
    const destinationReady = firstValueFrom(destinationEntered);
    const destinationGuard = jest.fn(() => {
      if (outcome === 'error') throw failure;
      if (outcome === 'supersede' || outcome === 'local-action') {
        destinationEntered.next();
        return destination;
      }
      return outcome === 'accept';
    });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          {
            ...frame,
            loadComponent: undefined,
            component: TaxonomyFrame,
            children: [
              { ...content, children: [category] },
              {
                ...pages,
                canActivate: [destinationGuard],
                children: [
                  { ...structure, loadComponent: undefined, component: TaxonomyDestination },
                ],
              },
            ],
          },
        ]),
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
        { provide: ModuleState, useValue: { active: () => true } },
        {
          provide: AdminSession,
          useValue: {
            me: () => ({ ...FAKE_ADMIN, contentModel: 'v4' }),
            can: (action?: string) =>
              action === undefined ||
              [
                'admin.access',
                'blog.read',
                'blog.write',
                'structure.read',
                'structure.write',
              ].includes(action),
          },
        },
        {
          provide: BlogTaxonomyApi,
          useValue: {
            roots: () => of({ revision: 0, items: [] }),
            list: () => of({ items: [] }),
            page: () =>
              of({ items: [], total: 0, page: 1, pages: 1, pageSize: 20, unusedCount: 0 }),
          },
        },
      ],
    });
    polyfillDialog();
    await TestBed.inject(AdminLanguage).follow('en');
    const harness = await RouterTestingHarness.create('/content/categories');
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/admin/structure/roots').flush({ revision: 0, items: [] });
    await settle(harness.fixture);
    const root = harness.routeNativeElement;
    if (root === null) throw new Error('Missing routed taxonomy');
    root.querySelector<HTMLButtonElement>('.new-term button')?.click();
    await settle(harness.fixture);
    const input = root.querySelector<HTMLInputElement>('.term-form input');
    if (input === null) throw new Error('Missing category draft');
    input.value = 'Retained route draft';
    input.dispatchEvent(new Event('input'));
    await settle(harness.fixture);
    const outlet = harness.routeDebugElement?.query(
      debug => debug.componentInstance instanceof AdminBlogTaxonomy,
    );
    const editor = outlet?.componentInstance as Pick<AdminBlogTaxonomy, 'canLeave'> & {
      openNavigation(): Promise<void>;
    };
    if (!editor) throw new Error('Missing routed taxonomy instance');
    const navigating = editor.openNavigation().catch((error: unknown) => error);
    await settle(harness.fixture);
    const answer = (label: string): void => {
      const dialog = root.querySelector('dialog[open]');
      const button = [...(dialog?.querySelectorAll('button') ?? [])].find(
        item => item.textContent?.trim() === label,
      );
      if (!button) throw new Error('Missing leave confirmation: ' + label);
      button.click();
    };
    answer('Discard changes');
    if (outcome === 'supersede' || outcome === 'local-action') {
      await destinationReady;
      harness.detectChanges();
      expect(destinationGuard).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/content/categories');
      expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
        'Retained route draft',
      );
      // The first confirmation authorizes neither a competing route nor an in-page discard action.
      const competing =
        outcome === 'supersede'
          ? router.navigateByUrl('/content/structure?root=nav%3Afooter')
          : editor.canLeave();
      await renderFrame();
      harness.detectChanges();
      answer('Keep editing');
      expect(await competing).toBe(false);
      expect(router.url).toBe('/content/categories');
      expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
        'Retained route draft',
      );
      destination.next(false);
      destination.complete();
    }
    expect(await navigating).toBe(outcome === 'error' ? failure : undefined);
    await settle(harness.fixture);
    expect(destinationGuard).toHaveBeenCalledTimes(1);
    if (outcome === 'accept') {
      expect(router.url).toBe('/content/structure');
      expect(root.textContent).toContain('Structure destination');
    } else {
      expect(router.url).toBe('/content/categories');
      expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
        'Retained route draft',
      );
      // A refused/failed attempt must not authorize the next departure or mark the draft as clean.
      const leaving = editor.canLeave();
      await settle(harness.fixture);
      answer('Keep editing');
      expect(await leaving).toBe(false);
      expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
        'Retained route draft',
      );
    }
    http.verify();
  },
);

it.each([
  ['content', 'v4', '/api/admin/structure/roots'],
  ['content', 'v3', '/api/admin/navigation/roots'],
  ['content/structure', 'v4', '/api/admin/structure/roots'],
  ['content/structure', 'v3', '/api/admin/navigation/roots'],
] as const)(
  'asks the navigation roots of the %s area under content model %s',
  async (area, model, address) => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
        {
          provide: BlogTaxonomyApi,
          useValue: {
            roots: () => of({ revision: 0, items: [] }),
            list: () => of({ items: [] }),
            page: () =>
              of({ items: [], total: 0, page: 1, pages: 1, pageSize: 20, unusedCount: 0 }),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              data: { taxonomyKind: 'categories' },
              queryParamMap: convertToParamMap({}),
            },
            queryParamMap: of(convertToParamMap({})),
          },
        },
        {
          provide: AdminSession,
          useValue: {
            me: () => ({ contentModel: model === 'v4' ? 'v4' : undefined }),
            can: (action: string) =>
              ['blog.read', model === 'v4' ? 'structure.read' : 'navigation.write'].includes(
                action,
              ),
          },
        },
      ],
    });
    const frame = routes[0];
    const areaRoute = frame?.children?.find(route => route.path === area);
    const frameInjector = createEnvironmentInjector(
      frame?.providers ?? [],
      TestBed.inject(EnvironmentInjector),
    );
    const areaInjector = createEnvironmentInjector(areaRoute?.providers ?? [], frameInjector);

    await TestBed.inject(AdminLanguage).follow('en');
    polyfillDialog();
    const app = TestBed.inject(ApplicationRef);
    const category =
      area === 'content'
        ? createComponent(AdminBlogTaxonomy, { environmentInjector: areaInjector })
        : null;
    const http = TestBed.inject(HttpTestingController);
    try {
      if (category !== null) {
        app.attachView(category.hostView);
        app.tick();
      } else {
        areaInjector.get(AdminNavigationApi).roots().subscribe();
      }
      const catalog = {
        revision: 1,
        items: [
          {
            key: 'nav:main',
            purpose: 'navigation',
            labels: { en: 'Header' },
            sortOrder: 0,
            reserved: true,
          },
        ],
      };
      http.expectOne(address).flush(catalog);
      if (category !== null) {
        await app.whenStable();
        app.tick();
        expect(
          (category.location.nativeElement as HTMLElement).querySelector('bx-accordion-item select')
            ?.textContent,
        ).toContain('Header');

        // The placement dialog in this area's editor must inherit exactly the same API instance.
        const placement = createComponent(ContentPlacements, { environmentInjector: areaInjector });
        try {
          expect(placement.injector.get(AdminNavigationApi)).toBe(
            category.injector.get(AdminNavigationApi),
          );
          app.attachView(placement.hostView);
          (placement.instance as unknown as { open: () => void }).open();
          app.tick();
          http.expectOne(address).flush(catalog);
          http.expectOne(model === 'v4' ? '/api/admin/structure' : '/api/admin/pages').flush({
            revision: 1,
            items: [],
            categories: [],
            preview: [],
          });
          await app.whenStable();
          app.tick();
          expect(
            (placement.location.nativeElement as HTMLElement).querySelector('dialog select')
              ?.textContent,
          ).toContain('Header');
        } finally {
          placement.destroy();
        }
      }
      http.verify();
    } finally {
      category?.destroy();
      areaInjector.destroy();
      frameInjector.destroy();
    }
  },
);

it('resolves every starter setup link to the last entry of its guarded home', () => {
  const children = routes[0]?.children ?? [];
  for (const id of ['blog', 'comments', 'contact', 'customers', 'newsletter', 'statistics']) {
    const target = moduleSettings(children, id);
    const entry = STARTER_ADMIN_MODULES.find(
      home => home.id === (id === 'blog' ? 'content' : id),
    )?.entries?.at(-1);
    expect(entry).toMatchObject({ module: id, settings: true });
    expect(target).toMatchObject({ href: entry?.route, permission: entry?.permission });
    expect(pageOf(children.find(route => '/' + route.path === target?.href) ?? {})).toMatchObject({
      module: id,
    });
  }
});
