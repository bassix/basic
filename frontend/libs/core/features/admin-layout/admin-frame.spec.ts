import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ApiError, AuthApi, MeApi, ModuleState, OutboxApi } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { commentsNavCount } from '@basic/contexts/comments';
import { ContactRequestsApi, contactNavCount } from '@basic/contexts/contact';
import { emailNavCount } from '@basic/contexts/email';
import { SITE_NAME_FALLBACK } from '@basic/contexts/website/admin/site';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import axe from 'axe-core';
import { of, Subject, throwError } from 'rxjs';

import { ProfileEditing } from '../../contexts/accounts/shared/profile-editing';
import { MediaUploadQueue } from '../../contexts/media/admin/media/media-upload-queue';
import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';

import { AdminForbidden } from './admin-forbidden';
import { AdminFrame } from './admin-frame';
import { adminPermitted, adminSignedIn } from './admin-guards';
import { AdminHelp } from './admin-help/admin-help';
import { STARTER_ADMIN_MODULES } from './admin-modules';
import { adminPage } from './admin-page';
import { AdminPageActions, AdminPageLabel } from './admin-page-label';
import { AdminPlaceholder } from './admin-placeholder';
import { AdminUnavailable } from './admin-unavailable';
import { starterAdminRoutes } from './project-modules';

let fixture: ComponentFixture<unknown>;
/** `PATCH /api/me` of the header language choice: answers the account with the language that was sent. */
const meUpdate = jest.fn(
  (change: { locale?: Locale }): ReturnType<MeApi['update']> =>
    of({ ...FAKE_ADMIN, locale: change.locale ?? FAKE_ADMIN.locale, localeChosen: true }),
);

/** The two list endpoints the navigation badges read: three open requests, two failed mails. */
const contactList = jest.fn(() =>
  of({
    items: [],
    total: 0,
    page: 1,
    pages: 1,
    counts: { open: 3, new: 1, read: 2, done: 0, spam: 0 },
  }),
);
const outboxList = jest.fn(() => of({ items: [], total: 2, page: 1, pages: 1 }));

@Component({
  imports: [AdminPageActions],
  template: `
    <ng-template bxAdminPageActions [bxAdminPageStatus]="{tone:'info',label:'Queued'}" [bxAdminPageMeta]="meta()">
      <button (click)="meta.set('Changed')">Update</button>
    </ng-template>
  `,
})
class RoutedActions {
  protected readonly meta = signal('Initial');
}

const ROUTES: Routes = [
  {
    path: '',
    component: AdminFrame,
    canActivate: [adminSignedIn],
    canActivateChild: [adminPermitted],
    children: [
      ...starterAdminRoutes(
        STARTER_ADMIN_MODULES.filter(home => home.id === 'customers'),
        () => true,
      ).map(({ path, data }) => ({ path, data, component: AdminPlaceholder })),
      {
        path: 'help',
        component: AdminHelp,
        data: adminPage({ title: 'admin.nav.dashboard', layout: 'reading', hideHelp: true }),
      },
      {
        path: 'forbidden',
        component: AdminForbidden,
        data: adminPage({ title: 'admin.forbidden.title', layout: 'reading' }),
      },
      {
        path: 'unavailable',
        component: AdminUnavailable,
        data: adminPage({ title: 'admin.unavailable.title', layout: 'reading' }),
      },
      {
        path: '',
        pathMatch: 'full',
        component: AdminPlaceholder,
        data: adminPage({
          title: 'admin.nav.dashboard',
          layout: 'workspace',
        }),
      },
      {
        path: 'profile',
        component: AdminPlaceholder,
        data: adminPage({
          title: 'admin.nav.profile',
          layout: 'form',
          permission: 'me.update',
        }),
      },
      {
        path: 'users',
        component: RoutedActions,
        data: adminPage({
          title: 'admin.nav.users',
          list: true,
          layout: 'workspace',
          permission: 'users.read',
        }),
      },
      {
        path: 'content',
        component: AdminPlaceholder,
        data: adminPage({
          title: 'admin.pages.contentTitle',
          layout: 'workspace',
          permission: 'blog.read',
        }),
      },
      {
        path: 'content/tags',
        component: AdminPlaceholder,
        data: adminPage({
          title: 'admin.pages.area.blogTags',
          layout: 'workspace',
          permission: 'blog.read',
        }),
      },
      {
        path: 'pages',
        component: AdminPlaceholder,
        data: adminPage({
          title: 'admin.pages.structureTitle',
          layout: 'workspace',
          permission: 'navigation.write',
        }),
      },
      {
        path: 'contact/requests',
        data: adminPage({
          title: 'admin.nav.contact',
          layout: 'workspace',
          permission: 'contact.read',
        }),
        children: [
          { path: '', component: AdminPlaceholder },
          {
            path: ':id',
            component: AdminPlaceholder,
            data: adminPage({ title: 'admin.nav.detail', layout: 'reading' }),
          },
        ],
      },
      {
        path: 'email/outbox',
        component: AdminPlaceholder,
        data: adminPage({
          title: 'mail.title',
          layout: 'workspace',
          permission: 'mail.outbox.read',
        }),
      },
      {
        path: 'settings/website',
        component: AdminPlaceholder,
        data: adminPage({
          title: 'admin.settings.area.website',
          layout: 'form',
          permission: 'settings.identity.read',
        }),
      },
    ],
  },
  { path: 'login', component: AdminPlaceholder },
];

interface Texts {
  readonly nav: Record<string, string>;
  readonly moduleNames: Record<string, string>;
  readonly user: Record<string, string>;
}

const texts = (locale: Locale): Texts =>
  JSON.parse(
    readFileSync(join(__dirname, '..', '..', 'i18n', locale, 'admin.json'), 'utf8'),
  ) as Texts;

const externalHint = (locale: Locale): string =>
  (
    JSON.parse(readFileSync(join(__dirname, '..', '..', 'i18n', locale, 'core.json'), 'utf8')) as {
      link: { external: string };
    }
  ).link.external;

async function render(
  url: string,
  permissions: readonly string[] = FAKE_ADMIN.permissions,
  locale: Locale = 'en',
  site: { siteName: string } | 'error' | null = null,
  displayName = FAKE_ADMIN.displayName,
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter(ROUTES),
      {
        provide: AuthApi,
        useValue: {
          me: () => of({ ...FAKE_ADMIN, permissions, locale, displayName, localeChosen: true }),
          logout: () => of(undefined),
        },
      },
      { provide: MeApi, useValue: { update: meUpdate } },
      contactNavCount,
      commentsNavCount,
      emailNavCount,
      { provide: ContactRequestsApi, useValue: { list: contactList } },
      { provide: OutboxApi, useValue: { list: outboxList } },
      { provide: SITE_NAME_FALLBACK, useValue: 'Acme' },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).choose('en');
  const harness = await RouterTestingHarness.create(url);

  fixture = harness.fixture;
  fixture.detectChanges();
  answerSite(site);
  await settle(harness.fixture);

  return harness.fixture.nativeElement as HTMLElement;
}

/** Answers the `/api/site` request of `AdminSite`, or leaves it open (`null`: the fallback name stays). */
function answerSite(site: { siteName: string } | 'error' | null): void {
  const request = TestBed.inject(HttpTestingController).expectOne('/api/site');

  if (site === 'error') {
    request.flush(null, { status: 503, statusText: 'Unavailable' });
  } else if (site !== null) {
    request.flush({
      ...site,
      theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
    });
  }
}

/** The top level of the sidebar: the homes, by their label. */
const TOP = '.sidebar .home-head .label';

const labels = (root: HTMLElement, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector)).map(element => element.textContent?.trim() ?? '');

beforeAll(() => polyfillDialog());
afterEach(() => {
  localStorage.clear();
  meUpdate.mockClear();
  contactList.mockClear();
  outboxList.mockClear();
});

describe('AdminFrame', () => {
  it('shows the shared upload dock across navigation when the queue has an upload', async () => {
    const root = await render('/');
    expect(root.querySelector('bx-media-upload-dock aside')).toBeNull();

    TestBed.inject(MediaUploadQueue).enqueue([new File([], 'unsupported.exe')], null, {
      upload: jest.fn(),
      get: jest.fn(),
      regenerate: jest.fn(),
    });
    await settle(fixture);

    expect(find(root, 'bx-media-upload-dock aside').textContent).toContain('unsupported.exe');

    await TestBed.inject(Router).navigateByUrl('/profile');
    await settle(fixture);

    expect(find(root, 'bx-media-upload-dock aside').textContent).toContain('unsupported.exe');
  });

  it('explains why the language menu is disabled during a profile edit', async () => {
    const root = await render('/');
    const release = TestBed.inject(ProfileEditing).register(
      () => true,
      () => false,
    );
    await settle(fixture);
    const trigger = find<HTMLButtonElement>(root, 'bx-admin-language-menu button.trigger');
    const user = find(root, 'bx-menu-button.user');
    find(user, 'button.trigger').click();
    await settle(fixture);
    find(user, '.profile').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    expect(root.ownerDocument.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle(fixture);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    await settle(fixture);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(meUpdate).not.toHaveBeenCalled();
    expect(find(root, '#' + trigger.getAttribute('aria-describedby')).textContent).toContain(
      'Save or discard your changes first.',
    );
    release();
    await settle(fixture);
    expect(trigger.hasAttribute('aria-disabled')).toBe(false);
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
  });

  it('saves a language chosen in the account menu to the account, so a reload keeps it', async () => {
    const root = await render('/');

    find(root, 'button[lang="pl"]').click();
    await settle(fixture);

    expect(meUpdate).toHaveBeenCalledWith({ locale: 'pl' });
    expect(TestBed.inject(AdminSession).me()?.locale).toBe('pl');
    expect(TestBed.inject(AdminLanguage).locale()).toBe('pl');
    expect(localStorage.getItem('bx_admin_lang')).toBe('pl');
  });

  it('uses route metadata to hide the header link and the sidebar to limit Help', async () => {
    const root = await render('/help', ['admin.access']);
    expect(root.querySelector('.chapter-help')).toBeNull();
    expect(root.querySelector('article a[href="/admin/help/dashboard"]')).not.toBeNull();
    expect(root.querySelector('article a[href="/admin/help/blog"]')).toBeNull();
    expect(root.querySelector('nav a[href="/help/blog"]')).toBeNull();
  });

  it('links customer pages to their chapter and follows the customer area switch', async () => {
    const root = await render('/help');
    const modules = TestBed.inject(ModuleState);
    const router = TestBed.inject(Router);
    const target = (): string | null => find(root, '.chapter-help').getAttribute('href');
    modules.adopt(['customers', 'customer_account']);
    for (const path of ['/customers', '/customers/42']) {
      await router.navigateByUrl(path);
      await settle(fixture);
      expect(target()).toBe('/help/customers');
    }
    const label = TestBed.inject(AdminPageLabel);
    label.set('Office Ltd');
    await settle(fixture);
    expect(find(root, 'main h1').textContent).toBe('Office Ltd');
    expect(labels(root, 'header bx-breadcrumbs li > *:first-child')).toEqual([
      'Dashboard',
      'Customers',
      'Office Ltd',
    ]);
    expect(root.querySelector('a[href="/customers/settings"]')).not.toBeNull();
    label.set(null);
    for (const path of [
      '/customers/legacy/42',
      '/customers/registrations',
      '/customers/settings',
    ]) {
      await router.navigateByUrl(path);
      await settle(fixture);
      expect(target()).toBe('/help/customer-area');
    }
    modules.adopt(['customers']);
    fixture.detectChanges();
    expect(root.querySelector('a[href="/customers/settings"]')).toBeNull();
    expect(target()).toBe('/help/customers');
  });

  it.each([
    ['/content/tags', '/help/blog'],
    ['/forbidden', '/help'],
  ])('links %s to %s in the page header', async (path, target) => {
    const root = await render(path);
    expect(find(root, '.chapter-help').getAttribute('href')).toBe(target);
  });

  it('renders route actions only in the header, updates bindings and releases them on navigation', async () => {
    const root = await render('/users');
    const header = find(root, 'main .page-header');
    expect(find(header, '.chapter-help').getAttribute('href')).toBe('/help/accounts');
    expect(find(header, 'h1.list-heading').textContent).toBe('Users');
    expect(find(header, 'bx-badge').textContent).toContain('Queued');
    expect(find(header, '.meta').textContent).toBe('Initial');
    expect(root.querySelectorAll('main button')).toHaveLength(1);
    find(header, '.page-actions button').click();
    await settle(fixture);
    expect(find(header, '.meta').textContent).toBe('Changed');
    await TestBed.inject(Router).navigateByUrl('/profile');
    await settle(fixture);
    expect(header.querySelector('.page-actions, .meta, bx-badge, .list-heading')).toBeNull();
    expect(document.activeElement).toBe(find(header, 'h1'));
  });

  it('remembers the collapsed sidebar only for the signed-in account that chose it', async () => {
    const root = await render('/');
    const session = TestBed.inject(AdminSession);
    const toggle = find(root, '.sidebar button.sidebar-toggle');
    toggle.click();
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await session.update({ ...FAKE_ADMIN, id: 'another-account' });
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    await session.update(FAKE_ADMIN);
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows only the date in dashboard meta and keeps the site and website link in the app bar', async () => {
    const root = await render('/', ['admin.access']);
    const header = find(root, 'header.header');
    expect(find(header, '.view-website').getAttribute('href')).toBe('/en');
    expect(find(header, '.view-website').getAttribute('rel')).toBe('noopener');
    expect(find(header, '.view-website').textContent).toContain('View website');
    expect(find(header, '.breadcrumbs').textContent?.trim()).toBe('Acme');
    expect(find(root, '.page-title .meta').textContent).toBe(
      new Intl.DateTimeFormat('en-GB', { dateStyle: 'full' }).format(new Date()),
    );
  });

  it.each(['forbidden', 'unavailable'])('returns from %s through its header action', async path => {
    const root = await render('/' + path);
    find(root, 'main .page-actions :is(a, button)').click();
    await settle(fixture);
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('selects a text scheme and restores focus to the avatar', async () => {
    const root = await render('/');
    const user = find(root, 'header bx-menu-button.user');
    const trigger = find(user, 'button.trigger');
    trigger.click();
    await settle(fixture);
    const dark = find(user, '.schemes button:nth-of-type(2)');
    dark.focus();
    dark.click();
    await settle(fixture);
    expect(dark.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    await settle(fixture);
    find(user, '.schemes button:last-child').click();
    await settle(fixture);
    expect(dark.getAttribute('aria-checked')).toBe('false');
  });

  it('orders identity, profile, language, scheme, links and sign out inside the avatar only', async () => {
    const root = await render('/');
    const user = find(root, 'header bx-menu-button.user');
    expect(find(user, 'button.trigger bx-avatar').getAttribute('data-size')).toBe('sm');
    expect(find(user, 'button.trigger bx-avatar').getAttribute('aria-hidden')).toBe('true');
    const identity = find(user, '.identity');
    expect(identity.id).not.toBe('');
    expect(find(user, 'button.trigger').getAttribute('aria-describedby')).toBe(identity.id);
    expect(identity.getAttribute('aria-hidden')).toBe('true');
    expect(user.classList.contains('touch')).toBe(true);
    expect(find(root, 'header a.view-website').getAttribute('href')).toBe(
      find(user, 'a.website').getAttribute('href'),
    );
    find(user, 'button.trigger').click();
    await settle(fixture);
    const menu = find(user, '[role=menu]');
    expect(
      Array.from(menu.children, el =>
        el.matches('bx-admin-language-menu')
          ? 'language'
          : el.classList.item(el.classList.length - 1),
      ),
    ).toEqual([
      'identity',
      'profile',
      'language',
      'schemes',
      'help',
      'website',
      'styleguide',
      'sign-out',
    ]);
    expect(find(menu, '.identity').textContent).toContain(FAKE_ADMIN.email);
    expect(find(menu, '.identity').textContent).toContain('Administration');
    expect(labels(menu, '.schemes button')).toEqual(['Light', 'Dark', 'System']);
    expect(root.querySelectorAll('bx-admin-language-menu')).toHaveLength(1);
    expect(find(root, 'dialog header bx-logo').getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelector('bx-theme-toggle, dialog .schemes')).toBeNull();
    find(menu, 'bx-admin-language-menu button.trigger').click();
    await settle(fixture);
    expect(find(menu, 'bx-admin-language-menu [role=menu]').hasAttribute('hidden')).toBe(false);
    find(menu, 'button[lang="nl"]').click();
    await settle(fixture);

    expect(meUpdate).toHaveBeenCalledWith({ locale: 'nl' });
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(find(user, 'button.trigger'));
  });

  it('keeps the latest choice when an older save is answered late', async () => {
    const first = new Subject<typeof FAKE_ADMIN>();

    meUpdate.mockReturnValueOnce(first);
    const root = await render('/');

    find(root, 'button[lang="pl"]').click();
    await settle(fixture);
    find(root, 'button[lang="en"]').click();
    await settle(fixture);
    first.next({ ...FAKE_ADMIN, locale: 'pl' });
    first.complete();
    await settle(fixture);
    await settle(fixture);

    expect(meUpdate.mock.calls.map(([change]) => change.locale)).toEqual(['pl', 'en']);
    expect(TestBed.inject(AdminSession).me()?.locale).toBe('en');
    expect(TestBed.inject(AdminLanguage).locale()).toBe('en');
  });

  it('ends with the account in the language chosen last, also when a choice returns to the saved one', async () => {
    const first = new Subject<typeof FAKE_ADMIN>();

    meUpdate.mockReturnValueOnce(first);
    const root = await render('/');
    const session = TestBed.inject(AdminSession);

    for (const locale of ['pl', 'en', 'pl']) {
      find(root, `button[lang="${locale}"]`).click();
      await settle(fixture);
    }
    first.next({ ...FAKE_ADMIN, locale: 'pl' });
    first.complete();
    await settle(fixture);
    await settle(fixture);

    expect(session.me()?.locale).toBe('pl');
    find(root, 'button[lang="en"]').click();
    await settle(fixture);
    await settle(fixture);

    expect(meUpdate.mock.calls.map(([change]) => change.locale)).toEqual(['pl', 'en']);
    expect(session.me()?.locale).toBe('en');
    expect(TestBed.inject(AdminLanguage).locale()).toBe('en');
  });

  it('knows the saved language of the account when the next save fails, and saves the way back', async () => {
    const first = new Subject<typeof FAKE_ADMIN>();

    meUpdate.mockReturnValueOnce(first).mockReturnValueOnce(throwError(() => new ApiError(503)));
    const root = await render('/');
    const session = TestBed.inject(AdminSession);

    for (const locale of ['pl', 'de']) {
      find(root, `button[lang="${locale}"]`).click();
      await settle(fixture);
    }
    first.next({ ...FAKE_ADMIN, locale: 'pl' });
    first.complete();
    await settle(fixture);
    await settle(fixture);

    expect(session.me()?.locale).toBe('pl');
    expect(TestBed.inject(AdminLanguage).locale()).toBe('de');
    find(root, 'button[lang="en"]').click();
    await settle(fixture);
    await settle(fixture);

    expect(meUpdate.mock.calls.map(([change]) => change.locale)).toEqual(['pl', 'de', 'en']);
    expect(session.me()?.locale).toBe('en');
  });

  it('does not restore the account when a save is answered after the sign-out', async () => {
    const late = new Subject<typeof FAKE_ADMIN>();

    meUpdate.mockReturnValueOnce(late);
    const root = await render('/');
    const session = TestBed.inject(AdminSession);

    find(root, 'button[lang="pl"]').click();
    await settle(fixture);
    session.clear();
    late.next({ ...FAKE_ADMIN, locale: 'pl' });
    late.complete();
    await settle(fixture);

    expect(session.me()).toBeNull();
  });

  it('keeps the choice for the page and tells so when the account cannot be changed', async () => {
    meUpdate.mockReturnValueOnce(throwError(() => new ApiError(503)));
    const root = await render('/');

    find(root, 'button[lang="de"]').click();
    await settle(fixture);

    expect(TestBed.inject(AdminLanguage).locale()).toBe('de');
    expect(TestBed.inject(AdminSession).me()?.locale).toBe('en');
    // the message comes in whichever language is active when the refusal arrives
    const page = root.ownerDocument.body.textContent ?? '';

    expect(
      [texts('en'), texts('de')].some(t => page.includes(t.user['languageNotSaved'] ?? '#')),
    ).toBe(true);
  });

  it.each(SUPPORTED_LOCALES)(
    'shows the breadcrumb Dashboard › Contact › Contact requests of the route in the account language %s',
    async locale => {
      const root = await render('/contact/requests/42', FAKE_ADMIN.permissions, locale);
      const { nav, moduleNames } = texts(locale);

      expect(labels(root, 'header bx-breadcrumbs li > *:first-child')).toEqual([
        nav['dashboard'],
        moduleNames['contact'],
        nav['contact'],
      ]);
      expect(find(root, 'main h1').textContent).toBe(nav['detail']);
      expect(TestBed.inject(Title).getTitle()).toContain(`${nav['detail']} · `);
    },
  );

  it('shows the label a page sets instead of the static title of its last step (#1016/15)', async () => {
    const root = await render('/contact/requests/42');

    TestBed.inject(AdminPageLabel).set('Question about the offer');
    fixture.detectChanges();
    await settle(fixture);

    expect(find(root, 'main h1').textContent).toBe('Question about the offer');
    expect(find(root, 'header .phone-title').textContent).toBe('Question about the offer');
    expect(TestBed.inject(Title).getTitle()).toContain('Question about the offer · ');
    expect(labels(root, 'header bx-breadcrumbs li > *:first-child').slice(0, 3)).toEqual([
      'Dashboard',
      'Contact',
      'Contact requests',
    ]);
  });

  it('starts the breadcrumb at the dashboard and links every step but the current page', async () => {
    const root = await render('/contact/requests');

    expect(labels(root, 'header bx-breadcrumbs a')).toEqual(['Dashboard']);
    expect(find(root, 'header .phone-title').textContent).toBe('Contact requests');
  });

  it('shows the section of the navigation as a plain step: Dashboard › Settings (issue 968)', async () => {
    const root = await render('/settings/website');

    expect(labels(root, 'header bx-breadcrumbs li > *:first-child')).toEqual([
      'Dashboard',
      'Settings',
    ]);
    expect(labels(root, 'header bx-breadcrumbs a')).toEqual(['Dashboard']);
  });

  it('gives the frame the layout mode of the deepest page of the route', async () => {
    const mode = async (url: string): Promise<string | null> => {
      const root = await render(url);
      const attribute = find(root, '.page').getAttribute('data-mode');

      fixture.destroy();
      TestBed.resetTestingModule();

      return attribute;
    };

    expect(await mode('/')).toBe('workspace');
    expect(await mode('/contact/requests')).toBe('workspace');
    expect(await mode('/contact/requests/42')).toBe('reading');
    expect(await mode('/profile')).toBe('form');
  });

  it('lists only the areas the permissions allow, in their order', async () => {
    const contact = await render('/', ['admin.access', 'contact.read']);

    expect(labels(contact, TOP)).toEqual(['Dashboard', 'Contact']);
    expect(contact.querySelector('.sidebar [aria-label="Settings"]')).toBeNull();

    TestBed.resetTestingModule();
    const admin = await render('/');

    expect(labels(admin, TOP)).toEqual([
      'Dashboard',
      'Content',
      'Media',
      'Contact',
      'Newsletter',
      'Statistics',
      'E-mail',
      'Users',
      'Settings',
      'Modules',
    ]);
    expect(admin.querySelector('.sidebar .group')).toBeNull();
    expect(contact.querySelector('.group')).toBeNull();
  });

  describe('homes (issue 2070)', () => {
    const home = (root: HTMLElement, name: string): HTMLButtonElement =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('.sidebar button.home-head')).find(
        button => button.querySelector('.label')?.textContent === name,
      ) ?? find<HTMLButtonElement>(root, '.no-such-home');
    const entries = (root: HTMLElement): string[] => labels(root, '.sidebar .entries a .label');

    it('opens the home of the active page by itself and leaves the others closed', async () => {
      const root = await render('/contact/requests/42');

      expect(home(root, 'Contact').getAttribute('aria-expanded')).toBe('true');
      expect(home(root, 'Settings').getAttribute('aria-expanded')).toBe('false');
      expect(entries(root)).toEqual(['Contact requests', 'Settings']);
      const inbox = find(root, '.sidebar .entries a[href="/contact/requests"]');
      axe.setup(document);
      try {
        expect(axe.commons.text.accessibleText(inbox)).toContain(find(inbox, '.label').textContent);
      } finally {
        axe.teardown();
      }
      expect(find(root, '.sidebar .entries a[aria-current="page"] .label').textContent).toBe(
        'Contact requests',
      );
    });

    it('opens and closes a home by its button', async () => {
      const root = await render('/');

      expect(entries(root)).toEqual([]);
      home(root, 'Settings').click();
      await settle(fixture);

      expect(home(root, 'Settings').getAttribute('aria-expanded')).toBe('true');
      expect(entries(root)).toContain('Website');

      home(root, 'Settings').click();
      await settle(fixture);

      expect(entries(root)).toEqual([]);
    });

    it('starts after a reload with the home of the current page open and nothing else, whatever an earlier visit left', async () => {
      localStorage.setItem(
        'bx_admin_nav_open',
        JSON.stringify(['settings', 'contact', 'newsletter']),
      );
      const root = await render('/contact/requests');

      expect(home(root, 'Contact').getAttribute('aria-expanded')).toBe('true');
      expect(home(root, 'Settings').getAttribute('aria-expanded')).toBe('false');
    });

    it('shows the same tree in the drawer as in the sidebar, with no group headings', async () => {
      const root = await render('/settings/website');
      const sidebar = labels(root, '.sidebar .home-head .label, .sidebar .entries a .label');

      find(root, 'header button.menu').click();
      await settle(fixture);
      const drawer = find(root, 'dialog nav');

      expect(labels(drawer, '.home-head .label, .entries a .label')).toEqual(sidebar);
      expect(drawer.querySelector('button[aria-expanded="true"] .label')?.textContent).toBe(
        'Settings',
      );
      expect(root.querySelector('.group')).toBeNull();
    });
  });

  describe('counts (issue 2070)', () => {
    it('counts the new contact requests and the failed mails beside their entries', async () => {
      const root = await render('/email/outbox');

      // the home of the page is open and shows the entry's own count; the closed home shows its sum
      expect(labels(root, '.sidebar .entries .count')).toEqual(['2']);
      expect(labels(root, '.sidebar .home-head .count')).toEqual(['1']);
      expect(labels(root, '.sidebar .entries .sr-only')).toEqual(['2 failed']);
      const link = find(root, '.sidebar .entries a');

      expect(link.textContent).not.toContain('failed');
      expect(
        root.ownerDocument.getElementById(link.getAttribute('aria-describedby') ?? '')?.textContent,
      ).toBe('2 failed');
      expect(find(root, '.sidebar .entries .count').getAttribute('data-tone')).toBe('error');
      expect(contactList).toHaveBeenCalledWith({ status: 'open', limit: 1 });
      expect(outboxList).toHaveBeenCalledWith({ sending: 'failed', limit: 1 });
    });

    it('describes a closed home by its sum with the word of the count', async () => {
      const root = await render('/');

      expect(labels(root, '.sidebar .home-head .count')).toEqual(['1', '2']);
      expect(labels(root, '.sidebar li.home > .sr-only')).toEqual([
        'Contact, 1 new',
        'E-mail, 2 failed',
      ]);
    });

    it('asks only for what the account may read', async () => {
      await render('/', ['admin.access', 'contact.read']);

      expect(contactList).toHaveBeenCalledTimes(1);
      expect(outboxList).not.toHaveBeenCalled();
    });

    it('shows no badge for zero or when the count cannot be read', async () => {
      contactList.mockReturnValueOnce(
        of({
          items: [],
          total: 0,
          page: 1,
          pages: 1,
          counts: { open: 0, new: 0, read: 0, done: 0, spam: 0 },
        }),
      );
      outboxList.mockReturnValueOnce(throwError(() => new ApiError(500)));
      const root = await render('/email/outbox');

      expect(root.querySelector('.sidebar .count')).toBeNull();
    });
  });

  it('marks Posts for the taxonomy page below Content and keeps the heading', async () => {
    const root = await render('/content/tags', FAKE_ADMIN.permissions, 'de');

    expect(root.querySelector('.sidebar .group')).toBeNull();
    // the taxonomy belongs to Posts: its address is one of the further addresses of that entry
    expect(find(root, '.sidebar a[aria-current="page"] .label').textContent).toBe('Beiträge');
    expect(find(root, '.sidebar button[aria-expanded="true"] .label').textContent).toBe('Inhalt');
    expect(find(root, 'main h1').textContent).toBe('Blog-Tags');
    expect(find(root, '.page').getAttribute('data-mode')).toBe('workspace');
  });

  it('shows the signed-in person in the user menu, signs out and opens the sign-in page', async () => {
    const root = await render('/');
    const logout = jest.spyOn(TestBed.inject(AuthApi), 'logout');

    expect(find(root, 'bx-menu-button.user .text').textContent).toBe(FAKE_ADMIN.displayName);

    expect(TestBed.inject(Title).getTitle()).toBe('Dashboard · Administration · Acme');

    find(root, 'bx-menu-button.user .sign-out').click();
    await settle(fixture);

    expect(logout).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(AdminSession).me()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/login?notice=signedOut');
  });

  it('stays signed in and says so when the server does not confirm the sign-out', async () => {
    const root = await render('/');

    jest
      .spyOn(TestBed.inject(AuthApi), 'logout')
      .mockReturnValue(throwError(() => new ApiError(503)));
    find(root, 'bx-menu-button.user .sign-out').click();
    await settle(fixture);

    expect(TestBed.inject(AdminSession).me()?.email).toBe(FAKE_ADMIN.email);
    expect(TestBed.inject(Router).url).toBe('/');
    expect(find(root, 'bx-toast-region').textContent).toContain('still signed in');
  });

  it('opens the own profile from the user menu, without an entry in the navigation', async () => {
    const root = await render('/');

    find(root, 'bx-menu-button.user .profile').click();
    await settle(fixture);

    expect(TestBed.inject(Router).url).toBe('/profile');
    expect(find(root, 'main h1').textContent?.trim()).toBe('My profile');
    expect(labels(root, '.sidebar nav a')).not.toContain('My profile');
  });

  it('uses the fitted account menu with keyboard navigation and returns focus on Escape', async () => {
    const root = await render('/');
    const user = find(root, 'bx-menu-button.user');
    const trigger = find(user, 'button.trigger');
    const menu = find(user, '[role="menu"]');
    const key = async (target: HTMLElement, value: string): Promise<void> => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
      await settle(fixture);
    };

    expect(find(root, 'button.help-button').getAttribute('aria-label')).toBe('Help');
    expect(find(menu, 'a.help').getAttribute('href')).toBe('/help');
    expect(menu.getAttribute('popover')).toBe('manual');
    expect(
      Array.from(menu.querySelectorAll('[role="menuitem"]'), item =>
        item.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    ).toEqual([
      'My profile',
      'Language',
      'Help',
      'View website (opens in a new tab)',
      'Style guide (opens in a new tab)',
      'Sign out',
    ]);
    trigger.focus();
    await key(trigger, 'ArrowDown');
    expect(menu.hidden).toBe(false);
    expect(root.ownerDocument.activeElement).toBe(find(user, '.profile'));
    const language = find(user, 'bx-admin-language-menu .trigger');
    await key(find(user, '.profile'), 'ArrowDown');
    expect(document.activeElement).toBe(language);
    await key(language, 'ArrowRight');
    expect(document.activeElement).toBe(find(user, 'button[lang="en"]'));
    await key(find(user, 'button[lang="en"]'), 'Escape');
    expect(document.activeElement).toBe(language);
    expect(menu.hidden).toBe(false);
    await key(language, 'ArrowRight');
    expect(document.activeElement).toBe(find(user, 'button[lang="en"]'));
    await key(find(user, 'button[lang="en"]'), 'ArrowLeft');
    expect(find(user, 'bx-admin-language-menu [role=menu]').hidden).toBe(true);
    expect(document.activeElement).toBe(language);
    expect(menu.hidden).toBe(false);
    await key(language, 'ArrowUp');
    expect(document.activeElement).toBe(find(user, '.profile'));
    await key(find(user, '.profile'), 'End');
    expect(root.ownerDocument.activeElement).toBe(find(user, '.sign-out'));
    await key(find(user, '.sign-out'), 'Escape');
    expect(menu.hidden).toBe(true);
    expect(root.ownerDocument.activeElement).toBe(trigger);
    expect(TestBed.inject(AdminSession).me()?.id).toBe(FAKE_ADMIN.id);
  });

  it.each(SUPPORTED_LOCALES)(
    'offers the website in the user menu, in the account language %s (R-32-16)',
    async locale => {
      const root = await render('/', FAKE_ADMIN.permissions, locale);
      const link = find(root, 'bx-menu-button.user a.website');

      expect(link.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        `${texts(locale).user['website']} ${externalHint(locale)}`,
      );
      expect(link.getAttribute('href')).toBe(`/${locale}`);
      expect(link.getAttribute('role')).toBe('menuitem');
      expect(link.getAttribute('tabindex')).toBe('-1');
      expect(find(root, 'bx-menu-button.user a.styleguide').getAttribute('href')).toBe(
        `/${locale}/styleguide`,
      );
    },
  );

  it('opens website and style guide in a new tab with screen reader hint', async () => {
    const root = await render('/', FAKE_ADMIN.permissions);

    const website = find(root, 'bx-menu-button.user a.website');
    expect(website.getAttribute('target')).toBe('_blank');
    expect(website.getAttribute('rel')).toContain('noopener');
    expect(website.querySelector('.visually-hidden')).not.toBeNull();

    const styleguide = find(root, 'bx-menu-button.user a.styleguide');
    expect(styleguide.getAttribute('target')).toBe('_blank');
    expect(styleguide.getAttribute('rel')).toContain('noopener');
    expect(styleguide.querySelector('.visually-hidden')).not.toBeNull();
  });

  it('names an account without a display name by its address (GET /api/me sends "")', async () => {
    const root = await render('/', FAKE_ADMIN.permissions, 'en', null, '');

    expect(find(root, 'bx-menu-button.user .text').textContent).toBe(FAKE_ADMIN.email);
  });

  it('brands the logo and the document title with the site name from /api/site', async () => {
    const root = await render('/', FAKE_ADMIN.permissions, 'en', { siteName: 'Northwind' });

    expect(find(root, '.sidebar bx-logo svg').getAttribute('aria-label')).toBe('Northwind');
    expect(TestBed.inject(Title).getTitle()).toBe('Dashboard · Administration · Northwind');
  });

  it('keeps the project name in the logo when /api/site fails', async () => {
    const root = await render('/', FAKE_ADMIN.permissions, 'en', 'error');

    expect(find(root, '.sidebar bx-logo svg').getAttribute('aria-label')).toBe('Acme');
    expect(TestBed.inject(Title).getTitle()).toBe('Dashboard · Administration · Acme');
  });

  it('links the sidebar logo, the full one and the rail mark, to the dashboard with an accessible name (#1495)', async () => {
    for (const [locale, name] of [
      ['en', 'Dashboard – Northwind'],
      ['de', 'Übersicht – Northwind'],
    ] as const) {
      TestBed.resetTestingModule();
      const root = await render('/', FAKE_ADMIN.permissions, locale, { siteName: 'Northwind' });

      for (const slot of ['.brand', '.brand-rail']) {
        const link = find(root, `.sidebar ${slot} a`);

        expect(link.getAttribute('href')).toBe('/');
        expect(link.getAttribute('aria-label')).toBe(name);
      }
    }
  });
});
