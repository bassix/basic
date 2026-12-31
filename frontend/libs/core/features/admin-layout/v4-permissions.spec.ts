import { Location } from '@angular/common';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { type AdminMe, AuthApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { of } from 'rxjs';

import { adminPermitted, adminSignedIn } from './admin-guards';
import { STARTER_ADMIN_MODULES } from './admin-modules';
import { adminPage, entriesOf, navigationOf, pageOf } from './admin-page';

@Component({ selector: 'bx-test-v4-frame', imports: [RouterOutlet], template: '<router-outlet />' })
class Frame {}

@Component({ selector: 'bx-test-v4-forbidden', template: 'No access' })
class Forbidden {}

/** Construction is the protected read; refused navigation must not fetch its lazy component or its data. */
@Component({ selector: 'bx-test-v4-structure', template: 'Structure' })
class Structure {
  constructor() {
    inject(HttpClient).get('/api/admin/structure').subscribe();
  }
}

const loadStructure = jest.fn(() => Promise.resolve(Structure));
const structure = {
  path: 'content/structure',
  data: adminPage({
    title: 'admin.pages.structureTitle',
    layout: 'workspace',
    permission: 'navigation.write',
    permissionV4: 'structure.read',
  }),
};
function routes(): Routes {
  return [
    {
      path: '',
      component: Frame,
      canActivate: [adminSignedIn],
      canActivateChild: [adminPermitted],
      children: [
        { ...structure, children: [{ path: '', loadComponent: loadStructure }] },
        { path: 'forbidden', component: Forbidden },
      ],
    },
  ];
}

let http: HttpTestingController | null = null;

async function open(account: AdminMe): Promise<RouterTestingHarness> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter(routes()),
      { provide: AuthApi, useValue: { me: () => of(account) } },
      { provide: AdminLanguage, useValue: { followAccount: () => Promise.resolve() } },
    ],
  });
  http = TestBed.inject(HttpTestingController);
  return RouterTestingHarness.create('/content/structure');
}

const v4 = (account: AdminMe, permissions: readonly string[]): AdminMe => ({
  ...account,
  contentModel: 'v4',
  permissions: ['admin.access', ...permissions],
});
const hrefs = (account: AdminMe): string[] =>
  entriesOf(
    navigationOf(
      STARTER_ADMIN_MODULES,
      permission => permission === undefined || account.permissions.includes(permission),
      undefined,
      account.contentModel === 'v4',
    ),
  )
    .map(entry => entry.href)
    .filter(href => href === '/content/structure');

beforeEach(() => {
  loadStructure.mockClear();
  http = null;
});
afterEach(() => {
  http?.verify();
});

it('registers separate neutral and legacy Structure actions and filters navigation by the current model', () => {
  expect(pageOf(structure)).toMatchObject({
    permission: 'navigation.write',
    permissionV4: 'structure.read',
  });
  expect(hrefs(v4(FAKE_ADMIN, ['structure.read']))).toEqual(['/content/structure']);
  expect(hrefs(v4(FAKE_EDITORIAL, ['structure.read']))).toEqual(['/content/structure']);
  expect(hrefs(v4(FAKE_CONTACT, []))).toEqual([]);
  expect(hrefs(v4(FAKE_CONTACT, ['navigation.write']))).toEqual([]);
  expect(hrefs({ ...FAKE_ADMIN, permissions: ['admin.access', 'navigation.write'] })).toEqual([
    '/content/structure',
  ]);
  expect(hrefs({ ...FAKE_EDITORIAL, permissions: ['admin.access', 'structure.read'] })).toEqual([]);
});

it.each([FAKE_ADMIN, FAKE_EDITORIAL])(
  'opens v4 read-only Structure for $displayName using the neutral grant',
  async account => {
    const harness = await open(v4(account, ['structure.read']));
    expect(harness.routeNativeElement?.textContent).toBe('Structure');
    expect(TestBed.inject(Router).url).toBe('/content/structure');
    expect(loadStructure).toHaveBeenCalledTimes(1);
    TestBed.inject(HttpTestingController).expectOne('/api/admin/structure').flush({ items: [] });
  },
);

it('refuses v4 contact and legacy-only grants before loading the screen or making its read', async () => {
  const harness = await open(v4(FAKE_CONTACT, []));
  const router = TestBed.inject(Router);
  expect(harness.routeNativeElement?.textContent).toBe('No access');
  expect(TestBed.inject(Location).path()).toBe('/content/structure');
  expect(loadStructure).not.toHaveBeenCalled();
  TestBed.inject(HttpTestingController).expectNone('/api/admin/structure');
  await TestBed.inject(AdminSession).update(v4(FAKE_CONTACT, ['navigation.write']));
  await router.navigateByUrl('/content/structure');
  expect(router.url).toBe('/forbidden');
  expect(loadStructure).not.toHaveBeenCalled();
  TestBed.inject(HttpTestingController).expectNone('/api/admin/structure');
});

it('keeps the v3 navigation.write guard even when a neutral read grant is present', async () => {
  await open({ ...FAKE_EDITORIAL, permissions: ['admin.access', 'structure.read'] });
  expect(TestBed.inject(Router).url).toBe('/forbidden');
  expect(loadStructure).not.toHaveBeenCalled();
  TestBed.inject(HttpTestingController).expectNone('/api/admin/structure');
  await TestBed.inject(AdminSession).update({
    ...FAKE_ADMIN,
    permissions: ['admin.access', 'navigation.write'],
  });
  await TestBed.inject(Router).navigateByUrl('/content/structure');
  expect(TestBed.inject(Router).url).toBe('/content/structure');
  expect(loadStructure).toHaveBeenCalledTimes(1);
  TestBed.inject(HttpTestingController).expectOne('/api/admin/structure').flush({ items: [] });
});
