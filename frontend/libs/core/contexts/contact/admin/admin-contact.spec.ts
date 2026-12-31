import { execFileSync } from 'node:child_process';

import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { type AdminMe, ApiError, AuthApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS, FAKE_CONTACT, type FakeApiOptions } from '@basic/api/fake';
import { Table, ToastRegion, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { FakeContactRequestsApi } from '@basic/contexts/contact/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import {
  AdminListPreferences,
  AdminNavBadges,
  AdminPageLabel,
  confirmLeave,
} from '@basic/features/admin-layout';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { delay, firstValueFrom, map, of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { activeFilters, find, removeFilter } from '../../../testing/dom';
import {
  CONTACT_CONVERSATION_BATCH_SIZE,
  type ContactConversationItem,
  type ContactConversationPage,
  ContactRepliesApi,
  type ContactReply,
  type ContactRequestDetail,
  type ContactRequestPage,
  type ContactRequestSummary,
  ContactRequestsApi,
  conversationEntryKey,
} from '../api';

import { AdminContactDetail } from './admin-contact-detail/admin-contact-detail';
import { AdminContactInbox } from './admin-contact-inbox/admin-contact-inbox';
import { CONTACT_INBOX_LIST_ID, CONTACT_INBOX_PROFILE } from './contact-data';

/** Public test surface for the inbox's protected template controls. */
interface InboxControls {
  resize: AdminContactInbox['resize'];
  chooseAssignment: AdminContactInbox['chooseAssignment'];
  filterDate: AdminContactInbox['filterDate'];
  search: AdminContactInbox['search'];
  chooseSort: AdminContactInbox['chooseSort'];
  choose: AdminContactInbox['choose'];
  removeChip: AdminContactInbox['removeChip'];
  reset: AdminContactInbox['reset'];
  selectedIds: AdminContactInbox['selectedIds'];
  confirm: AdminContactInbox['confirm'];
  confirming: AdminContactInbox['confirming'];
  bulkResult: AdminContactInbox['bulkResult'];
  applyBulk: AdminContactInbox['applyBulk'];
  bulkBusy: AdminContactInbox['bulkBusy'];
  refresh: AdminContactInbox['refresh'];
  requests: AdminContactInbox['requests'];
  setSelection: AdminContactInbox['setSelection'];
}

/** The control in the head of the table, as a person uses it. */
function selectPage(): void {
  find<HTMLInputElement>(
    harness.fixture.nativeElement as HTMLElement,
    'input[data-select-all]',
  ).click();
}

const ROUTES: Routes = [
  {
    path: 'contact/requests',
    children: [
      { path: '', component: AdminContactInbox },
      { path: ':id', component: AdminContactDetail, canDeactivate: [confirmLeave] },
    ],
  },
];

/** Ids of the fake's samples: Mila (new, newest), Emma (read), Noah (done), Cheap Pills (spam). */
const MILA = '00000000-0000-4000-9000-000000000001';
const EMMA = '00000000-0000-4000-9000-000000000008';
const NOAH = '00000000-0000-4000-9000-000000000009';
const SPAM = '00000000-0000-4000-9000-000000000010';

let harness: RouterTestingHarness;
let fixture: ComponentFixture<unknown>;
let api: FakeContactRequestsApi;

async function update(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve));
  }
  fixture.detectChanges();
}

async function open(
  url: string,
  account: AdminMe = FAKE_CONTACT,
  options: FakeApiOptions = { delayMs: 0, failWith: null },
  locale: Locale = 'en',
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter(ROUTES),
      provideLocationMocks(),
      { provide: AdminNavBadges, useValue: { refresh: jest.fn().mockResolvedValue(undefined) } },
      { provide: AuthApi, useValue: { me: () => of(account) } },
      { provide: ContactRequestsApi, useClass: FakeContactRequestsApi },
      { provide: FAKE_API_OPTIONS, useValue: options },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminSession).load();
  await TestBed.inject(AdminLanguage).choose(locale);
  api = TestBed.inject(ContactRequestsApi) as FakeContactRequestsApi;
  harness = await RouterTestingHarness.create();
  fixture = harness.fixture;
  await harness.navigateByUrl(url);
  await update();

  return fixture.nativeElement as HTMLElement;
}

const texts = (root: ParentNode, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector)).map(element => element.textContent?.trim() ?? '');
const press = async (root: ParentNode, text: string): Promise<void> => {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('bx-button button')).find(
    item => item.querySelector('.text')?.textContent?.trim() === text,
  );

  if (found === undefined) {
    throw new Error(`no button ${text}`);
  }

  found.click();
  await update();
};
const toasts = (): string[] =>
  TestBed.inject(ToastService)
    .toasts()
    .map(toast => toast.message);

beforeAll(polyfillDialog);
afterEach(() => {
  localStorage.clear();
  jest.restoreAllMocks();
});

describe('AdminContactInbox', () => {
  it('orders fake activity by unread reply, update, receipt and ID', async () => {
    await open('/contact/requests');
    const ids = (await firstValueFrom(api.list())).items
      .slice(0, 5)
      .map(item => item.id)
      .sort();
    const earlier = '2026-12-01T10:00:00Z';
    const later = '2026-12-02T10:00:00Z';
    for (const [index, id] of ids.entries()) {
      const row = await firstValueFrom(api.get(id));
      Object.assign(row, {
        name: 'Ordering fixture',
        status: 'new',
        createdAt: index === 2 ? later : earlier,
        unreadReply: index === 4,
        replyUpdatedAt: index === 4 ? earlier : index === 3 ? later : undefined,
      });
    }
    const result = await firstValueFrom(
      api.list({ status: 'activity', search: 'Ordering fixture' }),
    );
    expect(result.items.map(item => item.id)).toEqual([ids[4], ids[3], ids[2], ids[0], ids[1]]);
  });

  it('keeps keyboard focus on the new tab and in the search field when selection is reset', async () => {
    const root = await open('/contact/requests');
    document.body.append(root);
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    selectPage();
    await update();
    const tabs = root.querySelectorAll<HTMLButtonElement>('[role=tab]');
    const first = tabs[0];
    const second = tabs[1];
    if (!first || !second) throw new Error('Missing inbox tabs');
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await update();
    expect(document.activeElement).toBe(second);
    expect(second.getAttribute('aria-selected')).toBe('true');
    selectPage();
    await update();
    const search = find<HTMLInputElement>(root, 'bx-search-field input');
    search.focus();
    search.value = 'Emma';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    find<HTMLFormElement>(root, 'bx-search-field form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await update();
    expect(TestBed.inject(Router).url).toContain('search=Emma');
    expect(component.selectedIds()).toEqual([]);
    expect(document.activeElement).toBe(search);
  });

  it('keeps customer scope over unmatched answers and writes only visible selections', async () => {
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
    const url = '/contact/requests?status=all&search=Mila&customer=' + MILA + '&member=' + NOAH;
    await open(url + '&answers=unmatched');
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ customer: MILA, member: NOAH, status: 'all', search: 'Mila' }),
    );
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    const write = jest.spyOn(api, 'markSpam');
    component.setSelection([MILA, EMMA, MILA]);
    component.confirm('spam');
    await component.applyBulk();
    await update();
    expect(write.mock.calls.map(([id]) => id)).toEqual([MILA]);
  });

  it('passes the customer and member from the link to the list', async () => {
    const customer = '018f0000-0000-7000-8000-000000000001';
    const member = '018f0000-0000-7000-8000-000000000002';
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
    await open('/contact/requests?customer=' + customer + '&member=' + member + '&status=all');
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ customer, member, status: 'all' }),
    );
    expect(TestBed.inject(Router).url).toContain('member=' + member);
  });

  it.each([
    ['20', 50, 20],
    ['25', 20, 25],
    ['50', 25, 50],
    [null, 25, 25],
    [null, undefined, 20],
    ['100', 25, 25],
    ['0', 25, 25],
    ['25.0', 25, 25],
    ['2e1', 25, 25],
    ['9999999', 25, 25],
    ['20&size=50', 25, 25],
  ])(
    'resolves URL %p over preference %p to %p without duplicate initial fetches',
    async (size, saved, expected) => {
      jest.spyOn(AdminListPreferences.prototype, 'read').mockReturnValue(saved);
      const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
      const root = await open(
        '/contact/requests?page=1' + (size ? '&size=' + size : '') + '#inbox',
      );
      expect(list).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenLastCalledWith({ status: 'open', page: 1, limit: expected });
      expect(
        new URL('https://local.invalid' + TestBed.inject(Router).url).searchParams.get('size'),
      ).toBe(String(expected));
      expect(TestBed.inject(Router).url).toContain('#inbox');
      expect(
        Array.from(find<HTMLSelectElement>(root, 'bx-pagination select').options).map(
          option => option.value,
        ),
      ).toEqual(['20', '25', '50']);
    },
  );

  it('keeps account/list preferences isolated and remains usable when storage is unavailable', async () => {
    await open('/contact/requests');
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.write(FAKE_CONTACT.id, CONTACT_INBOX_LIST_ID, CONTACT_INBOX_PROFILE, 25);
    preferences.write('another-account', CONTACT_INBOX_LIST_ID, CONTACT_INBOX_PROFILE, 50);
    preferences.write(FAKE_CONTACT.id, 'mail-outbox', CONTACT_INBOX_PROFILE, 50);
    const list = jest.spyOn(api, 'list');
    await harness.navigateByUrl('/contact/requests?status=done');
    await update();
    expect(list).toHaveBeenLastCalledWith({ status: 'done', page: 1, limit: 25 });
    await TestBed.inject(AdminSession).update({ ...FAKE_CONTACT, id: 'another-account' });
    await harness.navigateByUrl('/contact/requests?status=new');
    await update();
    expect(list).toHaveBeenLastCalledWith({ status: 'new', page: 1, limit: 50 });
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Unavailable');
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Unavailable');
    });
    await harness.navigateByUrl('/contact/requests?status=open');
    await update();
    expect(list).toHaveBeenLastCalledWith({ status: 'open', page: 1, limit: 20 });
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    component.resize({ page: 1, size: 25 });
    await update();
    expect(list).toHaveBeenLastCalledWith({ status: 'open', page: 1, limit: 25 });
  });

  it('changes size once from a middle page and restores history and reload URLs ahead of preferences', async () => {
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list').mockImplementation(query =>
      of({
        items: [],
        total: 120,
        page: query?.page ?? 1,
        pages: Math.ceil(120 / (query?.limit ?? 20)),
        counts: { new: 120, read: 0, done: 0, spam: 0, trash: 0 },
      }),
    );
    const root = await open('/contact/requests?status=new&page=3&size=20&assignment=mine#inbox');
    const router = TestBed.inject(Router);
    router.setUpLocationChangeListener();
    const navigate = jest.spyOn(router, 'navigate');
    const select = find<HTMLSelectElement>(root, 'bx-pagination select');
    select.value = '50';
    select.dispatchEvent(new Event('change'));
    await update();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith({
      status: 'new',
      assignment: 'mine',
      page: 1,
      limit: 50,
    });
    const latest = router.url;
    const preferences = TestBed.inject(AdminListPreferences);
    expect(preferences.read(FAKE_CONTACT.id, CONTACT_INBOX_LIST_ID, CONTACT_INBOX_PROFILE)).toBe(
      50,
    );
    const location = TestBed.inject(Location);
    location.back();
    await update();
    expect(list).toHaveBeenLastCalledWith({
      status: 'new',
      assignment: 'mine',
      page: 3,
      limit: 20,
    });
    expect(router.url).toContain('page=3&size=20');
    location.forward();
    await update();
    expect(router.url).toBe(latest);
    await harness.navigateByUrl('/contact/requests/' + EMMA);
    await update();
    await harness.navigateByUrl(
      '/contact/requests?status=new&page=3&size=20&assignment=mine#inbox',
    );
    await update();
    expect(list).toHaveBeenLastCalledWith({
      status: 'new',
      assignment: 'mine',
      page: 3,
      limit: 20,
    });
    expect(router.url).toContain('#inbox');
  });

  it('retains size and resets page for every inbox filter, sort, tab, chip and reset transition', async () => {
    jest.spyOn(FakeContactRequestsApi.prototype, 'list').mockImplementation(query =>
      of({
        items: [],
        total: 120,
        page: query?.page ?? 1,
        pages: 3,
        counts: { new: 120, read: 0, done: 0, spam: 0, trash: 0 },
      }),
    );
    await open('/contact/requests?page=3&size=50');
    const router = TestBed.inject(Router);
    const list = jest.spyOn(api, 'list');
    const filtered = { status: 'read', search: 'Emma' };
    const transitions: readonly [
      (component: InboxControls) => void,
      Readonly<Record<string, string>>,
    ][] = [
      [component => component.chooseAssignment('mine'), { ...filtered, assignment: 'mine' }],
      [
        component => component.filterDate('from', '2026-11-01'),
        { ...filtered, from: '2026-11-01' },
      ],
      [component => component.filterDate('to', '2026-11-24'), { ...filtered, to: '2026-11-24' }],
      [component => component.search('roof'), { ...filtered, search: 'roof' }],
      [
        component => component.chooseSort('oldest'),
        { ...filtered, sort: 'received', direction: 'asc' },
      ],
      [component => component.choose(2), { ...filtered, status: 'done' }],
      [component => component.removeChip(), { ...filtered, status: 'open' }],
      [component => component.reset(), { status: 'open' }],
    ];
    for (const [transition, expected] of transitions) {
      await harness.navigateByUrl('/contact/requests?status=read&page=3&size=50&search=Emma');
      await update();
      const component = harness.routeDebugElement?.componentInstance as InboxControls;
      component.selectedIds.set([MILA]);
      transition(component);
      await update();
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 50 }));
      expect(component.selectedIds()).toEqual([]);
      expect(router.parseUrl(router.url).queryParams).toEqual({
        ...expected,
        page: '1',
        size: '50',
      });
    }
  });

  it.each(['move', 'done'] as const)(
    'recovers once after %s empties the last filtered page, including zero total',
    async action => {
      let mutated = false;
      const total = (): number => (mutated ? (action === 'move' ? 0 : 50) : 51);
      const item: ContactRequestSummary = {
        id: EMMA,
        name: 'Emma',
        email: 'emma@example.invalid',
        subject: 'Brochure',
        message: 'Hello',
        status: 'read',
        createdAt: '2026-11-01T00:00:00Z',
      };
      const list = jest
        .spyOn(FakeContactRequestsApi.prototype, 'list')
        .mockImplementation(query => {
          const page = query?.page ?? 1;
          return of({
            items: page <= Math.ceil(total() / 25) ? [item] : [],
            total: total(),
            page,
            pages: Math.ceil(total() / 25),
            counts: { new: 0, read: total(), done: 0, spam: 0, trash: 0 },
          });
        });
      const root = await open(
        '/contact/requests?status=read&page=3&size=25&assignment=mine&search=Emma',
        FAKE_ADMIN,
      );
      const original = action === 'move' ? api.trash.bind(api) : api.setStatus.bind(api);
      if (action === 'move')
        jest.spyOn(api, 'trash').mockImplementation(id => {
          mutated = true;
          return (original as typeof api.trash)(id);
        });
      else
        jest.spyOn(api, 'setStatus').mockImplementation((id, status) => {
          mutated = true;
          return original(id, status);
        });
      const component = harness.routeDebugElement?.componentInstance as InboxControls;
      selectPage();
      component.confirm(action);
      await component.applyBulk();
      await update();
      expect(list.mock.calls.map(([query]) => query?.page)).toEqual([
        3,
        3,
        action === 'move' ? 1 : 2,
      ]);
      expect(list).toHaveBeenLastCalledWith({
        status: 'read',
        assignment: 'mine',
        page: action === 'move' ? 1 : 2,
        limit: 25,
        search: 'Emma',
      });
      expect(component.selectedIds()).toEqual([]);
      if (action === 'move') {
        expect(find(root, 'bx-pagination .range').textContent?.trim()).toBe('0–0 of 0');
        expect(find<HTMLSelectElement>(root, 'bx-pagination select').disabled).toBe(false);
        expect(root.querySelector('bx-pagination a')).toBeNull();
      }
      await update();
      expect(list).toHaveBeenCalledTimes(3);
    },
  );

  it('bounds bulk work to all 50 visible rows and never authorizes hidden, loading or late rows', async () => {
    // This case exercises owner selection and write authorization; Table has its own rendering tests.
    TestBed.overrideComponent(AdminContactInbox, {});
    TestBed.overrideComponent(Table, { set: { template: '' } });
    const root = await open('/contact/requests?size=50', FAKE_ADMIN);
    const base = await firstValueFrom(api.list());
    const sample = base.items[0];
    if (!sample) throw new Error('Missing sample');
    const items = Array.from({ length: 50 }, (_, index) => ({
      ...sample,
      id: 'visible-' + String(index),
    }));
    const page = { ...base, items, total: 100, pages: 2 };
    const list = jest.spyOn(api, 'list').mockReturnValue(of(page));
    const remove = jest.spyOn(api, 'trash').mockReturnValue(
      of({
        ...sample,
        locale: 'en',
        mailLanguage: 'en',
        greeting: 'Hello',
        extra: {},
        status: 'trash',
      }),
    );
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    component.refresh();
    await update();
    component.setSelection(items.map(item => item.id));
    expect(component.selectedIds()).toHaveLength(50);
    component.selectedIds.update(ids => [...ids, 'hidden', ids[0] ?? 'hidden']);
    component.confirm('move');
    await component.applyBulk();
    await update();
    expect(remove.mock.calls.map(([id]) => id)).toEqual(items.map(item => item.id));
    const earlier = new Subject<ContactRequestPage>();
    const pending = new Subject<ContactRequestPage>();
    list.mockReturnValueOnce(earlier).mockReturnValue(pending);
    component.setSelection(items.map(item => item.id));
    component.requests.reload();
    fixture.detectChanges();
    component.setSelection(['hidden']);
    component.confirm('move');
    await component.applyBulk();
    expect(remove).toHaveBeenCalledTimes(50);
    await TestBed.inject(Router).navigateByUrl('/contact/requests?page=2&size=50');
    fixture.detectChanges();
    expect(component.selectedIds()).toEqual([]);
    earlier.next(page);
    fixture.detectChanges();
    component.setSelection(items.map(item => item.id));
    expect(component.selectedIds()).toEqual([]);
    pending.next(page); // A response for page 1 cannot authorize page 2.
    await update();
    component.selectedIds.set([items[0]?.id ?? 'hidden']);
    component.confirm('move');
    await component.applyBulk();
    expect(remove).toHaveBeenCalledTimes(50);
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    pending.error(new ApiError(500));
    await update();
    expect(root.querySelector('bx-pagination a[href]')).toBeNull();
    expect(find<HTMLSelectElement>(root, 'bx-pagination select').disabled).toBe(true);
  });

  it('keeps data-protection lookup and detail available without import-status or editing reads', async () => {
    const importStatus = jest.spyOn(FakeContactRequestsApi.prototype, 'importStatus');
    const staff = jest.spyOn(FakeContactRequestsApi.prototype, 'staff');
    const account = {
      ...FAKE_ADMIN,
      modules: [],
      permissions: ['admin.access', 'contact.read', 'contact.delete'],
    };
    const root = await open('/contact/requests?search=Mila', account);

    expect(importStatus).not.toHaveBeenCalled();
    expect(root.querySelector('bx-search-field')).not.toBeNull();
    const detail = root.querySelector<HTMLAnchorElement>('a[href*="/contact/requests/"]');
    expect(detail).not.toBeNull();
    await harness.navigateByUrl(detail?.getAttribute('href') ?? '');
    await update();

    expect(staff).not.toHaveBeenCalled();
    expect(root.querySelector('bx-admin-contact-detail')).not.toBeNull();
    expect(root.querySelector('bx-textarea')).toBeNull();
  });

  it('validates both date bounds before loading contact requests', async () => {
    const root = await open('/contact/requests?from=2026-11-10&to=2026-11-20');
    const list = jest.spyOn(api, 'list');
    const fields = root.querySelectorAll<HTMLInputElement>('bx-date-field input');
    for (const [index, value] of [
      [0, '21/11/2026'],
      [1, '09/11/2026'],
    ] as const) {
      const field = fields[index];
      if (!field) throw new Error('Missing date');
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await update();
      expect(field.getAttribute('aria-invalid')).toBe('true');
    }
    expect(list).not.toHaveBeenCalled();
    await harness.navigateByUrl('/contact/requests?from=2026-11-20&to=2026-11-10');
    await update();
    expect(list).not.toHaveBeenCalled();
    expect(root.querySelector('bx-date-field .error')?.textContent).toContain('start date');
    expect(find(root, 'bx-list-rows').getAttribute('aria-busy')).toBe('false');
    expect(root.querySelector('bx-skeleton')).toBeNull();
    expect(root.querySelector('tbody')).toBeNull();
  });
  it.each<Record<string, string>>([
    { from: '2026-99-99' },
    { to: '2026-99-99' },
    { search: 'x'.repeat(201) },
  ])(
    'preserves invalid filter %p and its error through paging, assignment, tab and sort transitions',
    async filter => {
      const list = jest
        .spyOn(FakeContactRequestsApi.prototype, 'list')
        .mockReturnValue(throwError(() => new ApiError(422)));
      const root = await open('/contact/requests?' + new URLSearchParams(filter).toString());
      expect(list).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenLastCalledWith({ status: 'open', page: 1, limit: 20, ...filter });
      expect(root.querySelector('bx-error-state')).not.toBeNull();
      expect(root.querySelector('bx-pagination .range')).toBeNull();
      const router = TestBed.inject(Router);
      const component = harness.routeDebugElement?.componentInstance as InboxControls;
      const transitions: readonly [() => void, Readonly<Record<string, string>>][] = [
        [() => component.chooseAssignment('mine'), { assignment: 'mine' }],
        [() => component.choose(2), { assignment: 'mine', status: 'done' }],
        [
          () => component.chooseSort('oldest'),
          { assignment: 'mine', status: 'done', sort: 'received', direction: 'asc' },
        ],
      ];
      for (const [transition, expected] of transitions) {
        list.mockClear();
        transition();
        await update();
        expect(router.parseUrl(router.url).queryParams).toEqual({
          status: 'open',
          ...expected,
          ...filter,
          page: '1',
          size: '20',
        });
        expect(list).toHaveBeenCalledTimes(1);
        expect(list).toHaveBeenLastCalledWith({
          status: 'open',
          ...expected,
          ...filter,
          page: 1,
          limit: 20,
        });
        expect(root.querySelector('bx-error-state')).not.toBeNull();
        expect(root.querySelector('bx-pagination .range')).toBeNull();
      }
    },
  );
  it('prioritizes the request in the compact table and restores assignment facts for cards', async () => {
    const view = document.defaultView;
    if (!view) throw new Error('missing browser view');
    const original = Object.getOwnPropertyDescriptor(view, 'ResizeObserver');
    let notify = (_width: number): void => undefined;
    class FakeResizeObserver {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        notify = width => callback([{ contentRect: { width } }]);
      }

      public observe = jest.fn();

      public disconnect = jest.fn();
    }
    Object.defineProperty(view, 'ResizeObserver', {
      configurable: true,
      value: FakeResizeObserver,
    });
    jest.spyOn(view, 'getComputedStyle').mockReturnValue({
      fontSize: '16px',
      getPropertyValue: () => '',
    } as unknown as CSSStyleDeclaration);
    const request: ContactRequestSummary = {
      id: MILA,
      name: 'Mila Novak',
      email: 'mila@example.com',
      subject: 'Roof repair',
      message: 'Please call me\nSecond line',
      status: 'new',
      createdAt: '2026-10-29T08:30:00Z',
    };
    const assignee = { id: 'staff', label: 'Alex Morgan' };
    jest.spyOn(FakeContactRequestsApi.prototype, 'list').mockReturnValue(
      of({
        items: [
          { ...request, assignee },
          { ...request, id: EMMA },
          { ...request, id: NOAH, subject: null, assignee },
          { ...request, id: SPAM, subject: null },
        ],
        total: 4,
        page: 1,
        pages: 1,
        counts: { new: 4, read: 0, done: 0, spam: 0, trash: 0 },
      }),
    );

    try {
      const root = await open('/contact/requests');
      notify(900); // 56.25rem: the table is shown with its compact columns
      await update();
      expect(texts(root, 'thead th')).toEqual(['', 'Request', 'From', 'State', 'Received']);
      expect(texts(root, 'tbody th .cell-detail [aria-hidden="true"]')).toEqual([
        '→ Alex Morgan · Please call me',
        '→ Alex Morgan',
      ]);
      expect(texts(root, 'tbody th .cell-detail .sr-only')).toEqual([
        'Assigned to Alex Morgan. Please call me',
        'Assigned to Alex Morgan',
      ]);
      expect(texts(root, 'tbody th .cell-detail')[1]).toBe('Please call me');
      expect(find(root, 'tbody').textContent).not.toContain('Unassigned');
      expect(root.querySelector('tbody tr:last-child th .cell-detail')).toBeNull();

      // Leaving the compact range (60rem and more, or the cards below 52rem) restores the wide table and the card fields.
      notify(1000);
      await update();
      expect(texts(root, 'thead th')).toEqual([
        '',
        'Request',
        'From',
        'Assigned to',
        'State',
        'Received',
      ]);
      expect(texts(root, 'tbody .muted')).toEqual(['Unassigned', 'Unassigned']);
      const card = find(root, '.cards > li');
      expect(texts(card, 'dt')).toEqual(['From', 'Assigned to', 'State', 'Received']);
      expect(card.textContent).toContain('Alex Morgan');
      expect(find(card, '.cell-detail').textContent).toBe('Please call me');
      expect(card.textContent).not.toContain('→');
    } finally {
      if (original) Object.defineProperty(view, 'ResizeObserver', original);
      else Reflect.deleteProperty(view, 'ResizeObserver');
    }
  });

  it.each([
    [
      'en',
      'New',
      'Done',
      'Done',
      'Refresh the list',
      '{n} selected',
      '{n} selected',
      '{n} selected',
    ],
    [
      'de',
      'Neu',
      'Erledigt',
      'Erledigt',
      'Liste aktualisieren',
      '{n} ausgewählt',
      '{n} ausgewählt',
      '{n} ausgewählt',
    ],
    [
      'fr',
      'Nouvelle',
      'Traitée',
      'Traitées',
      'Actualiser la liste',
      '{n} sélectionnée',
      '{n} sélectionnées',
      '{n} sélectionnées',
    ],
    [
      'es',
      'Nueva',
      'Resuelta',
      'Resueltas',
      'Actualizar la lista',
      'Seleccionada: {n}',
      'Seleccionadas: {n}',
      'Seleccionadas: {n}',
    ],
    [
      'it',
      'Nuova',
      'Completata',
      'Completate',
      'Aggiorna la lista',
      'Selezionata: {n}',
      'Selezionate: {n}',
      'Selezionate: {n}',
    ],
    [
      'nl',
      'Nieuw',
      'Afgehandeld',
      'Afgehandeld',
      'Lijst vernieuwen',
      '{n} geselecteerd',
      '{n} geselecteerd',
      '{n} geselecteerd',
    ],
    [
      'pl',
      'Nowe',
      'Załatwione',
      'Załatwione',
      'Odśwież listę',
      'Zaznaczono: {n}',
      'Zaznaczono: {n}',
      'Zaznaczono: {n}',
    ],
  ] as const)(
    'uses singular badges, plural views, selection counts and list refresh wording in %s',
    async (locale, newState, doneState, doneView, refresh, one, few, many) => {
      const root = await open('/contact/requests', FAKE_CONTACT, undefined, locale);

      expect(find(root, 'tbody bx-badge').textContent?.trim()).toBe(newState);
      expect(find(root, '.cards bx-badge').textContent?.trim()).toBe(newState);
      expect(texts(root, '[role="tab"]')[1]).toBe(
        `${{ en: 'New', de: 'Neu', fr: 'Nouvelles', es: 'Nuevas', it: 'Nuove', nl: 'Nieuw', pl: 'Nowe' }[locale]} (7)`,
      );
      expect(texts(root, '[role="tab"]')[2]).toBe(`${doneView} (1)`);
      expect(texts(root, '[role="tab"]')[3]).toBe('Spam (1)');
      expect(
        find(root, 'bx-list-filters .tools bx-icon-button button').getAttribute('aria-label'),
      ).toBe(refresh);
      const sizeLabel = {
        en: 'Items per page',
        de: 'Einträge pro Seite',
        pl: 'Elementów na stronę',
        fr: 'Éléments par page',
        es: 'Elementos por página',
        nl: 'Items per pagina',
        it: 'Elementi per pagina',
      }[locale];
      expect(find(root, 'bx-pagination .page-size > span').textContent?.trim()).toBe(sizeLabel);
      expect(texts(root, 'bx-pagination option')).toEqual(['20', '25', '50']);
      expect(find(root, 'bx-pagination .range').textContent).not.toMatch(/pagination\./);

      const boxes = root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]');
      for (let index = 0; index < 5; index++) {
        const box = boxes[index];
        if (!box) throw new Error('missing row checkbox');
        box.click();
        await update();
        const count = index + 1;
        if (count === 1 || count === 2 || count === 5) {
          const text = count === 1 ? one : count === 2 ? few : many;
          expect(find(root, 'bx-list-toolbar .announcement').textContent?.trim()).toBe(
            text.replace('{n}', String(count)),
          );
        }
      }

      await harness.navigateByUrl('/contact/requests?status=done');
      await update();
      expect(texts(root, 'bx-badge')).toEqual([doneState, doneState]);
      await harness.navigateByUrl('/contact/requests?status=spam');
      await update();
      expect(texts(root, 'bx-badge')).toEqual(['Spam', 'Spam']);
    },
  );

  const checked = '2031-03-02T12:00:00Z';
  const seen = '2031-03-02T12:00:00.123456Z';
  it.each([
    ['ok', 'Mailbox checked on'],
    ['starting', 'The mailbox is being checked for the first time.'],
    ['recovering', 'Older answers are still being added. You do not have to do anything.'],
    ['recovery_failed', 'Older answers could not be added. Please inform your technical support.'],
    ['catching_up', 'New answers arrive late at the moment.'],
    ['away', 'The mailbox has not been checked since'],
    ['stopped', 'The mailbox has not been checked since'],
  ] as const)('reports %s independently of unresolved requests', async (state, text) => {
    const root = await open('/contact/requests', {
      ...FAKE_CONTACT,
      permissions: ['contact.read', 'admin.access'],
    });
    api.mailbox = { state, lastCheckedAt: checked };
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(root.textContent).toContain(text);
    if (state === 'away' || state === 'stopped') expect(root.textContent).toContain('2031');
    if (state === 'catching_up') expect(root.textContent).toContain('Mailbox checked on');
    expect(root.querySelector('bx-alert, bx-list-toolbar[data-bulk], [bar-status] a')).toBeNull();
  });
  it('says that the mail server does not answer beside the time of the last check', async () => {
    const root = await open('/contact/requests');
    api.mailbox = { state: 'away', lastCheckedAt: checked, serverFault: 'mail_server_silent' };
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(root.querySelector('bx-alert')?.textContent).toContain(
      'The mail server does not answer',
    );
    expect(root.textContent).toContain('The mailbox has not been checked since');
  });

  it.each(['away', 'stopped'] as const)(
    'shows %s before the first successful check',
    async state => {
      const root = await open('/contact/requests', FAKE_ADMIN);
      api.mailbox = { state, lastCheckedAt: null };
      (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
      await update();
      expect(root.textContent).toContain('Incoming mail has not been checked yet.');
      expect(root.querySelector('a[href="/email/settings#mail-imap"]')).not.toBeNull();
    },
  );

  it.each([
    ['en', 'since 08:30', 'since 08:30 on 19/12/2026', 'on 19/12/2026 at 08:30'],
    ['de', 'seit 08:30 Uhr', 'seit dem 19.12.2026 um 08:30 Uhr', 'am 19.12.2026 um 08:30 Uhr'],
    ['es', 'desde las 08:30', 'desde el 19/12/2026 a las 08:30', 'el 19/12/2026 a las 08:30'],
    ['fr', 'depuis 08:30', 'depuis le 19/12/2026 à 08:30', 'le 19/12/2026 à 08:30'],
    ['it', 'dalle 08:30', 'dal 19/12/2026 alle 08:30', 'il 19/12/2026 alle 08:30'],
    ['nl', 'sinds 08:30', 'sinds 19-12-2026 om 08:30', 'op 19-12-2026 om 08:30'],
    ['pl', 'Od 08:30', 'od godz. 08:30 w dniu 19.12.2026', '19.12.2026 o godz. 08:30'],
  ] as const)(
    'switches mailbox wording at site midnight in %s',
    async (locale, today, previous, ok) => {
      const root = await open('/contact/requests', FAKE_CONTACT, undefined, locale);
      const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-19T22:59:59Z'));
      const refresh = async (state: 'stopped' | 'ok'): Promise<string> => {
        api.mailbox = { state, lastCheckedAt: '2026-12-19T07:30:00Z' };
        (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
        await update();
        return find(root, '[bar-status]').textContent;
      };
      const stopped = await refresh('stopped');
      expect(stopped).toContain(today);
      expect(stopped).not.toContain('2026');
      const current = await refresh('ok');
      expect(current).toContain('08:30');
      expect(current).not.toContain('2026');
      now.mockReturnValue(Date.parse('2026-12-19T23:00:00Z'));
      expect(await refresh('stopped')).toContain(previous);
      expect(await refresh('ok')).toContain(ok);
    },
  );

  it('uses the site calendar date when an outage crosses midnight', async () => {
    const root = await open('/contact/requests');
    api.mailbox = { state: 'away', lastCheckedAt: '2031-03-02T23:15:00Z' };
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(find(root, '[bar-status]').textContent).toContain('00:15 on 03/03/2031');
  });

  it('skips a vanished request but keeps permission errors visible', async () => {
    const root = await open('/contact/requests?answers=unmatched');
    api.receive(MILA, seen);
    api.receive(EMMA, seen);
    const get = api.get.bind(api);
    const details = jest
      .spyOn(api, 'get')
      .mockImplementation(id => (id === MILA ? throwError(() => new ApiError(404)) : get(id)));
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    component.refresh();
    await update();
    expect(texts(root, 'tbody tr')).toHaveLength(1);
    expect(root.textContent).toContain('Emma Laurent');
    details.mockReturnValue(throwError(() => new ApiError(403)));
    component.refresh();
    await update();
    expect(root.querySelector('bx-error-state')).not.toBeNull();
  });

  it('keeps failed import reads distinct from an empty unmatched list', async () => {
    const root = await open('/contact/requests?answers=unmatched');
    expect(root.querySelector('bx-empty-state')).not.toBeNull();
    jest.spyOn(api, 'importStatus').mockReturnValue(throwError(() => new ApiError(403)));
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(root.textContent).toContain('Incoming mail status could not be loaded.');
    expect(root.querySelector('bx-error-state')).not.toBeNull();
    expect(root.querySelector('bx-empty-state,tbody')).toBeNull();
  });

  it('does not read import pages through a saved URL when contact is off', async () => {
    const status = jest.spyOn(FakeContactRequestsApi.prototype, 'importStatus');
    const root = await open('/contact/requests?answers=unmatched', {
      ...FAKE_ADMIN,
      modules: [],
      permissions: ['admin.access', 'contact.read'],
    });
    expect(status).not.toHaveBeenCalled();
    expect(root.querySelector('.inbox-controls [bar-status],bx-alert')).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)('translates the warning and status in %s', async locale => {
    const root = await open('/contact/requests', FAKE_CONTACT, undefined, locale);
    api.receive(EMMA, seen);
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(find(root, 'bx-alert [role=alert]').textContent).toContain('1');
    expect(root.textContent).not.toContain('admin.contact.incoming');
  });

  it('offers the sender settings to an authorised operator when checks stop', async () => {
    const root = await open('/contact/requests', FAKE_ADMIN);
    api.mailbox = { state: 'stopped', lastCheckedAt: checked };
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(root.querySelector('a[href="/email/settings#mail-imap"]')).not.toBeNull();
  });

  it('keeps the warning mounted on refresh and replaces other filters until reset', async () => {
    const root = await open('/contact/requests?status=spam&search=absent');
    api.receive(EMMA, seen);
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    component.refresh();
    await update();
    const alert = find(root, 'bx-alert [role=alert]');
    expect(alert.textContent).toContain('1 answer could not be matched for certain.');
    component.refresh();
    await update();
    expect(root.querySelector('bx-alert [role=alert]')).toBe(alert);
    await press(root, 'Show these requests');
    expect(TestBed.inject(Router).url).toContain('answers=unmatched');
    expect(find<HTMLAnchorElement>(root, 'tbody th a').search).toContain('answers=unmatched');
    expect(texts(root, 'tbody tr')).toHaveLength(1);
    expect(root.textContent).toContain('Emma Laurent');
    expect(root.querySelector('[role=tab][aria-selected=true]')).toBeNull();
    component.chooseSort('sender');
    await update();
    expect(TestBed.inject(Router).url).toContain('answers=unmatched');
    expect(TestBed.inject(Router).url).toContain('sort=name');
    await press(root, 'Reset filters');
    expect(TestBed.inject(Router).url).not.toContain('answers=');
    expect(texts(root, 'tbody tr').length).toBeGreaterThan(1);
  });

  it('reads across the 50 ID boundary without listing unrelated requests', async () => {
    const original = FakeContactRequestsApi.prototype.get;
    const details = jest.spyOn(FakeContactRequestsApi.prototype, 'get');
    details.mockImplementation(function (this: FakeContactRequestsApi, id) {
      return original.call(this, id === EMMA ? EMMA : MILA).pipe(map(item => ({ ...item, id })));
    });

    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
    const status = jest
      .spyOn(FakeContactRequestsApi.prototype, 'importStatus')
      .mockImplementation((number = 1) =>
        of({
          importedCount: 2,
          unmatchedCount: 51,
          state: 'ok',
          lastCheckedAt: checked,
          page: number,
          pages: 2,
          requestIds:
            number === 1
              ? [
                  ...Array<string>(40).fill('outside'),
                  MILA,
                  ...Array.from({ length: 9 }, (_, i) => 'id' + String(i)),
                ]
              : [EMMA],
        }),
      );
    const root = await open(
      '/contact/requests?answers=unmatched&page=3&size=20&status=trash&from=2032-01-01&to=2031-01-01',
    );
    expect(status).toHaveBeenCalledWith(2);
    expect(list).not.toHaveBeenCalled();
    expect(root.textContent).toContain('51 answers could not be matched for certain.');
    expect(root.textContent).not.toContain('Imported replies:');
    expect(root.textContent).not.toContain('accountId');
    expect(details).toHaveBeenCalledTimes(11);
    expect(details).not.toHaveBeenCalledWith('outside');
    expect(texts(root, 'tbody tr').at(0)).toContain('Mila');
    expect(texts(root, 'tbody tr').at(-1)).toContain('Emma');
  });

  it('acknowledges each selected version and counts only requests still marked', async () => {
    const root = await open('/contact/requests');
    api.receive(MILA, seen);
    api.receive(EMMA, '2031-03-02T12:00:00.123457Z');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    component.refresh();
    await update();
    component.setSelection([MILA, EMMA]);
    component.confirm('done');
    api.receive(MILA, '2031-03-02T12:00:00.123458Z');
    const patch = jest.spyOn(api, 'setStatus');
    await component.applyBulk();
    await update();
    expect(patch).toHaveBeenCalledWith(MILA, 'done', { handleForbidden: true, seenAt: seen });
    expect(patch).toHaveBeenCalledWith(EMMA, 'done', {
      handleForbidden: true,
      seenAt: '2031-03-02T12:00:00.123457Z',
    });
    expect(root.textContent).toContain('1 request stays marked.');
    const report = find(root, 'bx-list-report');
    expect(find(report, '.summary').textContent).toBe(
      '2 requests marked as done. 1 request stays marked.',
    );
    expect(texts(report, 'li')).toEqual([
      expect.stringMatching(
        /^Mila Novak: .*: A newer answer has arrived\. The request stays marked\.$/,
      ),
    ]);
    expect(toasts()).toEqual([]);
  });

  it('selects visible rows, confirms spam, names skipped rows and requires fresh selection to retry', async () => {
    const account = {
      ...FAKE_CONTACT,
      permissions: [...FAKE_CONTACT.permissions, 'contact.status'],
    };
    const root = await open('/contact/requests', account);
    const original = api.markSpam.bind(api);
    const spam = jest
      .spyOn(api, 'markSpam')
      .mockImplementation(id => (id === MILA ? throwError(() => new ApiError(403)) : original(id)));
    const boxes = root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]');
    for (const box of [boxes[0], boxes[1]]) {
      if (!box) throw new Error('missing row checkbox');
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      await update();
    }
    expect(root.textContent).toContain('2 selected');
    expect(find<HTMLInputElement>(root, 'thead input[type="checkbox"]').indeterminate).toBe(true);
    expect(root.querySelectorAll('.cards input:checked')).toHaveLength(2);
    await press(root, 'Mark as spam');
    expect(find(root, 'dialog[open]').textContent).toContain('Mark 2 requests as spam?');
    expect(
      find(root, 'dialog[open] footer bx-button:last-child').getAttribute('data-variant'),
    ).toBe('danger');
    await press(find(root, 'dialog[open]'), 'Cancel');
    expect(spam).not.toHaveBeenCalled();
    expect(root.textContent).toContain('2 selected');
    await press(root, 'Mark as spam');
    await press(find(root, 'dialog[open]'), 'Mark as spam');
    expect(spam.mock.calls.map(call => call[0])).toHaveLength(2);
    expect(find(root, 'bx-list-report').textContent).toContain('1 marked as spam, 1 skipped.');
    expect(find(root, 'bx-list-report').textContent).toContain('Mila');
    expect(find(root, 'bx-list-report li').textContent).toContain('Missing permission.');
    expect(find<HTMLInputElement>(root, '.cards input[type="checkbox"]').checked).toBe(false);
    expect(root.ownerDocument.activeElement).toBe(
      root.querySelector('bx-list-report .details button'),
    );
    expect(TestBed.inject(Router).url).toBe('/contact/requests?status=open&page=1&size=20');
    spam.mockImplementation(original);
    find<HTMLInputElement>(root, 'tbody input').click();
    await update();
    await press(root, 'Mark as spam');
    await press(find(root, 'dialog[open]'), 'Mark as spam');
    expect(spam.mock.calls.map(call => call[0])).toEqual([
      MILA,
      '00000000-0000-4000-9000-000000000002',
      MILA,
    ]);
    expect(toasts()).toContain('1 request marked as spam.');
    expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();
  });

  it('confirms a non-adjacent snapshot once, stops double submission and names unknown outcomes', async () => {
    const root = await open('/contact/requests');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    const items = (await firstValueFrom(api.list())).items;
    const ids = [items[0]?.id ?? '', items[2]?.id ?? ''];
    const pending = new Subject<ContactRequestDetail>();
    const change = jest
      .spyOn(api, 'markSpam')
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(throwError(() => new ApiError(0)));
    component.setSelection([...ids, 'off-page']);
    component.confirm('spam');
    expect(change).not.toHaveBeenCalled();
    const work = component.applyBulk();
    await component.applyBulk();
    expect(change.mock.calls.map(([id]) => id)).toEqual([ids[0]]);
    await update();
    find<HTMLInputElement>(root, 'input[data-select-all]').click();
    await update();
    expect(find<HTMLInputElement>(root, 'input[data-select-all]').checked).toBe(false);
    pending.next(await firstValueFrom(api.get(ids[0] ?? '')));
    await work;
    await update();
    expect(change.mock.calls.map(([id]) => id)).toEqual(ids);
    expect(component.selectedIds()).toEqual([]);
    expect(component.bulkResult()?.counts).toEqual({
      changed: 1,
      unchanged: 0,
      skipped: 0,
      failed: 0,
      unknown: 1,
    });
    expect(find(root, 'bx-list-report').textContent).toContain(items[2]?.name);
  });

  it('confirms what was chosen although the list answers in between, and an answer never ends the loop', async () => {
    await open('/contact/requests');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    const page = await firstValueFrom(api.list({ status: 'open' }));
    const ids = page.items.map(item => item.id);
    const reload = (): Subject<ContactRequestPage> => {
      const answer = new Subject<ContactRequestPage>();
      jest.spyOn(api, 'list').mockReturnValueOnce(answer);
      component.refresh();
      fixture.detectChanges();
      return answer;
    };

    const early = reload();
    component.setSelection(ids);
    component.confirm('done');
    early.next(page);
    await update();
    expect(component.confirming()).toBe('done');

    const late = reload();
    const first = new Subject<ContactRequestDetail>();
    const done = await firstValueFrom(api.get(MILA));
    const change = jest
      .spyOn(api, 'setStatus')
      .mockReturnValueOnce(first)
      .mockReturnValue(of(done));
    const work = component.applyBulk();
    expect(change).toHaveBeenCalledTimes(1);
    late.next({ ...page, items: page.items.slice(1) });
    await update();
    first.next(done);
    await work;
    await update();
    expect(change.mock.calls.map(([id]) => id)).toEqual(ids);
    expect(toasts()).toEqual(['8 requests marked as done.']);
    expect(component.bulkBusy()).toBe(false);
  });

  it('takes the requests off the screen the moment a permission is taken away, with the same query', async () => {
    const root = await open('/contact/requests');
    expect(root.querySelectorAll('tbody tr')).toHaveLength(8);
    selectPage();
    await update();
    const answer = new Subject<ContactRequestPage>();
    const list = jest.spyOn(api, 'list').mockReturnValue(answer);
    await TestBed.inject(AdminSession).update({
      ...FAKE_CONTACT,
      permissions: FAKE_CONTACT.permissions.filter(permission => permission !== 'contact.read'),
    });
    fixture.detectChanges();
    expect(root.querySelector('tbody tr, .cards > li, bx-list-toolbar .bulk')).toBeNull();
    expect(root.textContent).not.toContain('Mila');
    expect(find(root, 'bx-tabs').textContent).not.toMatch(/\(\d+\)/);
    expect(list).toHaveBeenCalledTimes(1);

    answer.error(new ApiError(403));
    await update();
    expect(root.querySelector('bx-error-state')).not.toBeNull();
    expect(root.textContent).not.toContain('Mila');
  });

  it('ends the selection with a failed reload and shows the filters above the error', async () => {
    const root = await open('/contact/requests');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    selectPage();
    await update();
    component.confirm('done');
    jest.spyOn(api, 'list').mockReturnValueOnce(throwError(() => new ApiError(500)));
    component.refresh();
    await update();
    expect(root.querySelector('bx-error-state')).not.toBeNull();
    expect(root.querySelector('bx-list-toolbar .bulk, dialog[open]')).toBeNull();
    expect(component.selectedIds()).toEqual([]);
  });

  it('ends the report of an action with another tab', async () => {
    const root = await open('/contact/requests');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    jest.spyOn(api, 'setStatus').mockReturnValue(throwError(() => new ApiError(403)));
    component.setSelection([MILA]);
    component.confirm('done');
    await component.applyBulk();
    await update();
    expect(find(root, 'bx-list-report').textContent).toContain('Nothing changed: 1 skipped.');
    component.choose(1);
    await update();
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(component.bulkResult()).toBeNull();
  });

  it.each([
    'customer=' + MILA,
    'customer=' + MILA + '&member=' + NOAH,
    'page=2',
    'size=25',
    'search=Mila',
    'assignment=mine',
    'from=2026-01-01',
    'to=2032-01-01',
    'sort=name',
    'status=done',
    'account',
  ])('invalidates consent on %s and cannot restore it after a late completion', async change => {
    await open('/contact/requests');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    const pending = new Subject<ContactRequestDetail>();
    const write = jest.spyOn(api, 'markSpam').mockReturnValue(pending);
    selectPage();
    await update();
    component.confirm('spam');
    const changeContext = async (): Promise<void> => {
      if (change === 'account')
        await TestBed.inject(AdminSession).update({ ...FAKE_CONTACT, id: 'another-account' });
      else await TestBed.inject(Router).navigateByUrl('/contact/requests?' + change);
      await update();
    };
    await changeContext();
    expect(component.confirming()).toBeNull();
    expect(component.selectedIds()).toEqual([]);
    await component.applyBulk();
    expect(write).not.toHaveBeenCalled();
    await TestBed.inject(AdminSession).update(FAKE_CONTACT);
    await TestBed.inject(Router).navigateByUrl('/contact/requests');
    await update();
    selectPage();
    await update();
    component.confirm('spam');
    const work = component.applyBulk();
    await changeContext();
    pending.error(new ApiError(0));
    await work;
    await update();
    expect(write).toHaveBeenCalledTimes(1);
    expect(component.selectedIds()).toEqual([]);
    expect(component.confirming()).toBeNull();
    expect(component.bulkResult()).toBeNull();
  });

  it('requires an administrator confirmation before deleting the selected page rows', async () => {
    const root = await open('/contact/requests', FAKE_ADMIN);
    root.ownerDocument.body.append(root);
    const remove = jest.spyOn(api, 'trash');
    find<HTMLInputElement>(root, 'input[data-select-all]').click();
    await update();
    expect(root.textContent).toContain('8 selected');
    await press(root, 'Move to trash');
    expect(root.ownerDocument.activeElement?.textContent?.trim()).toBe('Cancel');
    expect(find(root, 'dialog[open]').textContent).toContain(
      'The selected contact requests become read-only and move to the trash.',
    );
    expect(find(root, 'dialog[open]').textContent).toContain(
      'Apply "Move to trash" to 8 selected items?',
    );
    await press(find(root, 'dialog[open]'), 'Cancel');
    expect(remove).not.toHaveBeenCalled();
    await press(root, 'Move to trash');
    await press(find(root, 'dialog[open]'), 'Move to trash');
    await update();
    expect(remove).toHaveBeenCalledTimes(8);
    await update();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await update();
    expect(toasts()).toEqual(['8 moved to the trash.']);
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(root.textContent).toContain('No open requests');
    expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();
  });

  it.each([
    [NOAH, 'Done', false],
    [SPAM, 'Spam', true],
  ] as const)(
    'names the restoration state of %s and shows the Spam restore period only when relevant',
    async (id, state, spam) => {
      const root = await open('/contact/requests?status=trash', FAKE_ADMIN);
      root.ownerDocument.body.append(root);
      await firstValueFrom(api.trash(id));
      const component = harness.routeDebugElement?.componentInstance as InboxControls;
      component.refresh();
      await update();
      selectPage();
      component.confirm('restore');
      await update();
      const dialog = find(root, 'dialog[open]');
      expect(dialog.textContent).toContain(`Restore the request to “${state}”?`);
      expect(
        dialog.textContent?.includes(
          'Restored Spam requests stay out of the trash for 30 days from the restore, then move to the trash again. Only the operator deletes them permanently.',
        ),
      ).toBe(spam);
      expect(root.ownerDocument.activeElement?.textContent?.trim()).toBe('Cancel');
    },
  );

  it('clears selection and pending consent when browser history restores an earlier inbox query', async () => {
    await open('/contact/requests');
    const router = TestBed.inject(Router);
    router.setUpLocationChangeListener();
    await router.navigateByUrl('/contact/requests?size=25');
    await update();
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    const write = jest.spyOn(api, 'markSpam');
    selectPage();
    await update();
    component.confirm('spam');
    TestBed.inject(Location).back();
    await update();
    expect(component.selectedIds()).toEqual([]);
    expect(component.confirming()).toBeNull();
    await component.applyBulk();
    expect(write).not.toHaveBeenCalled();
  });

  it('clears page selection when size, sort or folder changes the visible request set, and keeps it through a refresh', async () => {
    const root = await open('/contact/requests');
    find<HTMLInputElement>(root, 'input[data-select-all]').click();
    await update();
    expect(root.textContent).toContain('8 selected');
    for (const value of ['25', '50']) {
      const size = find<HTMLSelectElement>(root, 'bx-pagination select');
      size.value = value;
      size.dispatchEvent(new Event('change'));
      await update();
      expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();
      find<HTMLInputElement>(root, 'input[data-select-all]').click();
      await update();
      expect(root.textContent).toContain('8 selected');
    }
    const nameSort = Array.from(root.querySelectorAll<HTMLButtonElement>('thead th button')).find(
      button => button.textContent?.includes('From'),
    );
    nameSort?.click();
    await update();
    expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();
    find<HTMLInputElement>(root, 'input[data-select-all]').click();
    await update();
    find<HTMLButtonElement>(root, 'bx-icon-button button').click();
    await update();
    expect(root.textContent).toContain('8 selected');
    find<HTMLButtonElement>(root, '[role="tab"]:nth-child(2)').click();
    await update();
    expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();
  });
  it.each([
    ['search=Emma', ['Open (1)', 'New (0)', 'Done (0)', 'Spam (0)', 'Trash (0)']],
    ['to=2020-01-01', ['Open (0)', 'New (0)', 'Done (0)', 'Spam (0)', 'Trash (0)']],
  ])('counts on the tabs what the filters show (%s)', async (filter, tabs) => {
    const root = await open('/contact/requests?status=open&' + filter);
    expect(texts(root, '[role="tab"]')).toEqual(tabs);
  });
  it('shows the five views with their counts, Open selected, and the newest requests first', async () => {
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
    const root = await open('/contact/requests');

    expect(texts(root, '[role="tab"]')).toEqual([
      'Open (8)',
      'New (7)',
      'Done (1)',
      'Spam (1)',
      'Trash (0)',
    ]);
    expect(find(root, '[role="tab"][aria-selected="true"]').textContent?.trim()).toBe('Open (8)');
    expect(list).toHaveBeenCalledWith({
      status: 'open',
      page: 1,
      limit: CONTACT_INBOX_PROFILE.defaultSize,
    });
    expect(texts(root, 'thead th')).toEqual([
      '',
      'Request',
      'From',
      'Assigned to',
      'State',
      'Received',
    ]);
    expect(texts(root, 'tbody th[scope="row"]')).toHaveLength(8);
    expect(texts(root, 'tbody th[scope="row"]')[0]).toContain('Quote for a new roof');
    expect(find(root, 'caption').textContent?.trim()).toBe('Contact requests: Open (8)');
    expect(root.querySelector('bx-pagination select')).not.toBeNull();
    expect(root.querySelector('bx-pagination a')).toBeNull();
  });

  it('selects New from the URL, keeps its context, and handles bulk actions like Open', async () => {
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
    const root = await open('/contact/requests?status=new');
    expect(find(root, '[role="tab"][aria-selected="true"]').textContent?.trim()).toBe('New (7)');
    expect(list).toHaveBeenLastCalledWith({
      status: 'new',
      page: 1,
      limit: CONTACT_INBOX_PROFILE.defaultSize,
    });
    expect(root.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(texts(root, 'tbody bx-badge')).toEqual(Array<string>(7).fill('New'));
    expect(root.querySelector('bx-chip')).toBeNull();
    expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();
    expect(find<HTMLAnchorElement>(root, 'tbody th a').search).toBe('?status=new&page=1&size=20');

    find<HTMLInputElement>(root, 'thead input[type="checkbox"]').click();
    await update();
    const change = jest.spyOn(api, 'setStatus');
    await press(root, 'Mark as done');
    await press(find(root, 'dialog[open]'), 'Mark as done');
    await update();
    expect(change).toHaveBeenCalledTimes(7);
    expect(change).toHaveBeenCalledWith(MILA, 'done', { handleForbidden: true });
    expect(find(root, 'bx-empty-state').textContent).toContain('No new requests');
    expect(texts(root, '[role="tab"]')).toEqual([
      'Open (1)',
      'New (0)',
      'Done (8)',
      'Spam (1)',
      'Trash (0)',
    ]);
    expect(root.querySelector('bx-empty-state bx-button')).toBeNull();

    find<HTMLButtonElement>(root, '[role="tab"]:first-child').click();
    await update();
    find<HTMLButtonElement>(root, '[role="tab"]:nth-child(2)').click();
    await update();
    expect(TestBed.inject(Router).url).toBe('/contact/requests?status=new&page=1&size=20');
    expect(find(root, '[role="tab"][aria-selected="true"]').textContent?.trim()).toBe('New (0)');
  });

  it('uses server backed sorting and keeps search/date filters in the inbox URL', async () => {
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
    const root = await open('/contact/requests?search=roof&from=2026-01-01&to=2026-12-31');
    const button = Array.from(root.querySelectorAll<HTMLButtonElement>('thead th button')).find(
      item => item.textContent?.includes('From'),
    );
    expect(button).toBeDefined();
    button?.click();
    await update();
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sort: 'name',
        direction: 'asc',
        search: 'roof',
        from: '2026-01-01',
        to: '2026-12-31',
      }),
    );
    expect(TestBed.inject(Router).url).toContain('search=roof');
    expect(TestBed.inject(Router).url).toContain('sort=name');
    const field = find<HTMLSelectElement>(root, '.card-sort select');
    expect(Array.from(field.options).map(option => option.value)).toEqual([
      'newest',
      'oldest',
      'sender',
      'subject',
    ]);
    field.value = 'oldest';
    field.dispatchEvent(new Event('change'));
    await update();
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'received', direction: 'asc' }),
    );
    expect(TestBed.inject(Router).url).toContain('sort=received&direction=asc');
    const date = find<HTMLInputElement>(root, 'bx-date-field input');
    expect(date.value).toBe('01/01/2026');
    date.value = '02/01/2026';
    date.dispatchEvent(new Event('input'));
    await update();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-01-02', page: 1 }));
  });

  it('opens a request from its row: the row header is a link, so Tab reaches it and Enter follows it', async () => {
    const root = await open('/contact/requests');
    const link = find<HTMLAnchorElement>(root, 'tbody tr:first-child th[scope="row"] a');

    expect(link.textContent).toContain('Quote for a new roof');
    expect(link.getAttribute('href')).toBe(`/contact/requests/${MILA}?status=open&page=1&size=20`);
    expect(link.tabIndex).toBe(0);
  });

  it('returns from a row to the same filtered and sorted inbox page without forwarding unrelated URL input', async () => {
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list');
    const root = await open(
      '/contact/requests?status=read&page=1&size=25&sort=name&direction=asc&search=Emma&from=2026-01-01&to=2026-12-31&return=https%3A%2F%2Fevil.invalid',
    );
    const row = find<HTMLAnchorElement>(root, 'tbody th a');
    const card = find<HTMLAnchorElement>(root, '.cards .row-link');
    expect(card.getAttribute('href')).toBe(row.getAttribute('href'));
    const rowQuery = new URL(row.href).searchParams;
    expect(Object.fromEntries(rowQuery)).toEqual({
      status: 'read',
      page: '1',
      size: '25',
      sort: 'name',
      direction: 'asc',
      search: 'Emma',
      from: '2026-01-01',
      to: '2026-12-31',
    });
    row.click();
    await update();
    expect(TestBed.inject(Router).url).toContain(EMMA);
    const back = find<HTMLAnchorElement>(root, '.back a');
    expect(Object.fromEntries(new URL(back.href).searchParams)).toEqual(
      Object.fromEntries(rowQuery),
    );
    back.click();
    await update();
    expect(TestBed.inject(Router).url).toContain('search=Emma');
    expect(list).toHaveBeenLastCalledWith({
      status: 'read',
      page: 1,
      limit: 25,
      sort: 'name',
      direction: 'asc',
      search: 'Emma',
      from: '2026-01-01',
      to: '2026-12-31',
    });
  });

  it('normalizes an untrusted direct detail query before building the inbox link', async () => {
    const root = await open(
      `/contact/requests/${EMMA}?status=invalid&sort=DROP&direction=up&page=-2&size=100&from=2026-99-99&return=https%3A%2F%2Fevil.invalid`,
    );
    expect(find<HTMLAnchorElement>(root, '.back a').getAttribute('href')).toBe(
      '/contact/requests?status=open',
    );
  });

  it.each([
    [null, 'Message', 'Please call me about the roof'],
    ['   ', 'Message', 'Please call me about the roof'],
    ['Roof repair', 'Subject', 'Roof repair'],
  ])(
    'labels a card with subject %p according to its actual summary',
    async (subject, _label, summary) => {
      const request: ContactRequestSummary = {
        id: MILA,
        name: 'Mila Novak',
        email: 'mila@example.com',
        subject,
        message: 'Please call me about the roof',
        status: 'new',
        createdAt: '2026-10-29T08:30:00Z',
      };
      jest.spyOn(FakeContactRequestsApi.prototype, 'list').mockReturnValue(
        of({
          items: [request],
          total: 1,
          page: 1,
          pages: 1,
          counts: { new: 1, read: 0, done: 0, spam: 0, trash: 0 },
        }),
      );
      const root = await open('/contact/requests');
      const card = find(root, '.cards > li');
      expect(find(root, '.matching-count').textContent?.trim()).toBe('1 request');

      expect(texts(card, 'dt')).toEqual(['From', 'State', 'Received']);
      expect(find(card, '.card-title').textContent).toContain(summary);
      if (subject?.trim()) {
        expect(find(card, '.cell-detail').textContent).toBe('Please call me about the roof');
      } else {
        expect(card.querySelector('.cell-detail')).toBeNull();
        expect(find(root, 'tbody th').textContent?.trim()).toBe(summary);
      }
      expect(texts(card, '.muted')).toEqual(['Unassigned']);
      expect(texts(root, 'tbody .muted')).toEqual(['Unassigned']);
      expect(card.textContent?.match(/Mila Novak/g)).toHaveLength(1);
      expect(
        find<HTMLInputElement>(card, 'input[type="checkbox"]').getAttribute('aria-label'),
      ).toBe('Mila Novak');
      expect(texts(root, 'thead th')).toEqual([
        '',
        'Request',
        'From',
        'Assigned to',
        'State',
        'Received',
      ]);
      expect(root.querySelector('script')).toBeNull();
    },
  );

  it('switches the folder in the address and starts at its first page', async () => {
    const root = await open('/contact/requests?page=2');

    find<HTMLButtonElement>(root, '[role="tab"]:nth-child(4)').click();
    await update();

    expect(find(root, '[role="tab"][aria-selected="true"]').textContent?.trim()).toBe('Spam (1)');
    expect(texts(root, 'tbody th[scope="row"]')).toEqual([
      'Offer <b>now</b>Buy now <script>alert(1)</script> at the lowest price.',
    ]);
    expect(root.querySelector('script')).toBeNull();
  });

  it('pages 20 requests at a time and the pagination keeps the folder', async () => {
    const item: ContactRequestSummary = {
      id: 'r',
      name: 'Rita',
      email: 'rita@example.com',
      subject: 'Hi',
      message: 'Hello',
      status: 'read',
      createdAt: '2026-10-29T08:30:00Z',
    };
    const page: ContactRequestPage = {
      items: Array.from({ length: 3 }, (_, index) => ({ ...item, id: `r${String(index)}` })),
      total: 45,
      page: 2,
      pages: 3,
      counts: { new: 0, read: 45, done: 0, spam: 0, trash: 0 },
    };
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list').mockReturnValue(of(page));
    const root = await open('/contact/requests?status=read&page=2');

    expect(list).toHaveBeenCalledWith({ status: 'read', page: 2, limit: 20 });
    expect(root.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(root.querySelector('bx-pagination nav')?.getAttribute('aria-label')).toBe(
      'Contact requests',
    );
    expect(find(root, 'bx-pagination [aria-current="page"]').textContent?.trim()).toBe('2');
    expect(
      Array.from(root.querySelectorAll('bx-pagination a[href]')).map(link =>
        link.getAttribute('href'),
      ),
    ).toContain('/contact/requests?status=read&page=3&size=20');
  });

  it('replaces an out-of-range page once and ignores a repeated stale response', async () => {
    const page: ContactRequestPage = {
      items: [],
      total: 20,
      page: 2,
      pages: 1,
      counts: { new: 20, read: 0, done: 0, spam: 0, trash: 0 },
    };
    const list = jest.spyOn(FakeContactRequestsApi.prototype, 'list').mockReturnValue(of(page));
    const root = await open('/contact/requests?page=2&size=25&assignment=mine#inbox');
    expect(list).toHaveBeenCalledTimes(2);
    expect(TestBed.inject(Router).url).toBe(
      '/contact/requests?status=open&assignment=mine&page=1&size=25#inbox',
    );
    expect(root.querySelector('bx-pagination a[href]')).toBeNull();
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    await update();
    expect(list).toHaveBeenCalledTimes(2);
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate');
    list.mockReturnValue(throwError(() => new ApiError(500)));
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(navigate).not.toHaveBeenCalled();
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('says so when a folder is empty', async () => {
    const root = await open('/contact/requests?status=done');

    await firstValueFrom(api.trash(NOAH));
    await firstValueFrom(api.remove(NOAH), { defaultValue: undefined });
    find<HTMLButtonElement>(root, '[role="tab"]:nth-child(1)').click();
    await update();
    find<HTMLButtonElement>(root, '[role="tab"]:nth-child(3)').click();
    await update();

    expect(find(root, 'bx-empty-state').textContent).toContain('Nothing is marked as done yet.');
    expect(texts(root, '[role="tab"]')[2]).toBe('Done (0)');
  });

  it('names the filters that are set as chips and removes one without the others', async () => {
    const root = await open(
      '/contact/requests?status=open&search=roof&assignment=mine&from=2026-01-05&to=2026-12-31',
    );
    const params = (): Record<string, unknown> => {
      const router = TestBed.inject(Router);
      return router.parseUrl(router.url).queryParams;
    };
    expect(activeFilters(root)).toEqual({
      chips: [
        'Search: roof',
        'Assigned to: Me',
        'Received from: 5 Jan 2026',
        'Received until: 31 Dec 2026',
      ],
      button: 'Filters (4)',
    });
    removeFilter(root, 'Assigned to: Me');
    await update();
    expect(params()).toMatchObject({ search: 'roof', from: '2026-01-05', to: '2026-12-31' });
    expect(params()).not.toHaveProperty('assignment');
    removeFilter(root, 'Received from: 5 Jan 2026');
    await update();
    expect(params()).not.toHaveProperty('from');
    expect(activeFilters(root).chips).toEqual(['Search: roof', 'Received until: 31 Dec 2026']);
  });

  it('names the requests with unmatched answers as a filter that can be removed', async () => {
    const root = await open('/contact/requests?answers=unmatched');
    expect(activeFilters(root)).toEqual({ chips: ['Unmatched answers'], button: 'Filters (1)' });
    removeFilter(root, 'Unmatched answers');
    await update();
    expect(TestBed.inject(Router).url).not.toContain('answers');
    expect(activeFilters(root)).toEqual({ chips: [], button: 'Filters' });
  });

  it.each(['chip', 'reset'])(
    'removes the dashboard Read chip into Open through %s while retaining size',
    async action => {
      const root = await open('/contact/requests?status=read&size=25&search=roof');
      expect(find(root, '.count-row bx-chip').textContent).toContain('Only in progress');
      if (action === 'chip') find<HTMLButtonElement>(root, '.count-row bx-chip button').click();
      else await press(root, 'Reset filters');
      await update();
      expect(root.querySelector('.count-row bx-chip')).toBeNull();
      expect(TestBed.inject(Router).url).toContain('status=open');
      expect(TestBed.inject(Router).url).toContain('size=25');
      expect(
        TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams['search'],
      ).toBe(action === 'chip' ? 'roof' : undefined);
    },
  );

  it('shows a failed reply and the assigned staff member in table and cards', async () => {
    const root = await open('/contact/requests');
    const page = await firstValueFrom(api.list({ status: 'open' }));
    const first = page.items[0];
    if (!first) throw new Error('missing request');
    jest.spyOn(api, 'list').mockReturnValue(
      of({
        ...page,
        items: [
          {
            ...first,
            assignee: { id: 'staff', label: 'Jonas Keller' },
            lastReply: { direction: 'outgoing', status: 'failed', createdAt: first.createdAt },
          },
        ],
      }),
    );
    find<HTMLButtonElement>(root, 'bx-icon-button button').click();
    await update();
    expect(texts(root, 'bx-badge')).toEqual(['Reply not sent', 'Reply not sent']);
    expect(root.querySelectorAll('bx-badge[data-tone="error"]')).toHaveLength(2);
    expect(texts(root, 'tbody td')).toContain('Jonas Keller');
  });

  it('distinguishes no match from empty and resets all filters', async () => {
    const root = await open('/contact/requests?status=new&search=absent');
    expect(find(root, 'bx-empty-state').textContent).toContain(
      'No request matches the search or filters.',
    );
    expect(root.querySelector('.matching-count')).toBeNull();
    await press(find(root, 'bx-empty-state'), 'Reset filters');
    expect(TestBed.inject(Router).url).toBe('/contact/requests?status=new&page=1&size=20');
    expect(root.querySelector('bx-empty-state')).toBeNull();
  });

  it('hides selection without status permission and delete without delete permission', async () => {
    const account = { ...FAKE_CONTACT, permissions: ['contact.read'] };
    const root = await open('/contact/requests', account);
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
    expect(root.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(root.textContent).not.toContain('Replies by mail checked at');
  });

  it('counts already-assigned rows as unchanged alongside a new assignment and preserves a sentinel', async () => {
    const root = await open('/contact/requests');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    await firstValueFrom(api.assign(MILA, FAKE_CONTACT.id));
    component.refresh();
    await update();
    const items = (await firstValueFrom(api.list())).items;
    const unassigned = items[2];
    const sentinel = items[1];
    if (!unassigned || !sentinel) throw new Error('Missing assignment fixtures');
    expect(unassigned.assignee ?? null).toBeNull();
    const assign = jest.spyOn(api, 'assign');
    component.setSelection([MILA, unassigned.id]);
    component.confirm('assign');
    expect(assign).not.toHaveBeenCalled();
    await component.applyBulk();
    await update();
    expect(assign.mock.calls.map(([id]) => id)).toEqual([MILA, unassigned.id]);
    expect(component.bulkResult()?.counts).toEqual({
      changed: 1,
      unchanged: 1,
      skipped: 0,
      failed: 0,
      unknown: 0,
    });
    expect(component.bulkResult()?.rows).toEqual([
      expect.objectContaining({ id: MILA, outcome: 'unchanged' }),
      expect.objectContaining({ id: unassigned.id, outcome: 'changed' }),
    ]);
    expect(find(root, 'bx-list-report li').textContent).toContain(
      'Mila Novak: Quote for a new roof: Already in this state.',
    );
    expect(find(root, 'bx-list-report .lines > p').textContent).toBe(
      '1 request assigned to Carl Contact.',
    );
    expect((await firstValueFrom(api.get(unassigned.id))).assignee?.id).toBe(FAKE_CONTACT.id);
    expect(await firstValueFrom(api.get(sentinel.id))).toEqual(expect.objectContaining(sentinel));
    component.setSelection([MILA]);
    component.confirm('assign');
    await component.applyBulk();
    await update();
    expect(component.bulkResult()?.counts).toEqual({
      changed: 0,
      unchanged: 1,
      skipped: 0,
      failed: 0,
      unknown: 0,
    });
    expect(find(root, 'bx-list-report .lines > p').textContent).toBe(
      'Nothing changed: 1 unchanged.',
    );
    expect(toasts()).toEqual([]);
  });

  it('counts reopening an already-read row as unchanged alongside a new row', async () => {
    const root = await open('/contact/requests');
    const component = harness.routeDebugElement?.componentInstance as InboxControls;
    component.setSelection([MILA, EMMA]);
    component.confirm('read');
    await component.applyBulk();
    await update();
    expect(component.bulkResult()?.counts).toEqual({
      changed: 1,
      unchanged: 1,
      skipped: 0,
      failed: 0,
      unknown: 0,
    });
    expect((await firstValueFrom(api.get(MILA))).status).toBe('read');
    expect((await firstValueFrom(api.get(EMMA))).status).toBe('read');
    expect(find(root, 'bx-list-report .lines > p').textContent).toBe('1 request reopened.');
  });

  it.each([
    ['Carl Contact', 'Carl Contact'],
    ['', 'you'],
  ])(
    'assigns to self (%s), reports denials, refreshes navigation and reopens Done',
    async (displayName, assignee) => {
      const root = await open('/contact/requests', { ...FAKE_CONTACT, displayName });
      find<HTMLInputElement>(root, 'tbody input').click();
      await update();
      const assign = jest.spyOn(api, 'assign');
      await press(root, 'Assign to me');
      expect(assign).not.toHaveBeenCalled();
      await press(find(root, 'dialog[open]'), 'Assign to me');
      expect(assign).toHaveBeenCalledWith(MILA, FAKE_CONTACT.id, { handleForbidden: true });
      expect(toasts()).toContain(`1 request assigned to ${assignee}.`);
      find<HTMLInputElement>(root, 'tbody input').click();
      await update();
      const change = jest
        .spyOn(api, 'setStatus')
        .mockReturnValueOnce(throwError(() => new ApiError(403)));
      await press(root, 'Mark as done');
      await press(find(root, 'dialog[open]'), 'Mark as done');
      expect(find(root, 'bx-list-report').textContent).toContain('Nothing changed: 1 skipped.');
      expect(find(root, 'bx-list-report').textContent).toContain('Mila');
      expect(TestBed.inject(AdminNavBadges).refresh).toHaveBeenCalledWith(true);
      expect(await firstValueFrom(api.get(MILA))).toEqual(
        expect.objectContaining({ status: 'new' }),
      );
      change.mockRestore();
      find<HTMLInputElement>(root, 'tbody input').click();
      await update();
      await press(root, 'Mark as done');
      await press(find(root, 'dialog[open]'), 'Mark as done');
      expect(toasts()).toContain('1 request marked as done.');
      await harness.navigateByUrl('/contact/requests?status=done');
      await update();
      find<HTMLInputElement>(root, 'tbody input').click();
      await update();
      await press(root, 'Reopen');
      await press(find(root, 'dialog[open]'), 'Reopen');
      expect(toasts()).toContain('1 request reopened.');
      expect(await firstValueFrom(api.get(MILA))).toEqual(
        expect.objectContaining({ status: 'read' }),
      );
    },
  );

  it('keeps the rows, the tab counts and the footer while the list is refreshed', async () => {
    const root = await open('/contact/requests');
    const pending = new Subject<ContactRequestPage>();
    const page = await firstValueFrom(api.list({ status: 'open' }));
    jest.spyOn(api, 'list').mockReturnValue(pending);
    find<HTMLButtonElement>(root, 'bx-icon-button button').click();
    fixture.detectChanges();
    expect(find(root, 'bx-list-rows').getAttribute('aria-busy')).toBe('true');
    expect(root.querySelectorAll('tbody tr')).toHaveLength(8);
    expect(root.querySelector('bx-skeleton')).toBeNull();
    expect(find<HTMLSelectElement>(root, 'bx-pagination select').disabled).toBe(false);
    expect(root.querySelector('bx-pagination .range')).not.toBeNull();
    expect(texts(root, '[role="tab"]')).toEqual([
      'Open (8)',
      'New (7)',
      'Done (1)',
      'Spam (1)',
      'Trash (0)',
    ]);
    pending.next(page);
    pending.complete();
    await update();
    expect(find(root, 'bx-list-rows').getAttribute('aria-busy')).toBe('false');
  });

  it('shows an error state with the status when the list cannot load', async () => {
    const root = await open('/contact/requests', FAKE_CONTACT, {
      delayMs: 0,
      failWith: 500,
    });
    const error = find(root, 'bx-error-state');

    expect(error.querySelector('[role="alert"]')).not.toBeNull();
    expect(error.textContent).toContain('Not loaded');
    expect(error.querySelector('dd')?.textContent?.trim()).toBe('500');
    expect(texts(root, '[role="tab"]')).toEqual(['Open', 'New', 'Done', 'Spam', 'Trash']);
    expect(find<HTMLSelectElement>(root, 'bx-pagination select').disabled).toBe(true);
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    expect(root.querySelector('bx-pagination a[href]')).toBeNull();
  });
});

describe('AdminContactDetail', () => {
  it.each([
    ['en', 'Reply'],
    ['de', 'Antwort'],
    ['fr', 'Réponse'],
    ['es', 'Respuesta'],
    ['it', 'Risposta'],
    ['nl', 'Antwoord'],
    ['pl', 'Odpowiedź'],
  ] as const)('uses a neutral reply label and title in %s', async (locale, label) => {
    const root = await open(`/contact/requests/${MILA}`, FAKE_CONTACT, undefined, locale);
    expect(find(root, '.reply-editor label').textContent?.trim()).toBe(label);
    expect(find(root, '.composer h2').textContent?.trim()).toBe(label);
  });

  const STAFF = { id: 'staff', label: 'Jonas Keller' };
  const entry = (
    id: string,
    kind: ContactConversationItem['kind'],
    message = id,
  ): ContactConversationItem => ({
    id,
    kind,
    message,
    author: STAFF,
    status: kind === 'reply' ? 'queued' : null,
    createdAt: '2026-11-18T12:00:00Z',
  });
  const page = (
    items: readonly ContactConversationItem[],
    number = 1,
    pages = 1,
  ): ContactConversationPage => ({
    items,
    total: items.length,
    page: number,
    pages,
  });
  it('waits for the request version before fetching the conversation', async () => {
    await open('/contact/requests');
    const detail = await firstValueFrom(api.get(MILA));
    const conversation = jest.spyOn(api, 'conversation');
    jest.spyOn(api, 'get').mockReturnValue(
      of(detail).pipe(
        delay(0),
        map(item => {
          expect(conversation).not.toHaveBeenCalled();
          return item;
        }),
      ),
    );
    await harness.navigateByUrl('/contact/requests/' + MILA);
    await update();
    expect(conversation).toHaveBeenCalledWith(MILA, undefined);
  });

  it('keeps a request done when another employee finishes it while the detail loads', async () => {
    await open('/contact/requests');
    const original = await firstValueFrom(api.get(MILA));
    expect(original.status).toBe('new');
    jest.spyOn(api, 'get').mockReturnValueOnce(of(original));
    await firstValueFrom(api.setStatus(MILA, 'done'));
    await harness.navigateByUrl('/contact/requests/' + MILA);
    await update();
    expect((await firstValueFrom(api.get(MILA))).status).toBe('done');
    expect(harness.routeNativeElement?.textContent).toContain('Reopen');
  });

  it('echoes the original request version when opening a new request marks it read', async () => {
    await open('/contact/requests');
    const seenAt = '2031-03-02T12:00:00.123456Z';
    api.receive(MILA, seenAt);
    const patch = jest.spyOn(api, 'setStatus');
    await harness.navigateByUrl('/contact/requests/' + MILA);
    await update();
    expect(patch).toHaveBeenCalledWith(MILA, 'read', { openedFrom: 'new', seenAt });
    expect(harness.routeNativeElement?.textContent).toContain(
      'An answer could not be matched for certain. Compare the sender in the mailbox before you reply.',
    );
    expect((await firstValueFrom(api.importStatus())).unmatchedCount).toBe(0);
    await harness.navigateByUrl('/contact/requests/' + EMMA);
    await update();
    expect(harness.routeNativeElement?.textContent).not.toContain(
      'Compare the sender in the mailbox before you reply.',
    );
  });

  it('keeps the mark on a done request for a reader without status permission', async () => {
    await open('/contact/requests', {
      ...FAKE_CONTACT,
      permissions: ['contact.read', 'admin.access'],
    });
    api.receive(NOAH, '2031-03-02T12:00:00.123456Z', entry('fresh', 'customerReply', 'Later'));
    const patch = jest.spyOn(api, 'setStatus');
    await harness.navigateByUrl('/contact/requests/' + NOAH);
    await update();
    expect(TestBed.inject(AdminPageLabel).status()?.label).toBe('New customer answer');
    expect(patch).not.toHaveBeenCalled();
  });

  it('keeps an unread answer when the conversation fails and acknowledges only after retry', async () => {
    const root = await open('/contact/requests?status=activity');
    const seenAt = '2031-03-02T12:00:00.123456Z';
    api.receive(NOAH, seenAt, entry('fresh', 'customerReply', 'Later'));
    jest.spyOn(api, 'conversation').mockReturnValueOnce(throwError(() => new Error('offline')));
    const refresh = jest.spyOn(TestBed.inject(AdminNavBadges), 'refresh');
    const activity = () => firstValueFrom(api.list({ status: 'activity' }));
    const before = (await activity()).total;
    const original = api.setStatus.bind(api);
    const displayed: boolean[] = [];
    const patch = jest.spyOn(api, 'setStatus').mockImplementation((...args) => {
      displayed.push(
        root
          .querySelector('[data-entry-id="customerReply:fresh"]')
          ?.textContent?.includes('Later') === true,
      );
      return original(...args);
    });
    await harness.navigateByUrl('/contact/requests/' + NOAH);
    await update();
    expect(root.textContent).toContain('The conversation could not be loaded.');
    expect((await firstValueFrom(api.get(NOAH))).unreadReply).toBe(true);
    expect(patch).not.toHaveBeenCalled();
    expect((await activity()).total).toBe(before);
    expect(refresh).not.toHaveBeenCalled();
    await press(root, 'Try again');
    expect(displayed).toEqual([true]);
    expect(patch).toHaveBeenCalledWith(NOAH, 'done', { openedFrom: 'done', seenAt });
    expect((await activity()).total).toBe(before - 1);
    expect(refresh).toHaveBeenCalledWith(true);
  });

  it.each(['leave', 'arrival'] as const)('protects a pending conversation on %s', async action => {
    await open('/contact/requests');
    const seenAt = '2031-03-02T12:00:00.123456Z';
    api.receive(EMMA, seenAt, entry('first', 'customerReply'));
    const snapshot = await firstValueFrom(api.conversation(EMMA));
    const pending = new Subject<ContactConversationPage>();
    jest.spyOn(api, 'conversation').mockReturnValueOnce(pending);
    const patch = jest.spyOn(api, 'setStatus');
    await harness.navigateByUrl('/contact/requests/' + EMMA);
    await update();
    expect(patch).not.toHaveBeenCalled();
    if (action === 'leave') await harness.navigateByUrl('/contact/requests');
    else api.receive(EMMA, '2031-03-02T12:00:00.123457Z', entry('second', 'customerReply'));
    pending.next(snapshot);
    await update();
    if (action === 'leave') expect(patch).not.toHaveBeenCalled();
    else {
      expect(patch).toHaveBeenCalledTimes(1);
      expect(patch).toHaveBeenCalledWith(EMMA, 'read', { openedFrom: 'read', seenAt });
      expect(harness.routeNativeElement?.textContent).toContain('A newer answer has arrived.');
    }
    expect((await firstValueFrom(api.get(EMMA))).unreadReply).toBe(true);
  });

  it('keeps a request done when a colleague finishes it before the reply renders', async () => {
    await open('/contact/requests');
    const seenAt = '2031-03-02T12:00:00.123456Z';
    api.receive(MILA, seenAt, entry('fresh', 'customerReply', 'Later'));
    const snapshot = await firstValueFrom(api.conversation(MILA));
    const pending = new Subject<ContactConversationPage>();
    jest.spyOn(api, 'conversation').mockReturnValueOnce(pending);
    await harness.navigateByUrl('/contact/requests/' + MILA);
    await update();
    await firstValueFrom(api.setStatus(MILA, 'done'));
    pending.next(snapshot);
    await update();
    expect(await firstValueFrom(api.get(MILA))).toMatchObject({
      status: 'done',
      unreadReply: true,
    });
    expect(harness.routeNativeElement?.textContent).toContain('Reopen');
  });

  it('waits for the matching entry on an earlier page of a new request', async () => {
    const root = await open('/contact/requests');
    const seenAt = '2031-03-02T12:00:00.123456Z';
    const badgeCount = async (): Promise<number> =>
      (await firstValueFrom(api.list({ status: 'open', limit: 1 }))).counts.new;
    const before = await badgeCount();
    const answer = entry('imported', 'customerReply');
    api.receive(MILA, seenAt, answer);
    jest
      .spyOn(api, 'conversation')
      .mockReturnValueOnce(of(page([entry('other', 'customerReply')], 1, 2)))
      .mockReturnValueOnce(of(page([{ ...answer, replyUpdatedAt: seenAt }], 2, 2)));
    const patch = jest.spyOn(api, 'setStatus');
    await harness.navigateByUrl('/contact/requests/' + MILA);
    await update();
    expect(patch).not.toHaveBeenCalled();
    expect(await badgeCount()).toBe(before);
    await press(root, 'Show earlier entries (New customer answer)');
    expect(await badgeCount()).toBe(before - 1);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledWith(MILA, 'read', { openedFrom: 'new', seenAt });
  });

  it('keeps hidden correspondence unread even when the employee marks the request done', async () => {
    const root = await open('/contact/requests', {
      ...FAKE_CONTACT,
      permissions: ['admin.access', 'contact.read', 'contact.status'],
    });
    api.receive(EMMA, '2031-03-02T12:00:00.123456Z', entry('hidden', 'customerReply'));
    jest.spyOn(api, 'conversation').mockReturnValue(of(page([])));
    const patch = jest.spyOn(api, 'setStatus');
    await harness.navigateByUrl('/contact/requests/' + EMMA);
    await update();
    expect(patch).not.toHaveBeenCalled();
    await press(root, 'Mark as done');
    expect(patch).toHaveBeenCalledWith(EMMA, 'done', { seenAt: null });
    expect(await firstValueFrom(api.get(EMMA))).toMatchObject({
      status: 'done',
      unreadReply: true,
    });
  });

  it('acknowledges an unread answer without reopening a done request', async () => {
    const root = await open('/contact/requests?status=done');
    const seenAt = '2031-03-02T12:00:00.123456Z';
    api.receive(NOAH, seenAt, entry('fresh', 'customerReply', 'Later'));
    (harness.routeDebugElement?.componentInstance as InboxControls).refresh();
    await update();
    expect(root.textContent).toContain('New customer answer');
    const patch = jest.spyOn(api, 'setStatus');
    await harness.navigateByUrl('/contact/requests/' + NOAH);
    await update();
    expect(patch).toHaveBeenCalledWith(NOAH, 'done', { openedFrom: 'done', seenAt });
    expect(await firstValueFrom(api.get(NOAH))).toMatchObject({
      status: 'done',
      unreadReply: false,
    });
  });

  it('distinguishes missing and partial text and renders ten inert file names', async () => {
    const files = Array.from({ length: 14 }, (_, index) => ({
      name: '<img src=x>' + String(index),
      type: 'image/png',
      bytes: 3250586,
      part: String(index),
    }));
    files[1] = { name: '', bytes: 40, type: 'message/rfc822', part: '1' };
    jest.spyOn(FakeContactRequestsApi.prototype, 'conversation').mockReturnValue(
      of(
        page([
          {
            ...entry('short', 'customerReply'),
            textState: 'shortened',
            automatic: true,
            attachments: files,
            attachmentCount: 14,
          },
          { ...entry('bad', 'customerReply', ''), textState: 'unreadable' },
          entry('empty', 'customerReply', ''),
        ]),
      ),
    );
    const root = await open('/contact/requests/' + EMMA);
    expect(root.textContent).toContain('This answer is longer. Read the rest in the mailbox.');
    expect(root.textContent).toContain('Sent automatically by the other side.');
    expect(root.textContent).toContain('The text of this answer could not be read.');
    expect(root.textContent).toContain('not proof of identity');
    expect(
      texts(root, '.hint').filter(text => text === 'This answer contains no text.'),
    ).toHaveLength(1);
    expect(texts(root, '.thread .attachment-list li')).toHaveLength(10);
    expect(root.textContent?.replace(/\s+/g, ' ')).toContain(
      '<img src=x>0 · image/png · about 3 MB',
    );
    expect(texts(root, '.thread .attachment-list li')[1]?.replace(/\s+/g, ' ')).toBe(
      'message/rfc822 · under 1 kB',
    );
    expect(root.textContent).toContain('and 4 more');
    expect(root.querySelector('.attachment-list a,.attachment-list img')).toBeNull();
  });

  it.each([
    [EMMA, 'Mark as done', 'done'],
    [NOAH, 'Reopen', 'read'],
  ] as const)('reloads a newer reply on %s without leaving', async (id, label, status) => {
    const root = await open('/contact/requests');
    const seenAt = '2031-03-02T12:00:00.123456Z';
    api.receive(id, seenAt);
    await harness.navigateByUrl('/contact/requests/' + id);
    await update();
    api.receive(
      id,
      '2031-03-02T12:00:00.123457Z',
      entry('fresh', 'customerReply', 'Later message'),
    );
    const patch = jest.spyOn(api, 'setStatus');
    await press(root, label);
    expect(patch).toHaveBeenCalledWith(id, status, { seenAt });
    expect(root.textContent).toContain('A newer answer has arrived. The request stays marked.');
    expect(root.textContent).toContain('Later message');
  });

  // Stable server order, including ties: each window ends before the first entry on the screen.
  const history = Array.from({ length: 45 }, (_, index) => ({
    ...entry(`entry-${String(index).padStart(2, '0')}`, 'note'),
    createdAt: `2026-11-18T12:${String(Math.floor(index / 3)).padStart(2, '0')}:00Z`,
  }));
  const window = (number: number): ContactConversationPage => {
    const end = Math.max(0, history.length - (number - 1) * CONTACT_CONVERSATION_BATCH_SIZE);
    return {
      items: history.slice(Math.max(0, end - CONTACT_CONVERSATION_BATCH_SIZE), end),
      total: history.length,
      page: 1,
      pages: 4 - number,
    };
  };
  const threadIds = (root: ParentNode): (string | null)[] =>
    [...root.querySelectorAll('[data-entry-id]')].map(item => item.getAttribute('data-entry-id'));
  const edit = async (
    root: ParentNode,
    value: string,
    selector = '.reply-editor textarea',
  ): Promise<void> => {
    const field = find<HTMLTextAreaElement>(root, selector);
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await update();
  };
  const menu = async (root: ParentNode, label: string): Promise<void> => {
    find<HTMLButtonElement>(root, 'bx-menu-button .trigger').click();
    await update();
    const button = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      item => item.textContent?.trim() === label,
    );
    if (!button) throw new Error('missing menu item');
    button.click();
    await update();
  };

  it('opens once, names the page, renders the request first and prepends only the server’s older window', async () => {
    const status = jest.spyOn(FakeContactRequestsApi.prototype, 'setStatus');
    const conversation = jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockImplementation((_id, before) =>
        of(
          before === undefined
            ? page(
                [
                  entry('reply', 'reply'),
                  { ...entry('assigned', 'assignment'), assignee: STAFF, assigned: true },
                ],
                1,
                2,
              )
            : page([entry('note', 'note'), { ...entry('opened', 'status'), status: 'read' }]),
        ),
      );
    const root = await open(`/contact/requests/${MILA}`);
    const label = TestBed.inject(AdminPageLabel);
    expect(label.value()).toBe('Quote for a new roof');
    expect(label.status()?.label).toBe('Answered');
    expect(label.meta()).toContain('Mila');
    expect(status.mock.calls.map(call => call.slice(0, 2))).toEqual([[MILA, 'read']]);
    expect(find(root, '.thread > li:first-child .message').textContent).toBe(
      'Could you send us a quote for our house?',
    );
    expect(label.meta()).toContain('mila@example.com');
    await press(root, 'Show earlier entries');
    expect(conversation).toHaveBeenLastCalledWith(MILA, 'reply:reply');
    expect(
      [...root.querySelectorAll('[data-entry-id]')].map(item => item.getAttribute('data-entry-id')),
    ).toEqual(['note:note', 'status:opened', 'reply:reply', 'assignment:assigned']);
    expect(texts(root, '.change-line .sr-only')).toEqual(['State change', 'Assignment change']);
    expect(root.querySelector('.thread[aria-live]')).toBeNull();
    expect(root.textContent).not.toContain('SMTP');
    expect(root.textContent).not.toContain('Internal team history');
  });

  it('prepends three complete chronological windows and replaces them on page-1 refresh without navigation', async () => {
    const second = new Subject<ContactConversationPage>();
    const third = new Subject<ContactConversationPage>();
    const refresh = new Subject<ContactConversationPage>();
    const conversation = jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockReturnValueOnce(of(window(1)))
      .mockReturnValueOnce(second)
      .mockReturnValueOnce(third)
      .mockReturnValueOnce(refresh);
    const url = `/contact/requests/${EMMA}?status=open&page=3&size=50&sort=subject&direction=asc&search=roof&assignment=mine&from=2026-11-01&to=2026-11-24`;
    const root = await open(url);
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate');
    const navigateByUrl = jest.spyOn(router, 'navigateByUrl');
    expect(threadIds(root)).toEqual(history.slice(25).map(conversationEntryKey));

    for (const [number, response] of [
      [2, second],
      [3, third],
    ] as const) {
      await press(root, 'Show earlier entries');
      expect(conversation).toHaveBeenLastCalledWith(
        EMMA,
        number === 2 ? 'note:entry-25' : 'note:entry-05',
      );
      response.next(window(number));
      await update();
      expect(threadIds(root)).toEqual(
        history.slice(number === 2 ? 5 : 0).map(conversationEntryKey),
      );
      expect(router.url).toBe(url);
    }
    expect(new Set(threadIds(root)).size).toBe(45);
    expect(texts(root, '.thread > li:first-child .message')).toEqual([
      'Please send me your brochure.\nOur address:\nRue 1, Lyon',
    ]);

    find<HTMLButtonElement>(root, 'button[aria-label="Refresh the conversation"]').click();
    await update();
    expect(conversation.mock.calls).toEqual([
      [EMMA, undefined],
      [EMMA, 'note:entry-25'],
      [EMMA, 'note:entry-05'],
      [EMMA, undefined],
    ]);
    refresh.next(window(1));
    await update();
    expect(threadIds(root)).toEqual(history.slice(25).map(conversationEntryKey));
    expect(router.url).toBe(url);
    expect(navigate).not.toHaveBeenCalled();
    expect(navigateByUrl).not.toHaveBeenCalled();
    conversation.mockReturnValue(of(window(2)));
    await press(root, 'Show earlier entries');
    expect(conversation).toHaveBeenLastCalledWith(EMMA, 'note:entry-25');
    expect(threadIds(root)).toEqual(history.slice(5).map(conversationEntryKey));
    conversation.mockReturnValue(of(window(1)));
    await harness.navigateByUrl('/contact/requests?size=50');
    await update();
    const callsBeforeReentry = conversation.mock.calls.length;
    await harness.navigateByUrl(url);
    await update();
    expect(conversation).toHaveBeenCalledTimes(callsBeforeReentry + 1);
    expect(conversation).toHaveBeenLastCalledWith(EMMA, undefined);
    expect(threadIds(root)).toHaveLength(20);
    expect(threadIds(root)).toEqual(
      history.slice(-CONTACT_CONVERSATION_BATCH_SIZE).map(conversationEntryKey),
    );
    expect(router.url).toBe(url);
  });

  // Issue 3012: 21 entries, and a colleague adds a note between the two requests.
  it('shows every entry once when somebody writes before the earlier ones are read', async () => {
    const all = history.slice(0, 21);
    const conversation = jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockImplementation((_id, before) => {
        const place = all.findIndex(item => conversationEntryKey(item) === before);
        const rest = place < 0 ? all : all.slice(0, place);
        return of(page(rest.slice(-20), 1, Math.ceil(rest.length / 20)));
      });
    const root = await open(`/contact/requests/${EMMA}`);
    expect(threadIds(root)).toHaveLength(20);
    all.push({ ...entry('meanwhile', 'note'), createdAt: '2026-11-19T12:00:00Z' });
    await press(root, 'Show earlier entries');
    expect(threadIds(root)).toEqual(history.slice(0, 21).map(conversationEntryKey));
    expect(root.textContent).not.toContain('Show earlier entries');
    find<HTMLButtonElement>(root, 'button[aria-label="Refresh the conversation"]').click();
    await update();
    expect(threadIds(root)).toEqual(all.slice(-20).map(conversationEntryKey));

    // Whatever a server answers: one entry stands there once.
    conversation.mockReturnValue(of(page(all.slice(0, 5))));
    await press(root, 'Show earlier entries');
    expect(threadIds(root)).toEqual(all.map(conversationEntryKey));
  });

  // Issue 3012: the browser names notes and replies, so one id may stand for both.
  it('keeps a note and a reply with the same id, on one page and across two', async () => {
    const windows = new Map<string | undefined, ContactConversationPage>([
      [undefined, page([entry('twin', 'note', 'The note'), entry('other', 'reply')], 1, 2)],
      ['note:twin', page([entry('twin', 'reply', 'The reply'), entry('other', 'note')])],
    ]);
    jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockImplementation((_id, before) => of(windows.get(before) ?? page([])));
    const root = await open(`/contact/requests/${EMMA}`);
    await press(root, 'Show earlier entries');
    expect(threadIds(root)).toEqual(['reply:twin', 'note:other', 'note:twin', 'reply:other']);
    expect(root.textContent).toContain('The note');
    expect(root.textContent).toContain('The reply');
  });

  it('ignores an older-window response superseded by a refresh of the same request', async () => {
    const earlier = new Subject<ContactConversationPage>();
    const refresh = new Subject<ContactConversationPage>();
    const conversation = jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockReturnValueOnce(of(window(1)))
      .mockReturnValueOnce(earlier)
      .mockReturnValueOnce(refresh);
    const root = await open(`/contact/requests/${EMMA}`);
    await press(root, 'Show earlier entries');
    find<HTMLButtonElement>(root, 'button[aria-label="Refresh the conversation"]').click();
    await update();
    expect(conversation.mock.calls).toEqual([
      [EMMA, undefined],
      [EMMA, 'note:entry-25'],
      [EMMA, undefined],
    ]);
    refresh.next(window(1));
    await update();
    earlier.next(window(2));
    await update();
    expect(threadIds(root)).toEqual(history.slice(25).map(conversationEntryKey));
    // A discarded response must not move the place where the next one ends.
    conversation.mockReturnValue(of(window(2)));
    await press(root, 'Show earlier entries');
    expect(conversation).toHaveBeenLastCalledWith(EMMA, 'note:entry-25');
    expect(threadIds(root)).toEqual(history.slice(5).map(conversationEntryKey));
  });

  it.each(['success', 'failure'] as const)(
    'ignores a stale conversation %s after switching requests',
    async outcome => {
      const earlier = new Subject<ContactConversationPage>();
      const current = new Subject<ContactConversationPage>();
      const conversation = jest
        .spyOn(FakeContactRequestsApi.prototype, 'conversation')
        .mockReturnValueOnce(of(window(1)))
        .mockReturnValueOnce(earlier)
        .mockReturnValueOnce(current);
      const root = await open(`/contact/requests/${EMMA}?status=done&page=3`);
      await press(root, 'Show earlier entries');
      const url = `/contact/requests/${NOAH}?status=done&page=3`;
      await harness.navigateByUrl(url);
      await update();
      expect(conversation.mock.calls).toEqual([
        [EMMA, undefined],
        [EMMA, 'note:entry-25'],
        [NOAH, undefined],
      ]);
      expect(threadIds(root)).toEqual([]);
      if (outcome === 'success') earlier.next(window(2));
      else earlier.error(new Error('stale failure'));
      await update();
      expect(threadIds(root)).toEqual([]);
      expect(root.textContent).not.toContain('The conversation could not be loaded.');
      expect(root.querySelector('.conversation bx-skeleton')).not.toBeNull();
      current.next(page([entry('noah-only', 'note')], 1));
      await update();
      expect(threadIds(root)).toEqual(['note:noah-only']);
      expect(root.querySelector('.conversation bx-skeleton')).toBeNull();
      expect(TestBed.inject(Router).url).toBe(url);
    },
  );

  it('keeps hostile content and protected attachment names as text, with incoming notices', async () => {
    const get = FakeContactRequestsApi.prototype.get;
    jest.spyOn(FakeContactRequestsApi.prototype, 'get').mockImplementation(function (
      this: FakeContactRequestsApi,
      id,
    ) {
      return get.call(this, id).pipe(
        map(item => ({
          ...item,
          message: 'Line one\n<script>canary()</script>',
          attachments: [
            {
              id: 'file',
              name: '<img src=x onerror=canary()>',
              mime: 'text/plain',
              bytes: 1024,
              url: '/protected-file',
            },
          ],
        })),
      );
    });
    jest.spyOn(FakeContactRequestsApi.prototype, 'conversation').mockReturnValue(
      of(
        page([
          {
            ...entry('incoming', 'customerReply', '<script>incomingCanary()</script>'),
            reportedFrom: 'reported@example.invalid',
            attachmentPresent: true,
          },
          { ...entry('note', 'note', 'team-only-canary') },
        ]),
      ),
    );
    const root = await open(`/contact/requests/${EMMA}`);
    expect(texts(root, '.thread .message')).toEqual([
      'Line one\n<script>canary()</script>',
      '<script>incomingCanary()</script>',
      'team-only-canary',
    ]);
    expect(root.querySelector('.thread script, .thread img')).toBeNull();
    const file = find<HTMLAnchorElement>(root, '.attachment-list a');
    expect(file.textContent).toBe('<img src=x onerror=canary()>');
    expect(file.hasAttribute('download')).toBe(true);
    expect(file.getAttribute('href')).toBe('/protected-file');
    expect(root.textContent).toContain(
      'The sender address is reported by the message and is not proof of identity.',
    );
    expect(root.textContent).toContain('An attachment was present but was not imported.');
    const preview = jest
      .spyOn(ContactRepliesApi.prototype, 'preview')
      .mockReturnValue(of({ subject: 'Re: Brochure', html: '<p>safe</p>', text: 'safe' }));
    await press(root, 'Preview');
    expect(preview.mock.calls[0]?.[1].message).not.toContain('team-only-canary');
    expect(find(root, 'iframe[data-testid="email-frame"]').getAttribute('sandbox')).toBe('');
  });

  it('renders details and the inline composer when conversation and staff side requests fail', async () => {
    jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockReturnValue(throwError(() => new Error('private')));
    jest
      .spyOn(FakeContactRequestsApi.prototype, 'staff')
      .mockReturnValue(throwError(() => new Error('private staff')));
    const root = await open(`/contact/requests/${MILA}`);
    expect(root.textContent).toContain('The conversation could not be loaded.');
    expect(find(root, '.details').textContent).toContain('mila@example.com');
    expect(find<HTMLTextAreaElement>(root, '.reply-editor textarea').value).toBe(
      'Hello Mila Novak,\n\n',
    );
    expect(root.textContent).not.toContain('private staff');
    expect(find(root, '.reply-editor bx-form-field').textContent).toContain('of 20,000 characters');
  });

  it('uses the server greeting and the request language, keeps both drafts, and focuses each selected field', async () => {
    const get = FakeContactRequestsApi.prototype.get;
    jest.spyOn(FakeContactRequestsApi.prototype, 'get').mockImplementation(function (
      this: FakeContactRequestsApi,
      id,
    ) {
      return get
        .call(this, id)
        .pipe(map(item => ({ ...item, greeting: 'Guten Tag Mila,\n\n', mailLanguage: 'de' })));
    });
    const root = await open(`/contact/requests/${EMMA}`);
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Guten Tag Mila,\n\n');
    expect(root.textContent).toContain('Mail language: German');
    await edit(root, 'Draft answer');
    await press(root, 'Internal note');
    expect(document.activeElement).toBe(find(root, '.note-editor textarea'));
    await edit(root, 'Private draft', '.note-editor textarea');
    expect(find(root, '.note-editor bx-form-field').textContent).toContain(
      '13 of 5,000 characters',
    );
    await press(root, 'Reply by mail');
    expect(document.activeElement).toBe(find(root, '.reply-editor textarea'));
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Draft answer');
    const navigate = TestBed.inject(Router).navigateByUrl('/contact/requests');
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    expect(find(root, 'dialog[open]').textContent).toContain('Discard');
    await press(find(root, 'dialog[open]'), 'Stay');
    await navigate;
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Draft answer');
    await press(root, 'Internal note');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Private draft');
  });

  it('keeps conversation and composer in a wrapping flex column within the stylesheet budget', async () => {
    const root = await open(`/contact/requests/${MILA}`);
    const main = find(root, '.request-main');
    expect(Array.from(main.children).map(element => element.className)).toEqual([
      'conversation',
      'composer',
    ]);
    expect(main.nextElementSibling).toBe(find(root, '.details'));
    expect(find(root, '.reply-editor').nextElementSibling).toBe(find(root, '.reply-preview'));
    expect(root.querySelector('.composer-grid')).toBeNull();
    // Jest strips component styles. Check the layout contract with the production Sass/Tailwind pipeline.
    const style = document.createElement('style');
    const [css, bytes] = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
        import * as sass from 'sass';
        import postcss from 'postcss';
        import tailwind from '@tailwindcss/postcss';
        import { createRequire } from 'node:module';
        import { getSupportedBrowsers, transformSupportedBrowsersToTargets } from '@angular/build/private';
        const { transform } = createRequire(import.meta.resolve('@angular/build'))('esbuild');
        const path = 'libs/core/contexts/contact/admin/admin-contact-detail/admin-contact-detail.scss';
        const result = await postcss([tailwind({ optimize: false })])
          .process(sass.compile(path).css, { from: path });
        const minified = await transform(result.css, {
          loader: 'css', minify: true, supported: { nesting: false },
          target: transformSupportedBrowsersToTargets(getSupportedBrowsers(process.cwd(), { warn() {} })),
        });
        process.stdout.write(JSON.stringify([
          minified.code.replaceAll(':host', 'bx-admin-contact-detail'),
          Buffer.byteLength(minified.code),
        ]));
        `,
        ],
        { encoding: 'utf8' },
      ),
    ) as [string, number];
    expect(bytes).toBeLessThanOrEqual(7000);
    style.textContent = css;
    document.head.append(style);
    try {
      const layout = getComputedStyle(main);
      expect(layout.display).toBe('flex');
      expect(layout.flexDirection).toBe('column');
      const conversation = getComputedStyle(find(root, '.conversation'));
      expect(conversation.flexShrink).toBe('0');
      expect(conversation.overflowWrap).toBe('anywhere');
      const message = find(root, '.message');
      message.textContent = 'unbroken'.repeat(30);
      expect(getComputedStyle(message).overflowWrap).toBe('anywhere');
      expect(getComputedStyle(message).whiteSpace).toBe('pre-wrap');
      expect(layout.alignSelf).toBe('flex-start');
    } finally {
      style.remove();
    }
  });

  it('renders a manual preview below the form, marks it stale, and keeps text on a preview failure', async () => {
    const preview = jest.spyOn(ContactRepliesApi.prototype, 'preview').mockReturnValue(
      of({
        subject: 'Re: Quote',
        html: '<p>Hello</p>',
        text: 'Hello',
      }),
    );
    const root = await open(`/contact/requests/${MILA}`);
    const field = find<HTMLTextAreaElement>(root, 'textarea');
    expect(field.value).not.toContain('> ');
    const quote = find<HTMLInputElement>(root, 'bx-checkbox input');
    expect(quote.checked).toBe(true);
    quote.click();
    await update();
    await edit(root, 'Hello\nTwo lines');
    await press(root, 'Preview');
    expect(preview.mock.calls[0]?.[1]).toMatchObject({ message: 'Hello\nTwo lines', quote: false });
    expect(document.activeElement).toBe(find(root, '.preview-title'));
    expect(root.querySelector('bx-mail-preview[data-layout="stack"]')).not.toBeNull();
    await edit(root, 'Changed answer');
    expect(root.textContent).toContain('The preview is out of date.');
    expect(preview).toHaveBeenCalledTimes(1);
    preview.mockReturnValue(throwError(() => new ApiError(503)));
    await press(root, 'Refresh preview');
    expect(root.textContent).toContain('The preview could not be loaded.');
    expect(field.value).toBe('Changed answer');
    expect(root.querySelector('bx-mail-preview')).not.toBeNull();
  });

  it('keeps the id and text after an unknown outcome, blocks concurrent sends, and focuses the accepted entry', async () => {
    const result = new Subject<ContactReply>();
    const send = jest.spyOn(ContactRepliesApi.prototype, 'send').mockReturnValue(result);
    const conversation = jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockReturnValue(of(page([])));
    const root = await open(`/contact/requests/${MILA}`);
    await edit(root, 'One answer\nLine two');
    await press(root, 'Send reply');
    await press(root, 'Send reply');
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await firstValueFrom(
        of((harness.routeDebugElement?.componentInstance as AdminContactDetail).canLeave()),
      ),
    ).toBe(false);
    result.error(new ApiError(0));
    await update();
    expect(root.textContent).toContain('It is not known whether the reply was sent.');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('One answer\nLine two');
    expect(document.activeElement).toBe(find(root, 'textarea'));
    expect(conversation.mock.calls.length).toBeGreaterThan(1);
    expect(send).toHaveBeenCalledTimes(1);
    const id = send.mock.calls[0]?.[1].id;
    conversation.mockReturnValue(of(page([entry(id ?? '', 'reply', 'One answer\nLine two')])));
    send.mockReturnValue(
      of({
        id: id ?? '',
        message: 'One answer\nLine two',
        subject: 'Re: Quote',
        status: 'queued',
        direction: 'outgoing',
        reportedFrom: null,
        attachmentPresent: false,
        createdAt: '2026-11-18T12:00:00Z',
      }),
    );
    await press(root, 'Send reply');
    expect(send.mock.calls[1]?.[1]).toEqual(send.mock.calls[0]?.[1]);
    expect(document.activeElement).toBe(find(root, '[data-entry-id]'));
    expect(root.querySelector('.composer [role="status"]')?.textContent?.trim()).toBe(
      'The reply is being sent.',
    );
  });

  it('focuses and announces a conflicting reply without losing its text or sending it again', async () => {
    const send = jest
      .spyOn(ContactRepliesApi.prototype, 'send')
      .mockReturnValue(throwError(() => new ApiError(409)));
    const root = await open(`/contact/requests/${MILA}`);
    await edit(root, 'Keep this reply');
    await press(root, 'Send reply');
    const notice = find(root, '.reply-notice');
    expect(notice.querySelector('[role="alert"]')?.textContent).toContain(
      'It is not known whether the reply was sent.',
    );
    expect(document.activeElement).toBe(notice);
    expect(find<HTMLTextAreaElement>(root, '.reply-editor textarea').value).toBe('Keep this reply');
    await press(root, 'Send reply');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'sends once with one Undo toast, retrying only completion on failure (%s)',
    async failDone => {
      const root = await open(`/contact/requests/${EMMA}`);
      const send = jest.spyOn(ContactRepliesApi.prototype, 'send').mockReturnValue(
        of({
          id: 'sent',
          message: 'Answer',
          subject: 'Re: Brochure',
          status: 'queued',
          createdAt: '2026-11-18T12:00:00Z',
          direction: 'outgoing',
          reportedFrom: null,
          attachmentPresent: false,
        }),
      );
      jest.spyOn(api, 'conversation').mockReturnValue(of(page([entry('sent', 'reply', 'Answer')])));
      const original = api.setStatus.bind(api);
      const status = jest.spyOn(api, 'setStatus').mockImplementation(original);
      if (failDone) status.mockReturnValueOnce(throwError(() => new ApiError(503)));
      await edit(root, 'Answer');
      await press(root, 'Send and mark as done');
      if (failDone) {
        expect(TestBed.inject(Router).url).toContain(EMMA);
        expect(root.textContent).toContain(
          'The reply is being sent. The request could not be marked as done.',
        );
        expect(root.textContent).toContain('Answer');
        expect(toasts()).toEqual([]);
        await press(find(root, '.reply-editor bx-alert'), 'Mark as done');
      }
      expect(send).toHaveBeenCalledTimes(1);
      expect(status).toHaveBeenCalledTimes(failDone ? 2 : 1);
      expect(send.mock.invocationCallOrder[0]).toBeLessThan(
        status.mock.invocationCallOrder[0] ?? 0,
      );
      expect(toasts()).toEqual(['Marked as done.']);
      expect(TestBed.inject(ToastService).toasts()[0]?.action?.label).toBe('Undo');
      expect(TestBed.inject(Router).url).toBe('/contact/requests?status=open&page=1&size=20');
    },
  );

  it('returns to the filtered list on done and restores its state and counts through a real Undo click', async () => {
    const root = await open(
      `/contact/requests/${EMMA}?status=read&size=50&search=Emma&sort=name&direction=asc`,
    );
    const status = jest.spyOn(api, 'setStatus');
    await press(root, 'Mark as done');
    expect(TestBed.inject(Router).url).toBe(
      '/contact/requests?status=read&size=50&sort=name&direction=asc&search=Emma&page=1',
    );
    const toast = TestBed.inject(ToastService)
      .toasts()
      .find(item => item.action);
    expect(toast?.duration).toBe(8000);
    const region = TestBed.createComponent(ToastRegion);
    document.body.append(region.nativeElement as HTMLElement);
    region.detectChanges();
    await region.whenStable();
    find<HTMLButtonElement>(region.nativeElement as HTMLElement, 'button.action').click();
    await update();
    region.detectChanges();
    expect(status.mock.calls.map(call => call.slice(0, 2))).toEqual([
      [EMMA, 'done'],
      [EMMA, 'read'],
    ]);
    expect(root.querySelector('tbody')?.textContent).toContain('Emma Laurent');
    expect(TestBed.inject(Router).url).toContain('search=Emma');
    region.destroy();
  });

  it('assigns with a named toast, restores a failed select, and keeps notes out of reply calls', async () => {
    const root = await open(`/contact/requests/${EMMA}`);
    const select = find<HTMLSelectElement>(root, '.details select');
    const options = [...select.options].filter(item => item.value);
    select.value = options[0]?.value ?? '';
    select.dispatchEvent(new Event('change'));
    await update();
    expect(toasts()).toContain('Assigned to Alex Morgan.');
    const before = select.value;
    jest.spyOn(api, 'assign').mockReturnValue(throwError(() => new ApiError(503)));
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await update();
    expect(select.value).toBe(before);
    expect(root.textContent).toContain('The assignment could not be saved.');
    const send = jest.spyOn(ContactRepliesApi.prototype, 'send');
    await press(root, 'Internal note');
    await edit(root, 'private-note-canary', '.note-editor textarea');
    await press(root, 'Save note');
    expect(send).not.toHaveBeenCalled();
    expect(find(root, '.thread').textContent).toContain('private-note-canary');
    expect(document.activeElement?.getAttribute('data-entry-id')).not.toBeNull();
  });

  it('distinguishes automatic trash moves from staff moves without changing other authorless events', async () => {
    jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockReturnValue(
        of(
          page([
            entry('staff-trash', 'trash'),
            { ...entry('automatic-trash', 'trash'), author: null },
            { ...entry('authorless-restore', 'restore'), author: null },
          ]),
        ),
      );
    const root = await open(`/contact/requests/${EMMA}`);
    expect(find(root, '[data-entry-id="trash:staff-trash"]').textContent).toContain(
      'Jonas Keller moved the request to trash',
    );
    expect(find(root, '[data-entry-id="trash:automatic-trash"]').textContent).toContain(
      'The request was moved to the trash automatically 30 days after it arrived as Spam or after its last restore.',
    );
    expect(find(root, '[data-entry-id="restore:authorless-restore"]').textContent).toContain(
      'Unknown staff member restored the request',
    );
  });

  it('preserves a past assignment after the assignee account has been deleted', async () => {
    jest
      .spyOn(FakeContactRequestsApi.prototype, 'conversation')
      .mockReturnValue(
        of(page([{ ...entry('assigned', 'assignment'), assigned: true, assignee: null }])),
      );
    const root = await open(`/contact/requests/${EMMA}`);
    expect(find(root, '.change-line').textContent).toContain(
      'Jonas Keller assigned the request to Unknown staff member',
    );
    expect(find(root, '.change-line').textContent).not.toContain('removed the assignment');
  });

  it.each([true, false])(
    'copies only a failed answer with its stored quote choice (%s)',
    async quoted => {
      jest.spyOn(FakeContactRequestsApi.prototype, 'conversation').mockReturnValue(
        of(
          page([
            {
              ...entry(
                'failed',
                'reply',
                quoted
                  ? 'Failed answer\n\nOn 19 Nov 2026, Emma wrote:\n> Original'
                  : 'Failed answer',
              ),
              answer: 'Failed answer',
              quoted,
              status: 'failed',
            },
            { ...entry('unknown', 'reply'), status: 'unknown' },
          ]),
        ),
      );
      const root = await open(`/contact/requests/${EMMA}`, FAKE_ADMIN);
      expect(texts(root, '.thread bx-badge')).toEqual(['Not sent', 'Not confirmed']);
      expect(root.querySelector('.thread bx-badge[data-tone="error"]')).not.toBeNull();
      expect(root.querySelectorAll('.thread bx-alert')).toHaveLength(2);
      expect(find<HTMLAnchorElement>(root, '.thread a').getAttribute('href')).toBe('/email/outbox');
      if (quoted) {
        find<HTMLInputElement>(root, '.reply-editor bx-checkbox input').click();
        await update();
      }
      expect(find<HTMLInputElement>(root, '.reply-editor bx-checkbox input').checked).toBe(!quoted);
      await press(root, 'Copy into a new reply');
      expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Failed answer');
      expect(document.activeElement).toBe(find(root, 'textarea'));
      expect(find<HTMLInputElement>(root, '.reply-editor bx-checkbox input').checked).toBe(quoted);
    },
  );

  it.each(['contact.reply', 'contact.status'])(
    'keeps permitted content when %s is absent',
    async missing => {
      const account = {
        ...FAKE_CONTACT,
        permissions: FAKE_CONTACT.permissions.filter(permission => permission !== missing),
      };
      const status = jest.spyOn(FakeContactRequestsApi.prototype, 'setStatus');
      const staff = jest.spyOn(FakeContactRequestsApi.prototype, 'staff');
      const conversation = jest.spyOn(FakeContactRequestsApi.prototype, 'conversation');
      const root = await open(`/contact/requests/${MILA}`, account);
      expect(conversation).toHaveBeenCalledWith(MILA, undefined);
      expect(root.querySelector('.reply-editor') !== null).toBe(missing !== 'contact.reply');
      expect(root.querySelector('.details select') !== null).toBe(missing !== 'contact.status');
      if (missing === 'contact.status') {
        expect(status).not.toHaveBeenCalled();
        expect(staff).not.toHaveBeenCalled();
        expect(root.querySelector('bx-menu-button')).toBeNull();
      }
      expect(root.textContent).toContain('Assigned to');
    },
  );

  it('confirms spam and deletion by sender, starts on Cancel, and releases spam without a reply composer', async () => {
    const root = await open(
      `/contact/requests/${EMMA}?size=25&assignment=mine&return=https://evil.invalid`,
      FAKE_ADMIN,
    );
    const spam = jest.spyOn(api, 'markSpam');
    await menu(root, 'Mark as spam');
    let dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('Mark the request from Emma Laurent as spam?');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    await press(dialog, 'Cancel');
    expect(spam).not.toHaveBeenCalled();
    await menu(root, 'Mark as spam');
    await press(find(root, 'dialog[open]'), 'Mark as spam');
    expect(root.textContent).toContain('This request is marked as spam.');
    expect(root.querySelector('textarea')).toBeNull();
    await press(root, 'Release for delivery');
    const draft = find<HTMLTextAreaElement>(root, '.reply-editor textarea');
    draft.value = 'Unsent draft survives moving to Trash and restoring';
    draft.dispatchEvent(new Event('input'));
    await update();
    await menu(root, 'Move to trash');
    dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('Move "Emma Laurent" to trash?');
    expect(dialog.textContent).toContain('Replies still waiting to be sent are cancelled');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    await press(dialog, 'Move to trash');
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await update();
    expect(root.textContent).toContain('read-only');
    expect(root.querySelector('textarea')).toBeNull();
    await menu(root, 'Restore');
    expect(find(root, 'dialog[open]').textContent).toContain('Cancelled replies remain unsent');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    await press(find(root, 'dialog[open]'), 'Restore');
    expect(find<HTMLTextAreaElement>(root, '.reply-editor textarea').value).toBe(
      'Unsent draft survives moving to Trash and restoring',
    );
    await menu(root, 'Move to trash');
    await press(find(root, 'dialog[open]'), 'Move to trash');
    await menu(root, 'Delete permanently');
    dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('This cannot be undone');
    await press(dialog, 'Delete permanently');
    expect(toasts()).toContain('"Emma Laurent" is permanently deleted.');
    expect(TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams).toEqual({
      status: 'open',
      assignment: 'mine',
      size: '25',
      page: '1',
    });
    expect(root.querySelector('tbody')).toBeNull();
    expect(root.querySelector('bx-empty-state')).not.toBeNull();
  });

  it('keeps clean Trash unloadable and omits restore advice and an empty menu for a reader', async () => {
    const root = await open(`/contact/requests/${EMMA}`, FAKE_ADMIN);
    await menu(root, 'Move to trash');
    await press(find(root, 'dialog[open]'), 'Move to trash');
    const unload = new Event('beforeunload', { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    await TestBed.inject(AdminSession).update({
      ...FAKE_CONTACT,
      permissions: ['admin.access', 'contact.read', 'contact.status'],
    });
    await update();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await update();
    expect(root.textContent).toContain('This request is in the trash and is read-only.');
    expect(root.textContent).not.toContain('Restore it to continue working.');
    expect(root.querySelector('bx-menu-button')).toBeNull();
  });

  it('names the prior Spam state and the new thirty-day period before restore', async () => {
    const root = await open(`/contact/requests/${SPAM}`, FAKE_ADMIN);
    await menu(root, 'Move to trash');
    await press(find(root, 'dialog[open]'), 'Move to trash');
    await menu(root, 'Restore');
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('Restore the request to “Spam”?');
    expect(dialog.textContent).toContain(
      'Restored Spam requests stay out of the trash for 30 days from the restore, then move to the trash again. Only the operator deletes them permanently.',
    );
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
  });

  it('reloads a concurrent release refusal instead of leaving stale spam controls on screen', async () => {
    const root = await open(`/contact/requests/${SPAM}`, FAKE_ADMIN);
    await firstValueFrom(api.release(SPAM));
    await press(root, 'Release for delivery');
    expect(toasts()).toContain(
      'This request has changed in the meantime. The current state is shown.',
    );
    expect(root.querySelector('.reply-editor textarea')).not.toBeNull();
    expect(TestBed.inject(AdminPageLabel).status()?.label).toBe('Needs reply');
  });

  it('reopens in place and returns to the list when marked new', async () => {
    const root = await open(`/contact/requests/${NOAH}?size=50&assignment=mine`);
    await press(root, 'Reopen');
    expect(TestBed.inject(Router).url).toContain(NOAH);
    await menu(root, 'Mark as new');
    expect(TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams).toEqual({
      status: 'open',
      assignment: 'mine',
      size: '50',
      page: '1',
    });
    expect(toasts()).toContain('Marked as new.');
  });

  it('shows a safe not-found state and a normalized way back', async () => {
    const root = await open('/contact/requests/unknown');
    expect(root.querySelector('bx-error-state')?.textContent).toContain('Request not found');
    expect(find<HTMLAnchorElement>(root, '.back a').getAttribute('href')).toBe(
      '/contact/requests?status=open',
    );
  });
});
