import { DOCUMENT, Location } from '@angular/common';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { type AdminMe, ApiError, AuthApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_CONTACT } from '@basic/api/fake';
import { AdminLanguage } from '@basic/features/admin-language';
import { of, throwError } from 'rxjs';

import { AdminSession, guestOnly } from '../../contexts/accounts/admin/auth';

import { adminPermitted, adminSignedIn } from './admin-guards';
import { adminPage } from './admin-page';

@Component({ imports: [RouterOutlet], selector: 'bx-test-frame', template: '<router-outlet />' })
class Frame {}

@Component({ selector: 'bx-test-login', template: 'login' })
class Login {}

@Component({ selector: 'bx-test-forbidden', template: 'no access' })
class Forbidden {}

/** A page that loads its data as soon as it is created, like every admin page. */
@Component({ selector: 'bx-test-users', template: 'users' })
class Users {
  constructor() {
    inject(HttpClient).get('/api/admin/users').subscribe();
  }
}

const ROUTES: Routes = [
  {
    path: '',
    component: Frame,
    canActivate: [adminSignedIn],
    canActivateChild: [adminPermitted],
    children: [
      { path: '', component: Forbidden, pathMatch: 'full' },
      {
        path: 'contact-requests',
        data: adminPage({
          title: 'admin.nav.contact',
          layout: 'workspace',
          permission: 'contact.read',
          module: 'contact',
        }),
        children: [{ path: ':id', component: Users }],
      },
      {
        path: 'campaigns',
        component: Users,
        data: adminPage({
          title: 'admin.nav.campaigns',
          layout: 'workspace',
          permission: 'newsletter.campaigns.read',
          module: 'newsletter',
        }),
      },
      {
        path: 'comments',
        data: adminPage({
          title: 'admin.comments.title',
          layout: 'workspace',
          permission: 'comments.read',
          module: 'comments',
          contentModel: 'v4',
        }),
        children: [{ path: ':id', component: Users }],
      },
      {
        path: 'newsletter',
        data: adminPage({
          title: 'admin.nav.newsletter',
          layout: 'workspace',
          permission: 'newsletter.subscribers.read',
          module: 'newsletter',
        }),
        children: [{ path: ':id', component: Users }],
      },
      {
        path: 'users',
        component: Users,
        data: adminPage({
          title: 'admin.nav.users',
          layout: 'workspace',
          permission: 'users.read',
        }),
      },
      { path: 'forbidden', component: Forbidden },
      { path: 'unavailable', component: Forbidden },
    ],
  },
  { path: 'login', component: Login },
];

async function open(url: string, account: AdminMe | null): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter(ROUTES),
      {
        provide: AdminLanguage,
        useValue: { follow: () => Promise.resolve(), followAccount: () => Promise.resolve() },
      },
      {
        provide: AuthApi,
        useValue: {
          me: () => (account === null ? throwError(() => new ApiError(401)) : of(account)),
        },
      },
    ],
  });
  const harness = await RouterTestingHarness.create(url);

  return harness.routeNativeElement ?? (harness.fixture.nativeElement as HTMLElement);
}

describe('admin guards', () => {
  it.each([
    ['/', false],
    ['/login', true],
    ['/users/7', false],
  ] as const)(
    'allows customer entry to /admin%s only for staff sign-in: %s',
    async (url, allowed) => {
      const replace = jest.fn();
      const account = { ...FAKE_ADMIN, profiles: ['ROLE_CUSTOMER'], permissions: ['me.read'] };
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          { provide: AdminSession, useValue: { me: () => account } },
          { provide: AdminLanguage, useValue: { website: () => '/pl' } },
          { provide: DOCUMENT, useValue: { defaultView: { location: { replace } } } },
        ],
      });
      const guard = url === '/login' ? guestOnly : adminSignedIn;
      const result = await TestBed.runInInjectionContext(() =>
        guard({} as never, { url } as never),
      );

      expect(result).toBe(allowed);
      if (allowed) expect(replace).not.toHaveBeenCalled();
      else expect(replace).toHaveBeenCalledWith('/pl');
    },
  );

  it.each([
    ['/contact-requests/7', 'contact.read', 'contact.delete'],
    ['/newsletter/7', 'newsletter.subscribers.read', 'newsletter.erase'],
  ])('opens %s for data-protection duties while the module is off', async (url, read, erase) => {
    const page = await open(url, {
      ...FAKE_ADMIN,
      modules: [],
      permissions: ['admin.access', read, erase],
    });

    expect(page.textContent).toBe('users');
    expect(TestBed.inject(Router).url).toBe(url);
    TestBed.inject(HttpTestingController).expectOne('/api/admin/users');
  });

  it('keeps an old module address unavailable without the data-protection permission', async () => {
    await open('/contact-requests/7', {
      ...FAKE_ADMIN,
      modules: [],
      permissions: ['admin.access', 'contact.read'],
    });

    expect(TestBed.inject(Router).url).toBe('/unavailable?module=contact');
    expect(TestBed.inject(Location).path()).toBe('/contact-requests/7');
    TestBed.inject(HttpTestingController).expectNone('/api/admin/users');
  });

  it('blocks v3 comment pages before they request data despite retained grants', async () => {
    await open('/comments/7', {
      ...FAKE_ADMIN,
      contentModel: undefined,
      modules: [],
      permissions: ['admin.access', 'comments.read'],
    });
    expect(TestBed.inject(Router).url).toBe('/unavailable?module=comments');
    TestBed.inject(HttpTestingController).expectNone('/api/admin/users');
  });

  it('keeps retained v4 comments readable while off without granting moderation', async () => {
    const page = await open('/comments/7', {
      ...FAKE_ADMIN,
      contentModel: 'v4',
      modules: [],
      permissions: ['admin.access', 'comments.read'],
    });
    expect(page.textContent).toBe('users');
    expect(TestBed.inject(Router).url).toBe('/comments/7');
    TestBed.inject(HttpTestingController).expectOne('/api/admin/users');
  });

  it('does not bypass an inactive module when the privacy officer lacks its read permission', async () => {
    await open('/contact-requests/7', {
      ...FAKE_ADMIN,
      modules: [],
      permissions: ['admin.access', 'contact.delete'],
    });

    expect(TestBed.inject(Router).url).toBe('/unavailable?module=contact');
    TestBed.inject(HttpTestingController).expectNone('/api/admin/users');
  });

  it.each([
    { permissions: FAKE_ADMIN.permissions },
    { permissions: ['admin.access', 'newsletter.erase'] },
  ])(
    'keeps ordinary newsletter pages unavailable even with the data-protection permission',
    async ({ permissions }) => {
      await open('/campaigns', { ...FAKE_ADMIN, modules: [], permissions });

      expect(TestBed.inject(Router).url).toBe('/unavailable?module=newsletter');
      TestBed.inject(HttpTestingController).expectNone('/api/admin/users');
    },
  );

  it('send an anonymous visitor to the sign-in page with the requested page as returnTo', async () => {
    await open('/contact-requests/7', null);

    expect(TestBed.inject(Router).url).toBe('/login?returnTo=%2Fcontact-requests%2F7');
  });

  it('refuses an authenticated account without admin entry permission', async () => {
    await open('/users', { ...FAKE_ADMIN, permissions: ['me.read'] });

    expect(TestBed.inject(Router).url).toBe('/login?returnTo=%2Fusers');
    TestBed.inject(HttpTestingController).expectNone('/api/admin/users');
  });

  it('open a page whose action the account holds, which then loads its data', async () => {
    const page = await open('/users', FAKE_ADMIN);

    expect(page.textContent).toBe('users');
    TestBed.inject(HttpTestingController).expectOne('/api/admin/users');
  });

  it('show the notice under the same address and never create the page or send its request', async () => {
    const page = await open('/users', FAKE_CONTACT);

    expect(page.textContent).toBe('no access');
    expect(TestBed.inject(Location).path()).toBe('/users');
    TestBed.inject(HttpTestingController).expectNone('/api/admin/users');
  });

  it('check the action of every route above the page as well', async () => {
    const page = await open('/contact-requests/7', {
      ...FAKE_ADMIN,
      permissions: ['admin.access', 'users.read'],
    });

    expect(page.textContent).toBe('no access');
    TestBed.inject(HttpTestingController).expectNone('/api/admin/users');
  });
});
