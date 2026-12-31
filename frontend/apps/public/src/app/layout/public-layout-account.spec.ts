import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthApi, NavigationApi } from '@basic/api';
import { LegalLinks } from '@basic/templates';
import { of } from 'rxjs';

import { customerAccountRoutes } from '../../../../../libs/core/contexts/customers/module';
import {
  configureAccount,
  openAccount,
} from '../../../../../libs/core/contexts/customers/public/account-testing';
import { find } from '../../../../../libs/core/testing/dom';

import { PublicLayout } from './public-layout';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<h1>Website</h1>',
})
class WebsiteFixture {}

afterEach(() => document.body.replaceChildren());

it('signs out to the focused sign-in page and restores the entry through its website link', async () => {
  const { auth, sessions } = configureAccount();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: NavigationApi,
        useValue: { get: () => of({ initialized: true, items: [], footer: [] }) },
      },
      { provide: LegalLinks, useValue: { links: signal([]) } },
    ],
  });
  const router = TestBed.inject(Router);
  router.resetConfig([
    {
      path: ':lang',
      component: PublicLayout,
      children: [
        ...customerAccountRoutes.map(route => ({
          ...route,
          providers: [{ provide: AuthApi, useValue: auth }],
        })),
        { path: '', component: WebsiteFixture },
      ],
    },
  ]);
  const { root, quiet } = await openAccount();
  const header = find(root, 'bx-public-header');
  find(header, 'bx-account-entry bx-menu-button button.trigger').click();
  await quiet();
  find(header, 'bx-account-entry button.sign-out').click();
  await quiet();
  expect(sessions.logout).toHaveBeenCalledTimes(1);
  const destination = router.parseUrl(router.url);
  expect(destination.root.children['primary']?.segments.map(segment => segment.path)).toEqual([
    'en',
    'account',
    'sign-in',
  ]);
  expect(destination.queryParams).toEqual({
    notice: 'signedOut',
    returnTo: '/en/account/profile',
  });
  expect(find(root, 'bx-customer-sign-in h1').textContent?.trim()).toBe('Sign in');
  expect(header.querySelector('bx-account-entry')).toBeNull();
  const home = find<HTMLAnchorElement>(header, 'a.brand');
  expect(home.getAttribute('href')).toBe('/en');
  home.click();
  await quiet();
  expect(router.url).toBe('/en');
  const signIn = find<HTMLAnchorElement>(header, 'bx-account-entry a.sign-in');
  expect(find(signIn, '.label').textContent?.trim()).toBe('Sign in');
  expect(signIn.getAttribute('href')).toBe('/en/account/sign-in');
});
