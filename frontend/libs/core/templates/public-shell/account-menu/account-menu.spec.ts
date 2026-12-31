import { Component, inject } from '@angular/core';
import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, RouterOutlet, provideRouter } from '@angular/router';

import { polyfillDialog } from '../../../testing/dialog';
import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { AccountState } from '../account-state';

import { AccountMenu } from './account-menu';

@Component({ template: '<main><h1 tabindex="-1">{{ title }}</h1></main>' })
class AccountPage {
  protected readonly title = inject(ActivatedRoute).snapshot.data['title'] as string;
}

@Component({
  imports: [AccountMenu, RouterOutlet],
  template: '<bx-account-menu locale="en" compact /><router-outlet />',
})
class Host {}

beforeEach(async () => {
  polyfillDialog();
  TestBed.configureTestingModule({
    deferBlockBehavior: DeferBlockBehavior.Playthrough,
    providers: [
      provideRouter([
        {
          path: 'en/account/profile',
          component: AccountPage,
          data: { title: 'Profile' },
        },
        { path: 'en/account/security', component: AccountPage, data: { title: 'Security' } },
      ]),
      provideCoreTexts(),
      {
        provide: AccountState,
        useValue: {
          name: () => 'Anna',
          me: () => null,
          permissions: () => ['account.access'],
          customers: () => true,
          mayEnterAdmin: () => false,
        },
      },
    ],
  });
  await useLanguage('en');
});

afterEach(() => document.body.replaceChildren());

it('closes the drawer before focusing the new page heading without requesting sign-out', async () => {
  const fixture = TestBed.createComponent(Host);
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  await TestBed.inject(Router).navigateByUrl('/en/account/profile');
  await settle(fixture);
  const menu = fixture.debugElement.children[0]?.componentInstance as AccountMenu;
  const signOut = jest.fn();
  menu.signOutRequested.subscribe(signOut);
  const trigger = find(root, '.mobile.trigger');
  trigger.focus();
  trigger.click();
  await settle(fixture);
  const dialog = find<HTMLDialogElement>(root, 'dialog');
  expect(dialog.open).toBe(true);
  const link = find<HTMLAnchorElement>(dialog, 'a[href="/en/account/security"]');
  link.click();
  await settle(fixture);
  expect(dialog.open).toBe(false);
  expect(TestBed.inject(Router).url).toBe('/en/account/security');
  expect(find(root, 'main h1').textContent).toBe('Security');
  expect(document.activeElement).toBe(find(root, 'main h1'));
  expect(signOut).not.toHaveBeenCalled();
});

it.each(['dismiss', 'current page'])(
  'returns focus to the opener after %s without moving it to the page heading',
  async action => {
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    await TestBed.inject(Router).navigateByUrl('/en/account/security');
    await settle(fixture);
    const trigger = find(root, '.mobile.trigger');
    trigger.focus();
    trigger.click();
    await settle(fixture);
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const selector = action === 'dismiss' ? 'header button' : 'a[href="/en/account/security"]';
    find(dialog, selector).click();
    await settle(fixture);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  },
);
