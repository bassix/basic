import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, type Route, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MeApi, ModuleState, OutboxApi, SiteApi } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminCommentsApi } from '@basic/contexts/comments/api';
import { ContactRequestsApi } from '@basic/contexts/contact';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of } from 'rxjs';

import { polyfillDialog } from '../../../../libs/core/testing/dialog';
import { settle } from '../../../../libs/core/testing/settle';

import { routes } from './app.routes';

jest.mock('@project/admin', () => ({ PROJECT_ADMIN_MODULES: [] }));

@Component({ selector: 'bx-test-page', template: '' })
class Page {
  public canLeave(): boolean {
    return true;
  }
}

/** The production route table with every page replaced by an empty one: guards, data and addresses stay real. */
async function stubbed(children: readonly Route[]): Promise<Route[]> {
  return Promise.all(
    children.map(async route => {
      const lazy = typeof route.loadChildren === 'function' ? await route.loadChildren() : [];
      const own = route.children ?? (Array.isArray(lazy) ? lazy : []);
      const { loadChildren: _lazy, loadComponent: _component, ...rest } = route;
      void _lazy;
      void _component;

      const below = await stubbed(own);

      return {
        ...rest,
        ...(route.component !== undefined || route.loadComponent !== undefined
          ? { component: Page }
          : {}),
        ...(below.length === 0 ? {} : { children: below }),
      };
    }),
  );
}

async function open(url: string, contentModel: 'v3' | 'v4'): Promise<RouterTestingHarness> {
  const frame = routes[0];
  if (frame === undefined) throw new Error('Missing frame route');
  const { AdminFrame } = await import('@basic/features/admin-layout');
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([
        {
          ...frame,
          loadComponent: undefined,
          component: AdminFrame,
          children: await stubbed(frame.children ?? []),
        },
      ]),
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
      {
        provide: ContactRequestsApi,
        useValue: {
          list: () => of({ items: [], total: 0, page: 1, pages: 1, counts: { new: 0 } }),
        },
      },
      {
        provide: OutboxApi,
        useValue: { list: () => of({ items: [], total: 0, page: 1, pages: 1 }) },
      },
      { provide: AdminCommentsApi, useValue: { list: () => of({ counts: { pending: 0 } }) } },
      { provide: SiteApi, useValue: { get: () => of({ contentModel }) } },
      { provide: MeApi, useValue: { update: () => of(FAKE_ADMIN) } },
      { provide: ModuleState, useValue: { active: () => true, adopt: () => undefined } },
      {
        provide: AdminSession,
        useValue: {
          me: () => ({ ...FAKE_ADMIN, contentModel }),
          can: () => true,
          clear: () => undefined,
        },
      },
    ],
  });
  polyfillDialog();
  await TestBed.inject(AdminLanguage).follow('en');
  const harness = await RouterTestingHarness.create(url);

  await settle(harness.fixture);

  return harness;
}

type Table = readonly (readonly [label: string, address: string])[];

/** Every entry of the sidebar with the address a person lands on, written out by hand for each content model. */
const SIDEBAR: Record<'v3' | 'v4', Table> = {
  v3: [
    ['Pages', '/content/pages'],
    ['Posts', '/content/posts'],
    ['Structure', '/content/structure'],
    ['Contact requests', '/contact/requests'],
    ['Subscribers', '/newsletter/subscribers'],
    ['Lists', '/newsletter/lists'],
    ['Segments', '/newsletter/subscribers?view=segments'],
    ['Campaigns', '/newsletter/campaigns'],
    ['Outbox', '/email/outbox'],
    ['Delivery', '/email/delivery'],
    ['All settings', '/settings'],
    ['Website', '/settings/website'],
    ['Design', '/settings/design'],
    ['Legal and privacy', '/settings/legal'],
    ['Form protection', '/settings/form-protection'],
    ['Security', '/settings/security'],
  ],
  v4: [
    ['Pages', '/content/pages'],
    ['Posts', '/content/posts'],
    ['Content blocks', '/content/blocks'],
    ['Structure', '/content/structure'],
    ['Contact requests', '/contact/requests'],
    ['Moderation', '/comments'],
    ['Subscribers', '/newsletter/subscribers'],
    ['Lists', '/newsletter/lists'],
    ['Segments', '/newsletter/subscribers?view=segments'],
    ['Campaigns', '/newsletter/campaigns'],
    ['Outbox', '/email/outbox'],
    ['Delivery', '/email/delivery'],
    ['All settings', '/settings'],
    ['Website', '/settings/website'],
    ['Design', '/settings/design'],
    ['Legal and privacy', '/settings/legal'],
    ['Form protection', '/settings/form-protection'],
    ['Security', '/settings/security'],
  ],
};

/** The homes that open from their own button, and the links that are no entry of a home. */
const SINGLES: Table = [
  ['Dashboard', '/'],
  ['Media', '/media'],
  ['Customers', '/customers'],
  ['Users', '/users'],
  ['Modules', '/modules'],
];

/** The steps of the breadcrumb of a page that lead somewhere, by hand: what a click on each must reach. */
const CRUMBS: readonly (readonly [model: 'v3' | 'v4', start: string, steps: Table])[] = [
  [
    'v3',
    '/content/tags',
    [
      ['Dashboard', '/'],
      ['Posts', '/content/posts'],
    ],
  ],
  [
    'v4',
    '/content/categories',
    [
      ['Dashboard', '/'],
      ['Posts', '/content/posts'],
    ],
  ],
  [
    'v4',
    '/contact/requests/abc',
    [
      ['Dashboard', '/'],
      ['Contact requests', '/contact/requests'],
    ],
  ],
  ['v4', '/newsletter/lists', [['Dashboard', '/']]],
  ['v4', '/email/settings', [['Dashboard', '/']]],
];

/**
 * The tabs of the pages that put their view in the address, by hand: the frame (highlighted entry, heading, phone title and parent
 * breadcrumbs) follows the view. Tabs that show one kind of object in several states keep the entry of the list;
 * the tabs that show another kind of object (Subscribers, Lists, Segments) are entries of their own.
 */
const TABS: readonly (readonly [address: string, entry: string, heading: string])[] = [
  ['/users', 'Users', 'Users'],
  ['/users?view=active', 'Users', 'Users'],
  ['/users?view=pending', 'Users', 'Users'],
  ['/users?view=deactivated', 'Users', 'Users'],
  ['/users?view=trash', 'Users', 'Users'],
  ['/newsletter/subscribers', 'Subscribers', 'Subscribers'],
  ['/newsletter/subscribers?view=subscribers', 'Subscribers', 'Subscribers'],
  ['/newsletter/lists', 'Lists', 'Lists'],
  ['/newsletter/subscribers?view=segments', 'Segments', 'Segments'],
  ['/contact/requests', 'Contact requests', 'Contact requests'],
  ['/contact/requests?status=new', 'Contact requests', 'Contact requests'],
  ['/contact/requests?status=done', 'Contact requests', 'Contact requests'],
  ['/contact/requests?status=spam', 'Contact requests', 'Contact requests'],
  ['/contact/requests?status=trash', 'Contact requests', 'Contact requests'],
  ['/email/outbox', 'Outbox', 'Outbox'],
  ['/email/outbox?view=problems', 'Outbox', 'Outbox'],
  ['/email/outbox?view=waiting', 'Outbox', 'Outbox'],
  ['/email/outbox?view=sent', 'Outbox', 'Outbox'],
  ['/email/outbox?view=copy', 'Outbox', 'Outbox'],
];

const MODELS = ['v3', 'v4'] as const;

/** Opens every home of the sidebar so that all its entries are rendered. */
async function openHomes(harness: RouterTestingHarness): Promise<void> {
  const root = harness.fixture.nativeElement as HTMLElement;

  for (const button of Array.from(
    root.querySelectorAll<HTMLButtonElement>('.sidebar button.home-head[aria-expanded="false"]'),
  )) {
    button.click();
  }
  await settle(harness.fixture);
}

async function follow(
  harness: RouterTestingHarness,
  start: string,
  pick: () => HTMLAnchorElement | undefined,
): Promise<string> {
  await harness.navigateByUrl(start);
  await settle(harness.fixture);
  const link = pick();

  if (link === undefined) throw new Error(`No link to follow from ${start}`);
  const label = link.querySelector('.label')?.textContent.trim();
  if (label) expect(link.getAttribute('aria-label') ?? link.textContent).toContain(label);
  link.click();
  await harness.fixture.whenStable();
  await settle(harness.fixture);

  return TestBed.inject(Router).url;
}

describe.each(MODELS)('links of the admin frame (content model %s)', model => {
  it('takes every entry of the sidebar to its address and no other', async () => {
    const harness = await open('/', model);
    const root = harness.fixture.nativeElement as HTMLElement;
    const reached: [string, string][] = [];

    for (const [label] of [...SINGLES, ...SIDEBAR[model]]) {
      await harness.navigateByUrl('/');
      await settle(harness.fixture);
      await openHomes(harness);
      reached.push([
        label,
        await follow(harness, '/', () =>
          Array.from(root.querySelectorAll<HTMLAnchorElement>('.sidebar nav a')).find(
            link => link.textContent.trim() === label,
          ),
        ),
      ]);
    }

    expect(reached).toEqual([...SINGLES, ...SIDEBAR[model]]);
  });

  it('takes every breadcrumb step that is a link to its address', async () => {
    for (const [scenario, start, steps] of CRUMBS.filter(([m]) => m === model)) {
      TestBed.resetTestingModule();
      const harness = await open(start, scenario);
      const root = harness.fixture.nativeElement as HTMLElement;
      const rendered = Array.from(root.querySelectorAll('bx-breadcrumbs a')).map(link =>
        link.textContent.trim(),
      );
      const reached: [string, string][] = [];

      expect(rendered).toEqual(steps.map(([label]) => label));
      for (const [label] of steps) {
        reached.push([
          label,
          await follow(harness, start, () =>
            Array.from(root.querySelectorAll<HTMLAnchorElement>('bx-breadcrumbs a')).find(
              link => link.textContent.trim() === label,
            ),
          ),
        ]);
      }

      expect({ start, reached }).toEqual({ start, reached: steps });
    }
  });
});

it.each(MODELS)(
  'follows the tab in the address: entry, heading and breadcrumb (content model %s)',
  async model => {
    for (const [address, entry, heading] of TABS) {
      TestBed.resetTestingModule();
      const harness = await open(address, model);
      const root = harness.fixture.nativeElement as HTMLElement;
      const text = (selector: string): string | undefined =>
        root.querySelector(selector)?.textContent.replace(/\s+/g, ' ').trim();

      expect({
        address,
        entry: text(
          entry === 'Users'
            ? '.sidebar a.home-head[aria-current="page"] .label'
            : '.sidebar .entries a[aria-current="page"] .label',
        ),
        heading: text('main h1'),
        phone: text('header .phone-title'),
        parents: Array.from(root.querySelectorAll('bx-breadcrumbs li'), li =>
          li.textContent.trim(),
        ),
        currentCrumb: text('bx-breadcrumbs [aria-current="page"]'),
      }).toEqual({
        address,
        entry,
        heading,
        phone: heading,
        parents:
          entry === 'Users'
            ? ['Dashboard']
            : [
                'Dashboard',
                entry === 'Contact requests'
                  ? 'Contact'
                  : entry === 'Outbox'
                    ? 'E-mail'
                    : 'Newsletter',
              ],
        currentCrumb: undefined,
      });
    }
  },
);

describe('links of the flyout on the rail', () => {
  const originalMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  const style = document.documentElement.style;

  beforeEach(() => {
    style.setProperty('--bx-breakpoint-xl', '80rem');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({
        matches: true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  });

  afterEach(() => {
    style.removeProperty('--bx-breakpoint-xl');
    if (originalMedia) Object.defineProperty(window, 'matchMedia', originalMedia);
    else Reflect.deleteProperty(window, 'matchMedia');
  });

  it.each(MODELS)('takes every entry of a home to its address (content model %s)', async model => {
    const harness = await open('/', model);
    const root = harness.fixture.nativeElement as HTMLElement;
    const reached: [string, string][] = [];

    expect(root.querySelector('.sidebar bx-admin-nav')?.hasAttribute('data-rail')).toBe(true);
    // Adjacent entries usually share a home. Start there to avoid reopening every earlier flyout.
    let start = 0;
    for (const [label] of SIDEBAR[model]) {
      await harness.navigateByUrl('/');
      await settle(harness.fixture);
      const homes = Array.from(
        root.querySelectorAll<HTMLButtonElement>('.sidebar button.home-head'),
      );
      let found: HTMLAnchorElement | undefined;

      for (const home of [...homes.slice(start), ...homes.slice(0, start)]) {
        home.click();
        await settle(harness.fixture);
        found = Array.from(document.body.querySelectorAll<HTMLAnchorElement>('.flyout a')).find(
          link => link.textContent.replace(/\s+/g, ' ').trim().startsWith(label),
        );
        if (found !== undefined) {
          start = homes.indexOf(home);
          break;
        }
        home.click();
        await settle(harness.fixture);
      }
      if (found === undefined) throw new Error(`No flyout entry ${label}`);
      found.click();
      await harness.fixture.whenStable();
      await settle(harness.fixture);
      reached.push([label, TestBed.inject(Router).url]);
    }

    expect(reached).toEqual(SIDEBAR[model]);
  });
});
