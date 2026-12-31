import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AdminContentApi, AuthApi, ModuleState, SiteApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { BlogTaxonomyApi } from '@basic/contexts/blog/api';
import { AdminCommentsApi } from '@basic/contexts/comments/api';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, of } from 'rxjs';

import { CustomerSearch } from '../../../../libs/core/contexts/customers/admin/customer-search';
import { PersonList } from '../../../../libs/core/contexts/customers/admin/person-list/person-list';
import { RegistrationList } from '../../../../libs/core/contexts/customers/admin/registration-list/registration-list';
import { MediaPicker } from '../../../../libs/core/contexts/media/admin/media/media-picker';
import { CampaignRecipients } from '../../../../libs/core/contexts/newsletter/admin/campaign-recipients/campaign-recipients';
import { BuildOutServicesDemo } from '../../../../libs/core/pages-default/styleguide/build-outs/build-out-services-demo/build-out-services-demo';
import { polyfillDialog } from '../../../../libs/core/testing/dialog';
import { activeFilters, find, plainText } from '../../../../libs/core/testing/dom';
import { settle } from '../../../../libs/core/testing/settle';

import { apiProviders } from './api.providers.fake';
import { routes } from './app.routes';

jest.mock('@project/admin', () => ({ PROJECT_ADMIN_MODULES: [] }));

/**
 * Every way a filter of an admin list becomes active, for every list with the shared toolbar (issue 2640): the search
 * and each field by hand, each parameter of the address (a link of the dashboard or another screen leads to it) and
 * what a list remembers. Each one counts on the button, has a chip that begins with the label of its field, and is
 * gone after "Clear filters".
 */
@Component({ selector: 'bx-test-frame', imports: [RouterOutlet], template: '<router-outlet />' })
class Frame {}
@Component({
  selector: 'bx-test-picker',
  imports: [MediaPicker],
  template: `<bx-media-picker [open]="true" [permissions]="permissions" userId="u" />`,
})
class PickerPage {
  protected readonly permissions = FAKE_ADMIN.permissions;
}
@Component({
  selector: 'bx-test-recipients',
  imports: [CampaignRecipients],
  template: `<bx-campaign-recipients entry="outbox" campaignId="1" campaignName="May" [sending]="sending" [open]="true" />`,
})
class RecipientsPage {
  protected readonly sending: 'failed' | '' = '';
}
@Component({
  selector: 'bx-test-failed-recipients',
  imports: [CampaignRecipients],
  template: `<bx-campaign-recipients entry="outbox" campaignId="1" campaignName="May" sending="failed" [open]="true" />`,
})
class FailedRecipientsPage {}

const TERM = '00000000-0000-4000-8000-000000000001';
const GARDEN = {
  id: TERM,
  version: 1,
  posts: 1,
  translations: [{ locale: 'en', name: 'Garden', slug: 'garden' }],
};

interface Case {
  /** The selector of the list and where it opens. */
  readonly list: string;
  readonly url?: string;
  readonly page?: Type<unknown>;
  readonly model?: 'v4';
  /** What is set there: the chips in order. Without any the list is at rest and the test sets its fields by hand. */
  readonly chips?: readonly string[];
  /** A filter whose chip stands elsewhere in the list. */
  readonly own?: string;
  readonly before?: () => void;
  /** The search is the only filter; its other fields are the order. */
  readonly searchOnly?: true;
}
const at = (list: string, url: string, ...chips: string[]): Case => ({ list, url, chips });
const v4 = (list: string, url: string, ...chips: string[]): Case => ({
  ...at(list, url, ...chips),
  model: 'v4',
});

const CONTACT = 'bx-admin-contact-inbox';
const OUTBOX = 'bx-admin-outbox';
const MEDIA = 'bx-media-browser';
const COMMENTS = 'bx-admin-comments';
const SUBSCRIBERS = 'bx-admin-newsletter-subscribers';
const CUSTOMERS = 'bx-customer-list';
/** The customers of the person model have the address of the list above; which of the two a site shows it asks its server. */
const PEOPLE = 'bx-person-list';
const REGISTRATIONS = 'bx-registration-list';
const V4 = 'bx-admin-page-list';
const V3 = 'bx-admin-content';
const RECIPIENTS = 'bx-campaign-recipients';

/** The lists at rest: every field is set by hand. */
const LISTS: readonly Case[] = [
  at(CONTACT, '/contact/requests'),
  at(OUTBOX, '/email/outbox'),
  at(MEDIA, '/media'),
  { list: MEDIA, page: PickerPage },
  v4(COMMENTS, '/comments'),
  at(SUBSCRIBERS, '/newsletter/subscribers'),
  at(CUSTOMERS, '/customers'),
  { list: PEOPLE, page: PersonList },
  { list: REGISTRATIONS, page: RegistrationList, searchOnly: true },
  at('bx-admin-users', '/users'),
  v4(V4, '/content/pages'),
  v4(V4, '/content/posts'),
  v4(V4, '/content/blocks'),
  at(V3, '/content/pages'),
  at(V3, '/content/posts'),
  at(V3, '/content'),
  { list: RECIPIENTS, page: RecipientsPage },
  { list: 'bx-build-out-services-demo', page: BuildOutServicesDemo },
];

/** Addresses, links and remembered states. */
const SET: readonly Case[] = [
  // the link of the dashboard, alone and with a search
  { ...at(CONTACT, '/contact/requests?status=read'), own: 'Only in progress' },
  {
    ...at(CONTACT, '/contact/requests?status=read&search=roof', 'Search: roof'),
    own: 'Only in progress',
  },
  at(CONTACT, '/contact/requests?answers=unmatched', 'Unmatched answers'),
  at(
    CONTACT,
    '/contact/requests?search=roof&assignment=unassigned&from=2026-01-05&to=soon',
    'Search: roof',
    'Assigned to: Unassigned',
    'Received from: 5 Jan 2026',
    'Received until: soon',
  ),
  at(
    OUTBOX,
    '/email/outbox?q=quote&kind=contact-reply&from=2026-01-05&to=soon',
    'Search recipient or subject: quote',
    'Type: Contact reply',
    'Sent from: 5 Jan 2026',
    'Sent until: soon',
  ),
  at(MEDIA, '/media?released=false', 'Release status: Not released'),
  at(
    MEDIA,
    '/media?q=lake&released=true&scope=subtree',
    'Search images: lake',
    'Release status: Released',
    'Search scope: Include subfolders',
  ),
  at(MEDIA, '/media?trashed=true&q=lake', 'Search images: lake', 'Library view: Trash'),
  v4(COMMENTS, '/comments?post=x&view=all', 'Post: Post deleted or unavailable'),
  v4(
    COMMENTS,
    '/comments?search=hi&language=de&author=guest',
    'Search name, e-mail or comment: hi',
    'Language: German',
    'Author: Guest',
  ),
  at(
    SUBSCRIBERS,
    '/newsletter/subscribers?search=ada&status=confirmed&locale=de&list=gone&from=2026-01-05&to=soon',
    'Search by address: ada',
    'Status: Confirmed',
    'Language: Deutsch',
    'List: gone',
    'Signed up from: 5 Jan 2026',
    'Signed up until: soon',
  ),
  at(CUSTOMERS, '/customers?locale=de', 'Language: German'),
  {
    ...at(CUSTOMERS, '/customers', 'Search by name or e-mail: ada'),
    before: () => {
      const { value } = TestBed.inject(CustomerSearch);
      TestBed.tick();
      value.set('ada');
    },
  },
  { ...at(PEOPLE, '/customers?locale=de', 'Language: German'), page: PersonList },
  {
    ...at(PEOPLE, '/customers', 'Number, name, company, e-mail or phone: ada'),
    page: PersonList,
    before: () => {
      const { value } = TestBed.inject(CustomerSearch);
      TestBed.tick();
      value.set('ada');
    },
  },
  v4(
    V4,
    '/content/pages?search=bread&type=listing&state=draft&language=pl',
    'Search pages: bread',
    'Type: Listing',
    'Status: Draft',
    'Language: Polski',
  ),
  v4(
    V4,
    `/content/posts?search=bread&state=draft&language=pl&category=${TERM}&tag=${TERM}`,
    'Search content: bread',
    'Status: Draft',
    'Language: Polski',
    'Category: Garden',
    'Tag: Garden',
  ),
  v4(
    V4,
    '/content/blocks?search=bread&usage=used&state=draft&language=pl',
    'Search contents: bread',
    'Use: Used on pages',
    'Status: Draft',
    'Language: Polski',
  ),
  at(
    V3,
    '/content/pages?q=bread&status=draft&language=pl&notPlaced=1',
    'Search content: bread',
    'Status: Draft',
    'Translation language: Polski',
    'Without placement: Yes',
  ),
  at(
    V3,
    `/content/posts?q=bread&status=draft&language=pl&tag=${TERM}`,
    'Tag: Garden',
    'Search content: bread',
    'Status: Draft',
    'Translation language: Polski',
  ),
  // here the kind is a filter, and saved addresses keep it
  at(V3, '/content?notPlaced=1', 'Type: Page', 'Without placement: Yes'),
  v4(V4, '/content/pages?type=post', 'Type: Post'),
  // from the outbox: only what failed
  { list: RECIPIENTS, page: FailedRecipientsPage, chips: ['Sending: Not sent'] },
];

describe('the filters of every admin list', () => {
  beforeAll(polyfillDialog);

  afterEach(() => sessionStorage.clear());

  let harness: RouterTestingHarness;
  const root = (): HTMLElement => harness.fixture.nativeElement as HTMLElement;
  /** Lazy pages, answers of the fakes and pauses while typing: until the state is there. */
  async function until(done: () => boolean): Promise<void> {
    for (let turn = 0; turn < 60 && !done(); turn++) {
      await settle(harness.fixture);
      if (!done()) await new Promise(wait => setTimeout(wait, 20));
    }
  }
  async function open({ url = '/', page, model, before, list }: Case): Promise<void> {
    const frame = routes[0];
    if (frame === undefined) throw new Error('Missing frame route');
    const contentModel = model ?? 'v3';
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(
          page
            ? [{ path: '**', component: page }]
            : [{ ...frame, loadComponent: undefined, component: Frame }],
        ),
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
        ...apiProviders,
        { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
        {
          provide: SiteApi,
          useValue: { get: () => of({ contentModel, defaultLocale: 'en', locales: ['en', 'de'] }) },
        },
        {
          provide: AdminCommentsApi,
          useValue: { list: () => of({ items: [], total: 0, page: 1, pages: 1, counts: {} }) },
        },
        {
          provide: AdminContentApi,
          useValue: { list: () => of({ items: [], total: 0, page: 1, pages: 1 }) },
        },
        {
          provide: BlogTaxonomyApi,
          useValue: { list: () => of({ items: [GARDEN] }), get: () => of(GARDEN) },
        },
        { provide: ModuleState, useValue: { active: () => true, adopt: () => undefined } },
        {
          provide: AdminSession,
          useValue: {
            me: signal({ ...FAKE_ADMIN, contentModel }),
            generation: signal(1),
            permissions: signal(new Set(FAKE_ADMIN.permissions)),
            can: () => true,
            clear: () => undefined,
          },
        },
      ],
    });
    await TestBed.inject(AdminLanguage).follow('en');
    // the fakes answer a signed-in account only
    const auth = TestBed.inject(AuthApi);
    const token = await firstValueFrom(auth.formToken('login'));
    await firstValueFrom(
      auth.login({ ...token, hp: '', email: 'admin@example.com', password: 'fake-password' }),
    );
    before?.();
    harness = await RouterTestingHarness.create(url);
    await until(
      () =>
        root().querySelector(`${list} bx-list-filters`) !== null &&
        activeFilters(root()).button !== '' &&
        Array.from(root().querySelectorAll('bx-list-filters .fields select')).every(
          select => (select as HTMLSelectElement).options.length > 1,
        ),
    );
  }
  const button = (count: number): string =>
    count === 0 ? 'Filters' : `Filters (${String(count)})`;
  const shown = (chips: readonly string[], extra = 0): object => ({
    chips: [...chips],
    button: button(chips.length + extra),
  });
  /** "Clear filters" above the entries; the dialog of the phone has the same action. */
  async function clear(): Promise<void> {
    const press = Array.from(
      root().querySelectorAll<HTMLButtonElement>('bx-active-filters button'),
    ).find(element => plainText(element) === 'Clear filters');
    press?.click();
    await until(() => activeFilters(root()).button === 'Filters');
    expect(activeFilters(root())).toEqual(shown([]));
  }

  it('covers every list that has the shared filters', () => {
    const core = resolve(__dirname, '../../../../libs');
    const selectors = readdirSync(core, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith('.html'))
      .filter(file => readFileSync(join(core, file), 'utf8').includes('<bx-list-filters'))
      .map(file => readFileSync(join(core, file.replace(/html$/, 'ts')), 'utf8'))
      .map(source => /selector: '([^']+)'/.exec(source)?.[1]);

    expect([...new Set(LISTS.map(({ list }) => list))].sort()).toEqual(selectors.sort());
  });

  it.each(SET.map(row => [`${row.list} at ${row.url ?? 'its own page'}`, row] as const))(
    'counts, names and clears what is set: %s',
    async (_name, row) => {
      await open(row);
      const expected = shown(row.chips ?? [], row.own ? 1 : 0);
      await until(() => JSON.stringify(activeFilters(root())) === JSON.stringify(expected));
      expect(activeFilters(root())).toEqual(expected);
      if (row.own) {
        await until(() => root().querySelector('.count-row bx-chip') !== null);
        expect(plainText(find(root(), '.count-row bx-chip'))).toBe(row.own);
      }
      await clear();
      expect(root().querySelector('.count-row bx-chip')).toBeNull();
    },
    20_000,
  );

  it.each(LISTS.map(row => [`${row.list} at ${row.url ?? 'its own page'}`, row] as const))(
    'counts, names and clears every field that is set by hand: %s',
    async (_name, row) => {
      await open(row);
      const rest = row.chips ?? [];
      expect(activeFilters(root())).toEqual(shown(rest));
      const fields = (): HTMLElement[] =>
        Array.from(root().querySelectorAll<HTMLElement>('bx-list-filters .fields bx-form-field'));
      const names = fields().map(field => plainText(field.querySelector('label')));
      const tried: string[] = [];
      for (const name of names) {
        // the order of a list is none, and the type leads to another list
        if (/^(Sort by|Order|Direction|Sort direction|Type)$/.test(name) && row.list !== OUTBOX)
          continue;
        const select = fields()
          .find(field => plainText(field.querySelector('label')) === name)
          ?.querySelector('select');
        const option = Array.from(select?.options ?? []).find(
          entry => entry.value !== select?.value && !entry.disabled,
        );
        if (!select || !option) continue;
        const label = plainText(option).replace(/ \(.*\)$/, '');
        const usual = select.value;
        select.value = option.value;
        select.dispatchEvent(new Event('change'));
        await until(() => activeFilters(root()).chips.length === rest.length + 1);
        const { chips, button: opener } = activeFilters(root());
        expect(chips.filter(chip => !rest.includes(chip))).toEqual([
          expect.stringMatching(/^[^:]+: ./),
        ]);
        expect(chips.at(-1)?.startsWith(name + ': ')).toBe(true);
        expect(chips.at(-1)).toContain(label);
        expect(opener).toBe(button(rest.length + 1));
        tried.push(name);
        await clear();
        if (rest.length > 0) await open(row);
        else expect(select.value).toBe(usual);
      }
      const search = root().querySelector<HTMLInputElement>('bx-list-filters .search input');
      if (search) {
        search.value = 'bread';
        search.dispatchEvent(new Event('input'));
        find<HTMLButtonElement>(
          root(),
          'bx-list-filters .submit button, bx-list-filters .search button[type=submit], bx-list-filters .search button',
        ).click();
        await until(() => activeFilters(root()).chips.length === rest.length + 1);
        expect(activeFilters(root()).chips.at(-1)).toContain('bread');
        tried.push('search');
        await clear();
      }
      if (row.searchOnly) expect(tried).toEqual(['search']);
      else expect(tried.length).toBeGreaterThan(1);
    },
    30_000,
  );
});
