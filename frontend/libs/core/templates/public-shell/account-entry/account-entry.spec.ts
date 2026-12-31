import {
  type ComponentFixture,
  DeferBlockBehavior,
  DeferBlockState,
  TestBed,
} from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  type AdminMe,
  ApiError,
  SessionApi,
  type SessionPublic,
  SiteApi,
  type SitePublic,
} from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { ToastService } from '@basic/components';
import { type Locale } from '@basic/i18n';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { SessionBroadcast } from '../../../contexts/accounts/shared/session-broadcast';
import { polyfillDialog } from '../../../testing/dialog';
import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { ACCOUNT_SITE_TIMEOUT_MS, AccountState } from '../account-state';

import { AccountEntry } from './account-entry';

const SITE: SitePublic = {
  siteName: 'Basic Demo',
  defaultLocale: 'en',
  locales: ['en', 'de'],
  theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
  legal: { templateNotice: true },
  account: { headerLink: true },
  modules: [],
};
const ANNA: SessionPublic = { authenticated: true, displayName: 'Anna' };
const VISITOR: SessionPublic = { authenticated: false };

interface Options {
  readonly deferBlockBehavior?: DeferBlockBehavior;
  readonly permissions?: Observable<AdminMe>;
  readonly site?: Observable<SitePublic>;
  readonly session?: Observable<SessionPublic>;
  readonly logout?: Observable<void>;
  readonly compact?: boolean;
  readonly locale?: Locale;
}

const getSession = jest.fn<Observable<SessionPublic>, []>();
const getMe = jest.fn<Observable<AdminMe>, []>();
const logout = jest.fn<Observable<void>, []>();

async function create(options: Options): Promise<ComponentFixture<AccountEntry>> {
  const locale = options.locale ?? 'en';

  getSession.mockReturnValue(options.session ?? of(VISITOR));
  getMe.mockReturnValue(options.permissions ?? of({ ...FAKE_ADMIN, permissions: [] }));
  logout.mockReturnValue(options.logout ?? of(undefined));
  TestBed.configureTestingModule({
    deferBlockBehavior: options.deferBlockBehavior ?? DeferBlockBehavior.Playthrough,
    providers: [
      { provide: SiteApi, useValue: { get: () => options.site ?? of(SITE) } },
      {
        provide: SessionApi,
        useValue: {
          get: getSession,
          logout,
          me: getMe,
        },
      },
      provideCoreTexts(),
      provideRouter([]),
    ],
  });
  await useLanguage(locale);
  const fixture = TestBed.createComponent(AccountEntry);

  fixture.componentRef.setInput('locale', locale);
  fixture.componentRef.setInput('compact', options.compact ?? true);

  return fixture;
}

async function render(options: Options = {}): Promise<{
  fixture: ComponentFixture<AccountEntry>;
  root: HTMLElement;
}> {
  const fixture = await create(options);

  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const labels = (root: Element, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector)).map(item =>
    item.textContent.replace(/\s+/g, ' ').trim(),
  );

afterEach(() => {
  jest.clearAllMocks();
  document.body.replaceChildren();
});

describe('AccountEntry', () => {
  it('only reads permissions after the public probe confirms a signed-in session', async () => {
    const session = new Subject<SessionPublic>();
    const { fixture } = await render({ session });

    expect(getMe).not.toHaveBeenCalled();
    expect(TestBed.inject(AccountState).ready()).toBe(false);
    session.next(VISITOR);
    await settle(fixture);
    expect(getMe).not.toHaveBeenCalled();
    expect(TestBed.inject(AccountState).ready()).toBe(true);
    expect(TestBed.inject(AccountState).me()).toBeNull();
    session.next(ANNA);
    await settle(fixture);
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it.each(['signed-out', 'identity-replaced'])(
    'receives %s from another tab and refuses its old session and permission replies',
    async event => {
      const original = globalThis.BroadcastChannel;
      const channel = {
        onmessage: null as ((event: MessageEvent) => void) | null,
        postMessage: jest.fn(),
        close: jest.fn(),
      };
      globalThis.BroadcastChannel = jest.fn(() => channel) as unknown as typeof BroadcastChannel;
      try {
        const session = new Subject<SessionPublic>();
        const permissions = new Subject<AdminMe>();
        const { fixture, root } = await render({ session, permissions });
        const account = TestBed.inject(AccountState);
        session.next(ANNA);
        await settle(fixture);
        account.update({
          ...FAKE_ADMIN,
          profiles: ['ROLE_CUSTOMER'],
          permissions: ['account.access'],
        });
        expect(account.me()?.profiles).toEqual(['ROLE_CUSTOMER']);
        channel.onmessage?.(new MessageEvent('message', { data: event }));
        session.next(ANNA);
        permissions.next(FAKE_ADMIN);
        await settle(fixture);
        expect(root.querySelector('bx-menu-button')).toBeNull();
        expect(root.querySelectorAll('a.sign-in')).toHaveLength(1);
        expect(account.me()).toBeNull();
        expect(account.permissions()).toEqual([]);
        expect(account.mayEnterAdmin()).toBe(false);
        if (event === 'identity-replaced') {
          permissions.next(FAKE_ADMIN);
          await settle(fixture);
          expect(account.me()).toEqual(FAKE_ADMIN);
        }
        expect(channel.postMessage).not.toHaveBeenCalled();
      } finally {
        globalThis.BroadcastChannel = original;
      }
    },
  );

  it('announces a successful customer sign-in without sending identity data or reviving an old sign-in', async () => {
    const { fixture } = await render();
    const account = TestBed.inject(AccountState);
    const broadcast = TestBed.inject(SessionBroadcast);
    const publish = jest.spyOn(broadcast, 'publish');
    const epoch = account.generation();
    const customer: AdminMe = {
      ...FAKE_ADMIN,
      profiles: ['ROLE_CUSTOMER'],
      permissions: ['account.access'],
    };

    expect(account.adopt(customer, epoch)).toBe(true);
    expect(account.me()).toEqual(customer);
    expect(publish).toHaveBeenCalledWith('identity-replaced');
    publish.mockClear();
    account.forget(false);
    expect(account.adopt(customer, epoch)).toBe(false);
    expect(account.me()).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    await settle(fixture);
  });

  it.each(['pending', 'completed'])(
    'keeps the session probe when a permission refresh is %s without restarting it',
    async status => {
      const session = new Subject<SessionPublic>();
      const permissions = new Subject<AdminMe>();
      const { fixture } = await render({ session, permissions });
      const account = TestBed.inject(AccountState);
      const refresh = account.loadAdminAccess();
      if (status === 'completed') {
        permissions.next(FAKE_ADMIN);
        await refresh;
      }

      session.next(ANNA);
      await settle(fixture);
      expect(account.signedIn()).toBe(true);
      expect(account.name()).toBe('Anna');
      expect(getMe).toHaveBeenCalledTimes(1);
      expect(account.ready()).toBe(status === 'completed');

      if (status === 'pending') {
        permissions.next(FAKE_ADMIN);
        await refresh;
      }
      expect(account.ready()).toBe(true);
      expect(account.me()).toEqual(FAKE_ADMIN);
      expect(account.mayEnterAdmin()).toBe(true);
      expect(account.permissions()).toEqual(FAKE_ADMIN.permissions);
    },
  );

  it.each(['success', 'unauthorized'])(
    'ignores an older permission %s after the latest refresh',
    async answer => {
      const permissions = new Subject<AdminMe>();
      const { fixture } = await render({ session: of(ANNA), permissions });
      const account = TestBed.inject(AccountState);
      const customer: AdminMe = {
        ...FAKE_ADMIN,
        profiles: ['ROLE_CUSTOMER'],
        permissions: ['account.access'],
      };
      getMe.mockReturnValueOnce(of(customer));
      await account.loadAdminAccess();

      if (answer === 'success') permissions.next(FAKE_ADMIN);
      else permissions.error(new ApiError(401));
      await settle(fixture);
      expect(account.signedIn()).toBe(true);
      expect(account.me()).toEqual(customer);
      expect(account.mayEnterAdmin()).toBe(false);
      expect(account.permissions()).toEqual(['account.access']);
      expect(account.ready()).toBe(true);
      expect(account.failed()).toBe(false);
    },
  );

  it('ignores the initial session probe after adopting a successful sign-in', async () => {
    const session = new Subject<SessionPublic>();
    const { fixture } = await render({ session });
    const account = TestBed.inject(AccountState);
    expect(account.adopt(FAKE_ADMIN, account.generation())).toBe(true);

    session.next(VISITOR);
    await settle(fixture);
    expect(account.signedIn()).toBe(true);
    expect(account.me()).toEqual(FAKE_ADMIN);
    expect(account.ready()).toBe(true);
    expect(getMe).not.toHaveBeenCalled();
  });

  it('uses the localized website sign-in only while customers is active', async () => {
    const { root } = await render({ locale: 'pl', site: of({ ...SITE, modules: ['customers'] }) });
    expect(find(root, 'a.sign-in').getAttribute('href')).toBe('/pl/konto/logowanie');
  });

  it.each([
    [['ROLE_CUSTOMER'], ['account.access'], ['My account', 'Security', 'Privacy', 'Sign out']],
    [
      ['ROLE_ADMIN'],
      ['admin.access'],
      [
        'My profile',
        'To the administration (opens in a new tab)',
        'Style guide (opens in a new tab)',
        'Sign out',
      ],
    ],
    [
      ['ROLE_ADMIN', 'ROLE_CUSTOMER'],
      ['admin.access', 'account.access'],
      [
        'My account',
        'Security',
        'Privacy',
        'My profile',
        'To the administration (opens in a new tab)',
        'Style guide (opens in a new tab)',
        'Sign out',
      ],
    ],
  ] as const)('shows exactly the entries for %j', async (profiles, permissions, expected) => {
    const { root } = await render({
      site: of({ ...SITE, modules: ['customers'] }),
      session: of(ANNA),
      permissions: of({ ...FAKE_ADMIN, profiles, permissions }),
    });
    expect(labels(root, '[role="menuitem"]')).toEqual(expected);
    expect(find(root, 'bx-avatar').getAttribute('data-size')).toBe('sm');
    expect(find(root, '.identity').getAttribute('aria-hidden')).toBe('true');
  });

  it('keeps account sections available without Customers', async () => {
    const { root } = await render({
      session: of(ANNA),
      permissions: of({
        ...FAKE_ADMIN,
        profiles: ['ROLE_CUSTOMER'],
        permissions: ['account.access'],
      }),
    });
    expect(labels(root, '[role="menuitem"]')).toEqual([
      'My account',
      'Security',
      'Privacy',
      'Sign out',
    ]);
  });

  it('keeps the section menu keyboard order and returns focus on Escape', async () => {
    const { fixture, root } = await render({
      session: of(ANNA),
      site: of({ ...SITE, modules: ['customers'] }),
      permissions: of({
        ...FAKE_ADMIN,
        profiles: ['ROLE_CUSTOMER'],
        permissions: ['account.access'],
      }),
    });
    const trigger = find<HTMLButtonElement>(root, 'bx-menu-button button.trigger');
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    );
    await settle(fixture);
    expect(document.activeElement?.textContent?.trim()).toBe('My account');
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement?.textContent?.trim()).toBe('Sign out');
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    await settle(fixture);
    expect(document.activeElement).toBe(trigger);
  });

  it('opens the requested drawer after its chunk arrives and returns focus on Escape', async () => {
    polyfillDialog();
    const { fixture, root } = await render({
      session: of(ANNA),
      deferBlockBehavior: DeferBlockBehavior.Manual,
    });
    expect(find(root, 'a.sign-in').classList.contains('compact')).toBe(true);
    expect(root.querySelector('bx-account-menu')).toBeNull();
    const [menu] = await fixture.getDeferBlocks();
    await menu?.render(DeferBlockState.Complete);
    await settle(fixture);
    const trigger = find<HTMLButtonElement>(root, '.mobile.trigger');
    expect(root.querySelector('bx-drawer')).toBeNull();
    trigger.focus();
    trigger.click();
    await settle(fixture);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(trigger);
    expect(root.querySelector('bx-drawer')).toBeNull();

    const [drawer] = (await menu?.getDeferBlocks()) ?? [];
    await drawer?.render(DeferBlockState.Complete);
    await settle(fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-drawer dialog');
    expect(dialog.open).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle(fixture);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the compact sign-in link when the signed-in menu chunk fails', async () => {
    const { fixture, root } = await render({
      session: of(ANNA),
      deferBlockBehavior: DeferBlockBehavior.Manual,
    });
    const [menu] = await fixture.getDeferBlocks();
    await menu?.render(DeferBlockState.Error);
    await settle(fixture);
    const link = find<HTMLAnchorElement>(root, 'a.sign-in');
    expect(link.getAttribute('href')).toBe('/admin/login?lang=en');
    expect(link.classList.contains('compact')).toBe(true);
    expect(root.querySelector('bx-account-menu')).toBeNull();
  });

  it('closes the mobile drawer on Escape and returns to the sign-in link after sign-out', async () => {
    polyfillDialog();
    const { fixture, root } = await render({ session: of(ANNA) });
    const trigger = find<HTMLButtonElement>(root, '.mobile.trigger');
    trigger.focus();
    trigger.click();
    await settle(fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-drawer dialog');
    expect(dialog.open).toBe(true);
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle(fixture);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    await settle(fixture);
    find(root, 'bx-drawer bx-button[variant="secondary"] button').click();
    await settle(fixture);
    expect(document.activeElement).toBe(find(root, 'a.sign-in'));
  });

  it('keeps the fixed square in loading, named and unnamed states', async () => {
    const session = new Subject<SessionPublic>();
    const { fixture, root } = await render({ session });
    expect(find(root, 'a.sign-in').classList.contains('compact')).toBe(true);
    session.next(ANNA);
    await settle(fixture);
    expect(find(root, 'button.trigger').classList.contains('square')).toBe(true);
    session.next({ authenticated: true, displayName: null });
    await settle(fixture);
    expect(find(root, 'button.trigger').classList.contains('square')).toBe(true);
    expect(find(root, '.identity bx-icon svg path').getAttribute('d')).not.toBe('');
    expect(root.querySelector('bx-avatar')).toBeNull();
  });

  it('ignores a session answer received after sign-out', async () => {
    const session = new Subject<SessionPublic>();
    const { fixture, root } = await render({ session });
    await TestBed.inject(AccountState).signOut();
    session.next(ANNA);
    await settle(fixture);
    expect(root.querySelector('bx-menu-button')).toBeNull();
  });
  it('discards an admin-access reply received after sign-out', async () => {
    const permissions = new Subject<AdminMe>();
    const { fixture, root } = await render({ session: of(ANNA), permissions });

    find<HTMLButtonElement>(root, 'button.sign-out').click();
    await settle(fixture);
    permissions.next(FAKE_ADMIN);
    permissions.complete();
    await settle(fixture);
    expect(root.querySelector('a.styleguide')).toBeNull();
  });
  it('puts the style guide in the account menu only with admin access and removes it on sign-out', async () => {
    const permissions = new Subject<AdminMe>();
    const { fixture, root } = await render({ session: of(ANNA), permissions });

    expect(root.querySelector('a.styleguide')).toBeNull();
    permissions.next(FAKE_ADMIN);
    permissions.complete();
    await settle(fixture);
    expect(find(root, 'a.styleguide').getAttribute('href')).toBe('/en/styleguide');
    expect(find(root, 'a.styleguide').getAttribute('role')).toBe('menuitem');
    find<HTMLButtonElement>(root, 'button.sign-out').click();
    await settle(fixture);
    expect(root.querySelector('a.styleguide')).toBeNull();
  });
  it('opens website, administration and style guide in a new tab with screen reader hint when admin', async () => {
    const { root } = await render({ session: of(ANNA), permissions: of(FAKE_ADMIN) });

    const styleguide = find(root, 'a.styleguide');
    expect(styleguide.getAttribute('target')).toBe('_blank');
    expect(styleguide.getAttribute('rel')).toContain('noopener');
    expect(styleguide.querySelector('.visually-hidden')).not.toBeNull();

    const administration = find(root, 'a[href="/admin/?lang=en"]');
    expect(administration.getAttribute('target')).toBe('_blank');
    expect(administration.getAttribute('rel')).toContain('noopener');
    expect(administration.querySelector('.visually-hidden')).not.toBeNull();

    const profile = find(root, 'a[href="/en/account/profile"]');
    expect(profile.getAttribute('target')).toBeNull();
  });
  describe('signed out', () => {
    it('links the silhouette to staff sign-in in the page language when Customers is off', async () => {
      const { root } = await render({ locale: 'de', site: of({ ...SITE, modules: [] }) });
      const link = find<HTMLAnchorElement>(root, 'a.sign-in');

      expect(link.getAttribute('href')).toBe('/admin/login?lang=de');
      expect(link.classList.contains('compact')).toBe(true);
      expect(find(link, 'bx-icon svg').getAttribute('aria-hidden')).toBe('true');
      expect(root.querySelector('bx-menu-button')).toBeNull();
    });

    it('follows the language of the page', async () => {
      const { fixture, root } = await render();

      fixture.componentRef.setInput('locale', 'pl');
      await settle(fixture);

      expect(find(root, 'a.sign-in').getAttribute('href')).toBe('/admin/login?lang=pl');
    });

    it.each([
      ['en', 'Sign in'],
      ['de', 'Anmelden'],
      ['pl', 'Zaloguj się'],
      ['fr', 'Se connecter'],
      ['es', 'Iniciar sesión'],
      ['nl', 'Inloggen'],
    ] as const)('%s names the link "%s"', async (locale, name) => {
      const { root } = await render({ locale });

      expect(find(root, 'a.sign-in .label').textContent).toBe(name);
    });

    it('never asks for the session while the server renders', async () => {
      const server = globalThis as { ngServerMode?: boolean };

      server.ngServerMode = true;

      try {
        const { root } = await render();

        expect(find(root, 'a.sign-in').getAttribute('href')).toBe('/admin/login?lang=en');
        expect(getSession).not.toHaveBeenCalled();
      } finally {
        delete server.ngServerMode;
      }
    });

    it('stays a link, without any message, when the session cannot be read', async () => {
      const error = jest.spyOn(console, 'error');
      const { root } = await render({ session: throwError(() => new ApiError(404)) });

      expect(getSession).toHaveBeenCalledTimes(1);
      expect(find(root, 'a.sign-in').getAttribute('href')).toBe('/admin/login?lang=en');
      expect(TestBed.inject(ToastService).toasts()).toEqual([]);
      expect(error).not.toHaveBeenCalled();
    });
  });

  describe('the setting account.headerLink', () => {
    it('hides the entry while still asking for the editor session', async () => {
      const { root } = await render({
        site: of({ ...SITE, account: { headerLink: false } }),
        session: of(ANNA),
      });

      expect(root.children).toHaveLength(0);
      expect(getSession).toHaveBeenCalledTimes(1);
    });

    it('counts as on when the field is missing', async () => {
      const { account: _, ...older } = SITE;
      const { root } = await render({ site: of(older) });

      expect(root.querySelectorAll('a.sign-in')).toHaveLength(1);
    });

    it('keeps the neutral link until a module list confirms Customers is off', async () => {
      const site = new Subject<SitePublic>();
      const { fixture, root } = await render({ site, locale: 'pl' });
      const href = (): string | null => find(root, 'a.sign-in').getAttribute('href');
      expect(href()).toBe('/pl/login');
      const { modules: _, ...older } = SITE;
      site.next(older);
      await settle(fixture);
      expect(href()).toBe('/pl/login');
      site.next(SITE);
      await settle(fixture);
      expect(href()).toBe('/admin/login?lang=pl');
    });

    it('keeps the entry when /api/site fails', async () => {
      const { root } = await render({ site: throwError(() => new ApiError(503)) });

      expect(root.querySelectorAll('a.sign-in')).toHaveLength(1);
      expect(find(root, 'a.sign-in').getAttribute('href')).toBe('/en/login');
    });

    it('does not let a slow /api/site hold the server render back', async () => {
      const site = new Subject<SitePublic>();

      jest.useFakeTimers();

      try {
        const fixture = await create({ site });

        fixture.detectChanges();
        expect(site.observed).toBe(true);

        jest.advanceTimersByTime(ACCOUNT_SITE_TIMEOUT_MS);

        expect(site.observed).toBe(false);
        fixture.detectChanges();
        expect(find(fixture.nativeElement as HTMLElement, 'a.sign-in').getAttribute('href')).toBe(
          '/en/login',
        );
        expect((fixture.nativeElement as HTMLElement).querySelectorAll('a.sign-in')).toHaveLength(
          1,
        );
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('signed in, in the header bar', () => {
    it('opens a customer menu with the name and Sign out', async () => {
      const { root } = await render({ session: of(ANNA) });
      const trigger = find<HTMLButtonElement>(root, 'bx-menu-button button.trigger');

      expect(root.querySelector('a.sign-in')).toBeNull();
      expect(find(trigger, '.label').textContent).toBe('Account menu, signed in as Anna');

      const menu = find(root, '[role="menu"]');
      const group = find(menu, '[role="group"]');

      expect(find(group, '.name').textContent).toBe('Anna');
      expect(group.firstElementChild).toBe(find(group, '.name'));
      expect(find(group, '.name').tagName).toBe('SPAN');
      expect(find(group, '.name').hasAttribute('tabindex')).toBe(false);
      expect(find(group, '.name').hasAttribute('role')).toBe(false);
      expect(group.getAttribute('aria-labelledby')).toBe(find(group, '.name').id);
      expect(labels(menu, '[role="menuitem"]')).toEqual(['Sign out']);
      expect(
        Array.from(menu.querySelectorAll('a[role="menuitem"]')).map(item =>
          item.getAttribute('href'),
        ),
      ).toEqual([]);
      expect(
        Array.from(menu.querySelectorAll('[role="menuitem"]')).map(item =>
          item.getAttribute('tabindex'),
        ),
      ).toEqual(['-1']);
    });

    it('leads to the account in the language of the page', async () => {
      const { root } = await render({
        locale: 'fr',
        session: of(ANNA),
        permissions: of(FAKE_ADMIN),
      });

      expect(find(root, 'a[role="menuitem"]').getAttribute('href')).toBe('/fr/compte/profil');
    });

    it.each([
      [null, 'Signed in'],
      ['   ', 'Signed in'],
      [' Anna ', 'Anna'],
    ])('shows the display name %j as "%s"', async (displayName, name) => {
      const { root } = await render({
        session: of({ authenticated: true, displayName }),
      });

      expect(find(root, '.name').textContent).toBe(name);
    });

    it('signs out on the page: the entry turns back into the link and takes the focus', async () => {
      const { fixture, root } = await render({ session: of(ANNA) });

      find<HTMLButtonElement>(root, 'button.trigger').click();
      await settle(fixture);
      find<HTMLButtonElement>(root, '.sign-out').click();
      await settle(fixture);

      expect(logout).toHaveBeenCalledTimes(1);
      expect(root.querySelector('bx-menu-button')).toBeNull();
      expect(document.activeElement).toBe(find(root, 'a.sign-in'));
      expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    });

    it('treats a 401 as signed out: the server has no session any more', async () => {
      const { fixture, root } = await render({
        session: of(ANNA),
        logout: throwError(() => new ApiError(401)),
      });

      find<HTMLButtonElement>(root, '.sign-out').click();
      await settle(fixture);

      expect(root.querySelectorAll('a.sign-in')).toHaveLength(1);
      expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    });

    it('keeps the menu and says so when the sign-out fails, the session may still be valid', async () => {
      const { fixture, root } = await render({
        session: of(ANNA),
        logout: throwError(() => new ApiError(500)),
      });

      find<HTMLButtonElement>(root, '.sign-out').click();
      await settle(fixture);

      expect(root.querySelector('a.sign-in')).toBeNull();
      expect(find(root, '.name').textContent).toBe('Anna');
      expect(
        TestBed.inject(ToastService)
          .toasts()
          .map(toast => [toast.kind, toast.message]),
      ).toEqual([
        [
          'error',
          'The sign-out did not reach the server, so you are still signed in. Please try again.',
        ],
      ]);
    });
  });

  describe('in the menu overlay', () => {
    it('shows the name of the link', async () => {
      const { root } = await render({ compact: false });
      const link = find<HTMLAnchorElement>(root, 'a.sign-in');

      expect(link.getAttribute('href')).toBe('/admin/login?lang=en');
      expect(link.classList.contains('compact')).toBe(false);
      expect(link.textContent.trim()).toBe('Sign in');
    });

    it('lists the same entries as plain links and a button, without a menu', async () => {
      const { root } = await render({ compact: false, session: of(ANNA) });

      expect(root.querySelector('bx-menu-button')).toBeNull();
      expect(root.querySelector('[role="menuitem"], [tabindex]')).toBeNull();
      expect(find(root, '.name').textContent).toBe('Anna');
      expect(labels(root, '.item')).toEqual(['Sign out']);
      expect(
        Array.from(root.querySelectorAll('a.item')).map(item => item.getAttribute('href')),
      ).toEqual([]);
    });

    it('signs out and focuses the replacement sign-in link', async () => {
      const { fixture, root } = await render({ compact: false, session: of(ANNA) });

      find<HTMLButtonElement>(root, '.sign-out').click();
      await settle(fixture);

      expect(logout).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(find(root, 'a.sign-in'));
    });
  });
});
