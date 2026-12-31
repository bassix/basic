import { Component, PLATFORM_ID, RESPONSE_INIT, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  NavigationStart,
  provideRouter,
  Router,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  ApiClient,
  ApiError,
  ManagedPagesApi,
  type ManagedPublicPage,
  PublicModuleState,
  SessionApi,
  SiteApi,
  type SitePublic,
} from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { Picture } from '@basic/components';
import { AccountDetails } from '@basic/contexts/accounts/shared';
import { ManagedPage } from '@basic/contexts/blog/public';
import { LEGACY_ACCOUNT_ROOTS, localizedPages, pageSegments, SUPPORTED_LOCALES } from '@basic/i18n';
import { TRANSLOCO_LOADER } from '@jsverse/transloco';
import { pageRoutes } from '@project/pages';
import { type Observable, of, throwError } from 'rxjs';

import { AccountData } from '../../../../libs/core/contexts/customers/public/account-data/account-data';
import { AccountSecurity } from '../../../../libs/core/contexts/customers/public/account-security/account-security';
import { Addresses } from '../../../../libs/core/contexts/customers/public/addresses/addresses';
import { CustomerEmailConfirm } from '../../../../libs/core/contexts/customers/public/customer-email-confirm/customer-email-confirm';
import { CustomerForgotPassword } from '../../../../libs/core/contexts/customers/public/customer-forgot-password/customer-forgot-password';
import { CustomerRegister } from '../../../../libs/core/contexts/customers/public/customer-register/customer-register';
import { CustomerSetPassword } from '../../../../libs/core/contexts/customers/public/customer-set-password/customer-set-password';
import { CustomerSignIn } from '../../../../libs/core/contexts/customers/public/customer-sign-in/customer-sign-in';
import { AccountState } from '../../../../libs/core/templates/public-shell/account-state';
import { provideCoreTexts } from '../../../../libs/core/testing/texts';

import { routes } from './app.routes';
import { BundledTranslationLoader } from './i18n/translation-loader';
import { PublicLayout } from './layout/public-layout';

const SITE: SitePublic = {
  siteName: 'Starter',
  defaultLocale: 'en',
  locales: SUPPORTED_LOCALES,
  theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
  legal: { templateNotice: false },
};
const TASKS = [
  ['', AccountDetails],
  ['details', AccountDetails],
  ['email', AccountDetails],
  ['password', AccountDetails],
  ['security', AccountSecurity],
  ['profile', AccountDetails],
  ['privacy', AccountData],
  ['data', AccountData],
  ['confirm-email', CustomerEmailConfirm],
  ['sign-in', CustomerSignIn],
  ['register', CustomerRegister],
  ['confirm', CustomerSetPassword],
  ['forgot', CustomerForgotPassword],
  ['reset', CustomerSetPassword],
  ['invite', CustomerSetPassword],
] as const;

function configure(site: Observable<SitePublic>): {
  router: Router;
  response: ResponseInit;
  active: jest.SpyInstance;
  session: jest.Mock;
  read: jest.Mock<Observable<never>, [string]>;
  write: jest.Mock<Observable<never>, [string]>;
} {
  const response: ResponseInit = {};
  const read = jest.fn<Observable<never>, [string]>(() => throwError(() => new ApiError(503)));
  const write = jest.fn<Observable<never>, [string]>(() => throwError(() => new ApiError(503)));
  const session = jest.fn(() => {
    throw new Error('Public route recognition must not ask for a session');
  });
  TestBed.configureTestingModule({
    providers: [
      provideRouter(routes),
      provideCoreTexts(),
      { provide: TRANSLOCO_LOADER, useClass: BundledTranslationLoader },
      { provide: PLATFORM_ID, useValue: 'server' },
      { provide: RESPONSE_INIT, useValue: response },
      { provide: SiteApi, useValue: { get: () => site } },
      { provide: ApiClient, useValue: { get: read, post: write } },
      { provide: SessionApi, useValue: { get: session, me: session } },
      {
        provide: ManagedPagesApi,
        useValue: {
          resolve: (locale: string, path: string) =>
            of({
              id: path,
              kind: path === 'blog' ? 'listing' : 'page',
              name: path,
              locale,
              path,
              href: '/' + locale + '/' + path,
              content: null,
              alternates: [],
              items: [],
              total: 0,
              page: 1,
              pages: 1,
            } as unknown as ManagedPublicPage),
        },
      },
    ],
  });
  return {
    router: TestBed.inject(Router),
    response,
    active: jest.spyOn(TestBed.inject(PublicModuleState), 'publicState'),
    session,
    read,
    write,
  };
}

function branch(router: Router): ActivatedRouteSnapshot[] {
  const result = [];
  let route: ActivatedRouteSnapshot | null = router.routerState.snapshot.root;
  while (route !== null) {
    result.push(route);
    route = route.firstChild;
  }
  return result;
}

async function projectStartPage(): Promise<unknown> {
  const home = pageRoutes.find(route => route.path === '' && route.canMatch === undefined);
  if (typeof home?.loadComponent !== 'function')
    throw new Error('The project home route must provide its start page');
  return home.loadComponent();
}

@Component({
  imports: [Picture],
  selector: 'bx-foreign-start',
  template: '<h1>A project home page</h1><bx-picture key="home-hero" [priority]="true" />',
})
class ForeignStartPage {}

// These cases cover the routing of a build-out (its own start page, the managed home Page): a build-out has the
// starter presentation switched off, which `bin/starter-init.sh` writes into `libs/project/site.ts`.
jest.mock('@project/site', () => ({
  ...jest.requireActual<object>('@project/site'),
  STARTER_PRESENTATION: false,
}));

it.each(SUPPORTED_LOCALES)(
  'replaces every old %s root once in the running router',
  async locale => {
    const { router } = configure(of({ ...SITE, modules: ['customers'] }));
    const starts: string[] = [];
    const subscription = router.events.subscribe(event => {
      if (event instanceof NavigationStart) starts.push(event.url);
    });
    const query = '?token=a%2Bb%2Fc%3D&x=1&x=2';
    for (const page of localizedPages().filter(id => id.split('/')[0] === 'account')) {
      const [root, ...task] = pageSegments(page, locale);
      const old = ['', locale, LEGACY_ACCOUNT_ROOTS[locale], ...task].join('/') + query;
      const target = ['', locale, root, ...task].join('/') + query;
      starts.length = 0;
      await router.navigateByUrl(old);
      expect(starts.slice(0, 2)).toEqual([old, target]);
      expect(starts.filter(url => url === target)).toHaveLength(1);
      expect(router.url).not.toContain(LEGACY_ACCOUNT_ROOTS[locale]);
    }
    subscription.unsubscribe();
  },
);

it.each([503, 504])(
  'marks the guarded addresses section 503 with Retry-After and no-store when site settings fail with %s',
  async status => {
    const { router, response, active, session } = configure(throwError(() => new ApiError(status)));
    for (const locale of SUPPORTED_LOCALES) {
      delete response.status;
      delete response.headers;
      await router.navigateByUrl(
        '/' + locale + '/' + pageSegments('account/addresses', locale).join('/'),
      );
      const matched = branch(router);
      expect(matched.at(-1)?.component).toBe(Addresses);
      expect(matched.some(route => route.data['section'] === 'addresses')).toBe(true);
      expect(response.status).toBe(503);
      const headers = new Headers(response.headers);
      expect(headers.get('Retry-After')).toBe('5');
      expect(headers.get('Cache-Control')).toBe('no-store');
    }
    expect(active).toHaveBeenCalledWith('customers');
    expect(session).not.toHaveBeenCalled();
  },
);

it('marks the guarded addresses section 404 when site settings omit Customers', async () => {
  const { router, response, active, session } = configure(of({ ...SITE, modules: [] }));
  for (const locale of SUPPORTED_LOCALES) {
    delete response.status;
    delete response.headers;
    await router.navigateByUrl(
      '/' + locale + '/' + pageSegments('account/addresses', locale).join('/'),
    );
    const matched = branch(router);
    expect(matched.at(-1)?.component).not.toBe(Addresses);
    expect(matched.some(route => route.component === Addresses)).toBe(false);
    expect(response.status).toBe(404);
    const headers = new Headers(response.headers);
    expect(headers.get('Retry-After')).toBeNull();
  }
  expect(active).toHaveBeenCalledWith('customers');
  expect(session).not.toHaveBeenCalled();
});

describe.each(['project', 'foreign'] as const)('customer paths with the %s start page', start => {
  beforeEach(() => {
    if (start !== 'foreign') return;
    const home = pageRoutes.find(route => route.path === '' && route.canMatch === undefined);
    if (home === undefined) throw new Error('The project home route is missing');
    jest.spyOn(home, 'loadComponent').mockResolvedValue(ForeignStartPage);
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([undefined, 'open', 'invitation', 'off'] as const)(
    'keeps home, managed pages and blog in the standard frame with policy %s',
    async registration => {
      const { router, response, active, session } = configure(
        of(
          registration === undefined
            ? SITE
            : { ...SITE, modules: ['customers'], account: { headerLink: true, registration } },
        ),
      );
      for (const [path, component] of [
        ['/en', await projectStartPage()],
        ['/en/guide', ManagedPage],
        ['/en/blog', ManagedPage],
      ] as const) {
        delete response.status;
        await router.navigateByUrl(path);
        const matched = branch(router);
        expect(matched[1]?.component).toBe(PublicLayout);
        expect(matched.at(-1)?.component).toBe(component);
        expect(matched.some(route => route.data['frame'] === 'focused')).toBe(false);
        expect(response.status ?? 200).toBe(200);
      }
      expect(active).not.toHaveBeenCalled();
      expect(session).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 'open', 'invitation', 'off'] as const)(
    'matches only active account tasks with policy %s in every language',
    async registration => {
      const { router, response, session } = configure(
        of(
          registration === undefined
            ? SITE
            : { ...SITE, modules: ['customers'], account: { headerLink: true, registration } },
        ),
      );
      for (const locale of SUPPORTED_LOCALES) {
        for (const [task, component] of TASKS) {
          delete response.status;
          await router.navigateByUrl(
            '/' +
              locale +
              '/' +
              pageSegments('account' + (task ? '/' + task : ''), locale).join('/'),
          );
          const matched = branch(router);
          expect(matched.at(-1)?.component).toBe(component);
          expect(matched.some(route => route.data['frame'] === 'focused')).toBe(
            ![
              '',
              'profile',
              'security',
              'privacy',
              'details',
              'email',
              'password',
              'data',
            ].includes(task),
          );
          expect(response.status ?? 200).toBe(200);
          if (task === '')
            expect(router.url).toBe(
              '/' + locale + '/' + pageSegments('account/profile', locale).join('/'),
            );
        }
      }
      expect(session).not.toHaveBeenCalled();
    },
  );

  it.each([503, 504])('lets the existing home resolver report API failure %s', async status => {
    const { router, response, active, session } = configure(throwError(() => new ApiError(status)));
    await router.navigateByUrl('/en');
    const matched = branch(router);
    expect(matched.at(-1)?.component).toBe(ManagedPage);
    expect(matched.at(-1)?.data['page']).toMatchObject({ status: 503, data: null });
    expect(matched.some(route => route.data['frame'] === 'focused')).toBe(false);
    expect(response.status).toBe(503);
    expect(active).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
  });

  it('does not read account policy while matching an ordinary page', async () => {
    const site = { ...SITE };
    Object.defineProperty(site, 'account', {
      get: () => {
        throw new Error('Non-account routes must not read account policy');
      },
    });
    const { router, active, session } = configure(of(site));
    await router.navigateByUrl('/en');
    expect(branch(router).at(-1)?.component).toBe(await projectStartPage());
    expect(active).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
  });

  it('routes an account root directly to the profile', async () => {
    const { router } = configure(of({ ...SITE, modules: ['customers'] }));
    const account = TestBed.inject(AccountState);
    account.adopt(
      { ...FAKE_ADMIN, profiles: ['ROLE_CUSTOMER'], permissions: ['account.access'] },
      account.generation(),
    );
    await router.navigateByUrl('/pl/' + pageSegments('account', 'pl').join('/'));
    expect(router.url).toBe('/pl/konto/profil');
  });

  it.each(['confirm', 'reset', 'confirm-email'])(
    '%s renders no link secret in server HTML, transfer state or language links',
    async task => {
      const runtime = globalThis as { ngServerMode?: boolean };
      const previous = runtime.ngServerMode;
      runtime.ngServerMode = true;
      try {
        configure(
          of({
            ...SITE,
            modules: ['customers'],
            account: { headerLink: true, registration: 'open' },
          }),
        );
        const canary = 'link-secret-canary-1925';
        const harness = await RouterTestingHarness.create(
          '/en/' +
            pageSegments('account/' + task, 'en').join('/') +
            '?token=' +
            canary +
            '&other=kept',
        );
        const root = harness.fixture.nativeElement as HTMLElement;
        expect(root.querySelector('bx-auth-shell')).not.toBeNull();
        expect(root.innerHTML).not.toContain(canary);
        expect(TestBed.inject(TransferState).toJson()).not.toContain(canary);
        const links = root.querySelectorAll<HTMLAnchorElement>('bx-language-menu a[hreflang]');
        expect(links).toHaveLength(SUPPORTED_LOCALES.length);
        for (const link of links) {
          expect(link.href).not.toContain('token=');
          expect(link.href).toContain('other=kept');
        }
      } finally {
        runtime.ngServerMode = previous;
      }
    },
  );

  it('renders the home heading and standard header, then only focuses active account tasks on the server', async () => {
    const runtime = globalThis as { ngServerMode?: boolean };
    const previous = runtime.ngServerMode;
    runtime.ngServerMode = true;
    try {
      const { session, read, write } = configure(
        of({
          ...SITE,
          modules: ['customers'],
          account: { headerLink: true, registration: 'open' },
        }),
      );
      const harness = await RouterTestingHarness.create('/en');
      const root = harness.fixture.nativeElement as HTMLElement;
      expect(root.querySelector('main h1')).not.toBeNull();
      expect(root.querySelector('bx-public-header bx-account-entry')).not.toBeNull();
      for (const [task] of TASKS) {
        await harness.navigateByUrl(
          '/en/' +
            pageSegments('account' + (task ? '/' + task : ''), 'en').join('/') +
            '?token=synthetic',
        );
        const focused = ![
          '',
          'profile',
          'security',
          'privacy',
          'details',
          'email',
          'password',
          'data',
        ].includes(task);
        expect(root.querySelector('bx-auth-shell h1') !== null).toBe(focused);
        expect(root.querySelector('bx-public-header bx-account-entry') === null).toBe(focused);
        if (focused) expect(root.querySelector('bx-public-header nav')).toBeNull();
      }
      await harness.navigateByUrl('/en');
      expect(root.querySelector('main h1')).not.toBeNull();
      expect(root.querySelector('bx-public-header bx-account-entry')).not.toBeNull();
      expect(session).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      const accountReads = read.mock.calls
        .map(call => call[0])
        .filter(path => /^\/api\/(?:session|me|account|forms|password)(?:[/?]|$)/.test(path));
      expect(accountReads).toEqual([]);
    } finally {
      runtime.ngServerMode = previous;
    }
  });

  it('renders the Polish sign-in link on a standard 503 page when the API is unavailable', async () => {
    const runtime = globalThis as { ngServerMode?: boolean };
    const previous = runtime.ngServerMode;
    runtime.ngServerMode = true;
    try {
      const { session, response } = configure(throwError(() => new ApiError(503)));
      const harness = await RouterTestingHarness.create('/pl');
      const root = harness.fixture.nativeElement as HTMLElement;
      expect(response.status).toBe(503);
      expect(root.querySelector('bx-public-header bx-account-entry a')?.getAttribute('href')).toBe(
        '/pl/login',
      );
      expect(session).not.toHaveBeenCalled();
    } finally {
      runtime.ngServerMode = previous;
    }
  });
});
