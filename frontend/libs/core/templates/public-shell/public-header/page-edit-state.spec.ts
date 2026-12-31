import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, convertToParamMap } from '@angular/router';
import { PageEditApi, type ManagedPublicPage, type PageEditAccess } from '@basic/api';
import { type Observable, Subject, of, throwError } from 'rxjs';

import { settle } from '../../../testing/settle';
import { AccountState } from '../account-state';

import { PageEditState, managedEditTarget, pageEditAddress } from './page-edit-state';

const ACCESS: PageEditAccess = { allowed: true, entryId: null, root: null };
const PAGE = {
  kind: 'page',
  id: 'page-id',
  locale: 'de',
  content: { id: 'content-id', kind: 'page' },
} as ManagedPublicPage;

@Component({ template: '' })
class Host {}

async function render() {
  const events = new Subject<NavigationEnd>();
  const permissions = signal<readonly string[]>([
    'admin.access',
    'blog.write',
    'navigation.write',
    'legal.write',
  ]);
  const signedIn = signal(true);
  const data: Record<string, unknown> = { page: { status: 200, data: PAGE } };
  const check = jest.fn((): Observable<PageEditAccess> => of(ACCESS));
  const route = { data, firstChild: null, parent: { paramMap: convertToParamMap({ lang: 'de' }) } };
  TestBed.configureTestingModule({
    providers: [
      { provide: Router, useValue: { events, routerState: { snapshot: { root: route } } } },
      { provide: AccountState, useValue: { permissions, signedIn } },
      { provide: PageEditApi, useValue: { check } },
    ],
  });
  const state = TestBed.inject(PageEditState);
  const fixture = TestBed.createComponent(Host);
  expect(check).not.toHaveBeenCalled();
  expect(state.href()).toBeNull();
  await settle(fixture);
  return { state, fixture, events, permissions, signedIn, data, check };
}

describe('public edit access', () => {
  it('keeps a server render anonymous even when the injected account is signed in', async () => {
    const server = globalThis as { ngServerMode?: boolean };
    server.ngServerMode = true;
    try {
      const { state, check } = await render();
      expect(check).not.toHaveBeenCalled();
      expect(state.href()).toBeNull();
    } finally {
      server.ngServerMode = false;
    }
  });

  it('checks the item after render and retargets or removes the link on navigation', async () => {
    const { state, fixture, events, data, check } = await render();
    expect(check).toHaveBeenCalledWith({ kind: 'content', id: 'content-id', locale: 'de' });
    expect(state.href()).toBe('/admin/content/content-id?lang=de&contentLocale=de');
    data['page'] = { status: 200, data: { ...PAGE, content: { id: 'next', kind: 'post' } } };
    events.next(new NavigationEnd(1, '/de/next', '/de/next'));
    await settle(fixture);
    expect(state.href()).toBe('/admin/content/next?lang=de&contentLocale=de');
    delete data['page'];
    events.next(new NavigationEnd(2, '/de/contact', '/de/contact'));
    await settle(fixture);
    expect(state.href()).toBeNull();
  });

  it('fails closed on missing actions, refusal, or an API error', async () => {
    const { state, fixture, permissions, check } = await render();
    permissions.set(['admin.access']);
    await settle(fixture);
    expect(state.href()).toBeNull();
    expect(check).toHaveBeenCalledTimes(1);
    check.mockReturnValue(of({ ...ACCESS, allowed: false }));
    permissions.set(['admin.access', 'blog.write']);
    await settle(fixture);
    expect(state.href()).toBeNull();
    check.mockReturnValue(throwError(() => new Error('forbidden')));
    permissions.set(['admin.access', 'blog.write']);
    await settle(fixture);
    expect(state.href()).toBeNull();
  });

  it('discards pending replies after navigation and sign-out', async () => {
    const { state, fixture, events, signedIn, data, check } = await render();
    const pending = new Subject<PageEditAccess>();
    check.mockReturnValue(pending);
    data['page'] = { status: 200, data: { ...PAGE, content: { id: 'next', kind: 'post' } } };
    events.next(new NavigationEnd(1, '/de/next', '/de/next'));
    await settle(fixture);
    expect(state.href()).toBeNull();
    signedIn.set(false);
    await settle(fixture);
    pending.next(ACCESS);
    pending.complete();
    await settle(fixture);
    expect(state.href()).toBeNull();
  });

  it('maps legal addresses and removes targets for failed page reads', async () => {
    const { state, fixture, events, data } = await render();
    delete data['page'];
    data['slug'] = 'legal-notice';
    events.next(new NavigationEnd(1, '/de/impressum', '/de/impressum'));
    await settle(fixture);
    expect(state.href()).toBe('/admin/settings/legal/imprint/de?lang=de');
    delete data['slug'];
    data['page'] = { status: 404, data: null };
    events.next(new NavigationEnd(2, '/de/missing', '/de/missing'));
    await settle(fixture);
    expect(state.href()).toBeNull();
  });

  it.each(['page', 'listing'] as const)(
    'opens a v4 %s in its page editor with neutral permissions',
    async kind => {
      const { state, fixture, events, data, permissions, check } = await render();
      data['page'] = { status: 200, data: { ...PAGE, kind, contentModel: 'v4' } };
      permissions.set(['admin.access', 'page.write']);
      events.next(new NavigationEnd(1, '/de/page', '/de/page'));
      await settle(fixture);
      expect(check).toHaveBeenLastCalledWith({ kind: 'page', id: 'page-id', locale: 'de' });
      expect(state.href()).toBe('/admin/content/pages/page-id?lang=de&contentLocale=de');
    },
  );

  it('opens listings and Groups through their owning Structure entry', () => {
    for (const kind of ['listing', 'group'] as const) {
      const target = managedEditTarget({ ...PAGE, kind, content: null } as ManagedPublicPage);
      expect(target.kind).toBe('section');
      expect(pageEditAddress(target, ACCESS)).toBeNull();
      expect(pageEditAddress(target, { ...ACCESS, entryId: 'entry-id', root: 'nav:footer' })).toBe(
        '/admin/content/structure?lang=de&select=entry-id&root=nav%3Afooter',
      );
    }
  });
});
