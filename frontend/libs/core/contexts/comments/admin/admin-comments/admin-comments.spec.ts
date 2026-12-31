import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { ApiError, ModuleState } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type AdminComment, AdminCommentsApi } from '@basic/contexts/comments/api';
import { AdminNavBadges } from '@basic/features/admin-layout';
import { TranslocoService } from '@jsverse/transloco';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import admin from '../../../../i18n/en/admin.json';
import { polyfillDialog } from '../../../../testing/dialog';
import { activeFilters, find, frame, plainText, removeFilter } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { AdminComments } from './admin-comments';

const ROW: AdminComment = {
  id: 'comment-one',
  status: 'pending',
  name: 'Anna',
  email: 'private@example.invalid',
  kind: 'guest',
  accountId: null,
  message: '<script>Plain comment text</script>',
  parentName: null,
  post: 'post-one',
  postTitle: 'A post',
  address: '/en/post',
  postGone: false,
  locale: 'en',
  createdAt: '2026-12-01T10:00:00Z',
  statusAt: '2026-12-01T10:00:00Z',
  statusBy: null,
};

const page = (rows: readonly AdminComment[] = [ROW]) => ({
  items: rows,
  total: rows.length,
  page: 1,
  pages: 1,
  counts: { pending: rows.length, approved: 0, spam: 0, trash: 0, all: rows.length },
});

async function render(
  id?: string,
  permissions = ['comments.read', 'comments.moderate', 'comments.delete'],
  contentModel = 'v4',
) {
  polyfillDialog();
  const query = new BehaviorSubject(convertToParamMap({}));
  const params = new BehaviorSubject(convertToParamMap(id === undefined ? {} : { id }));
  const grants = signal(new Set(permissions));
  const account = signal({
    id: 'moderator',
    email: 'staff@example.invalid',
    displayName: '',
    contentModel,
  });
  const api = {
    list: jest.fn().mockImplementation(() => of(page())),
    detail: jest.fn().mockImplementation(() => of({ comment: ROW, thread: [ROW] })),
    bulk: jest.fn().mockReturnValue(of({ items: [{ id: ROW.id, changed: true, reason: null }] })),
    reply: jest.fn().mockReturnValue(of({ id: 'team-reply' })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: query } },
      { provide: AdminCommentsApi, useValue: api },
      { provide: AdminNavBadges, useValue: { refresh: jest.fn().mockResolvedValue(undefined) } },
      {
        provide: AdminSession,
        useValue: {
          me: account,
          permissions: grants,
          generation: signal(1),
          can: (action: string) => grants().has(action),
        },
      },
    ],
  });
  TestBed.inject(ModuleState).adopt(['comments']);
  await useLanguage();
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(AdminComments);
  await settle(fixture);
  return {
    fixture,
    root: fixture.nativeElement as HTMLElement,
    api,
    query,
    params,
    grants,
    account,
  };
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  const result = Array.from(root.querySelectorAll('button')).find(
    item => item.textContent?.trim() === label,
  );
  if (result === undefined) throw new Error('Missing button: ' + label);
  return result;
}

function fill(fixture: ComponentFixture<unknown>, value: string): void {
  const field = (fixture.nativeElement as HTMLElement).querySelector('textarea');
  if (field === null) throw new Error('Missing reply field');
  field.value = value;
  field.dispatchEvent(new Event('input'));
  fixture.detectChanges();
}

it('passes the customer and member from the link to the list', async () => {
  const customer = '018f0000-0000-7000-8000-000000000001';
  const member = '018f0000-0000-7000-8000-000000000002';
  const { fixture, query, api } = await render();
  query.next(convertToParamMap({ customer, member, view: 'all' }));
  await settle(fixture);
  expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ customer, member, view: 'all', search: '' }),
  );
});

it.each([undefined, ROW.id])('requests no list or detail in v3 (id: %s)', async id => {
  const { fixture, api, account } = await render(id, ['comments.read'], 'v3');
  expect(api.list).not.toHaveBeenCalled();
  expect(api.detail).not.toHaveBeenCalled();
  account.update(value => ({ ...value, contentModel: 'v4' }));
  await settle(fixture);
  expect(id === undefined ? api.list : api.detail).toHaveBeenCalledTimes(1);
  account.update(value => ({ ...value, contentModel: 'v3' }));
  await settle(fixture);
  expect(api.list).toHaveBeenCalledTimes(id === undefined ? 1 : 0);
  expect(api.detail).toHaveBeenCalledTimes(id === undefined ? 0 : 1);
});

it('renders plain text and approves one row immediately with the observed state', async () => {
  const { root, fixture, api } = await render();
  expect(root.querySelector('script')).toBeNull();
  expect(root.textContent).toContain(ROW.message);
  expect(root.textContent).toContain('Pending (1)');
  button(root.querySelector('bx-table') ?? root, 'Approve').click();
  await settle(fixture);
  expect(api.bulk).toHaveBeenCalledWith('approve', [{ id: ROW.id, status: 'pending' }]);
  expect(root.querySelector('dialog')).toBeNull();
});

it('puts the focus on the next comment in sight after one has left the list', async () => {
  const second = { ...ROW, id: 'second-comment' };
  const { root, fixture, api } = await render();
  document.body.append(root);
  api.list.mockReturnValue(of(page([ROW, second])));
  (fixture.componentInstance as unknown as { refresh(): void }).refresh();
  await settle(fixture);
  const table = root.querySelector('bx-table') ?? root;
  // As on a phone. jsdom has no layout and does not know this method.
  HTMLElement.prototype.checkVisibility = function () {
    return this.closest('table') === null;
  };
  api.list.mockReturnValue(of(page([second])));
  const approve = button(find(table, '.cards'), 'Approve');
  approve.focus();
  approve.click();
  await settle(fixture);
  expect(document.activeElement).toBe(find(root, '.cards [data-comment-id="second-comment"]'));
  Reflect.deleteProperty(HTMLElement.prototype, 'checkVisibility');
  root.remove();
});

it.each([
  ['', undefined],
  [', also after a key that did nothing', undefined],
  [', unless the person has begun a search while the list loads', 'list'],
  [', unless the person has begun a search while the request runs', 'request'],
])(
  'focuses the count after the last comment has left the list of waiting comments%s',
  async (exception, searching) => {
    const { root, fixture, api } = await render();
    document.body.append(root);
    const slow = new Subject<ReturnType<typeof page>>();
    api.list.mockReturnValue(slow);
    const response = new Subject<object>();
    if (searching === 'request') api.bulk.mockReturnValue(response);
    const approve = button(root.querySelector('bx-table') ?? root, 'Approve');
    approve.focus();
    approve.click();
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(searching === 'request' ? 1 : 2);
    if (exception.includes('key')) {
      expect(document.activeElement).toBe(approve);
      approve.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    }
    const search = find<HTMLInputElement>(root, 'input[type=search]');
    if (searching) {
      search.focus();
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    }
    response.next({ items: [{ id: ROW.id, changed: true, reason: null }] });
    // The page is not stable before the list has answered, so `settle` would wait for ever.
    await frame();
    fixture.detectChanges();
    expect(api.list).toHaveBeenCalledTimes(2);
    slow.next(page([]));
    slow.complete();
    await settle(fixture);
    expect(document.activeElement === (searching ? search : find(root, '.count-line'))).toBe(true);
    root.remove();
  },
);

it.each([
  ['restore', 'Restore'],
  ['delete', 'Delete permanently'],
])('uses the shared trash view and confirms bulk %s', async (action, label) => {
  const { root, fixture, api, query } = await render();
  api.list.mockReturnValue(of(page([{ ...ROW, status: 'trash' }])));
  query.next(convertToParamMap({ view: 'trash' }));
  await settle(fixture);
  expect(root.textContent).toContain('Nothing is deleted automatically.');
  expect(root.querySelector('textarea')).toBeNull();
  root.querySelector<HTMLInputElement>('input[data-select-all]')?.click();
  await settle(fixture);
  button(root.querySelector('bx-list-toolbar .bulk') ?? root, label).click();
  await settle(fixture);
  expect(api.bulk).not.toHaveBeenCalled();
  const dialog = root.querySelector('dialog');
  if (dialog === null) throw new Error('Missing trash confirmation');
  button(dialog, label).click();
  await settle(fixture);
  expect(api.bulk).toHaveBeenCalledWith(action, [{ id: ROW.id, status: 'trash' }]);
});

it.each([
  ['pending', 'trash', 'Move to trash'],
  ['trash', 'restore', 'Restore'],
])('confirms a single %s comment before %s', async (status, action, label) => {
  const { root, fixture, api, params } = await render(ROW.id);
  api.detail.mockReturnValue(of({ comment: { ...ROW, status }, thread: [ROW] }));
  params.next(convertToParamMap({ id: 'lifecycle-comment' }));
  await settle(fixture);
  button(root, label).click();
  await settle(fixture);
  expect(api.bulk).not.toHaveBeenCalled();
  const dialog = root.querySelector('dialog');
  if (dialog === null) throw new Error('Missing lifecycle confirmation');
  button(dialog, label).click();
  await settle(fixture);
  expect(api.bulk).toHaveBeenCalledWith(action, [{ id: ROW.id, status }]);
});

it('leaves no selection behind when the action of one row is cancelled', async () => {
  const second = { ...ROW, id: 'second-comment' };
  const { root, fixture, api } = await render();
  api.list.mockReturnValue(of(page([ROW, second])));
  (fixture.componentInstance as unknown as { refresh(): void }).refresh();
  await settle(fixture);
  const count = (): string | undefined =>
    root.querySelector('bx-list-toolbar .announcement')?.textContent ?? undefined;
  const cancelTrash = async (): Promise<void> => {
    button(root.querySelector('bx-table') ?? root, 'Move to trash').click();
    await settle(fixture);
    const dialog = root.querySelector('dialog');
    if (dialog === null) throw new Error('No confirmation');
    button(dialog, 'Cancel').click();
    await settle(fixture);
  };
  await cancelTrash();
  expect(count()).toBe('0 selected');
  expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();

  root.querySelector<HTMLInputElement>('thead input')?.click();
  await settle(fixture);
  await cancelTrash();
  expect(count()).toBe('2 selected');
  expect(api.bulk).not.toHaveBeenCalled();
});

it('asks for bulk consent and shows the shared conflict result without retrying', async () => {
  const { root, fixture, api } = await render();
  api.bulk.mockReturnValue(
    of({ items: [{ id: ROW.id, changed: false, reason: 'state_conflict' }] }),
  );
  root.querySelector<HTMLInputElement>('input[data-select-all]')?.click();
  await settle(fixture);
  button(root, 'Approve').click();
  await settle(fixture);
  expect(api.bulk).not.toHaveBeenCalled();
  expect(root.querySelector('dialog')?.open).toBe(true);
  const dialog = root.querySelector('dialog');
  if (dialog === null) throw new Error('No confirmation');
  button(dialog, 'Approve').click();
  await settle(fixture);
  expect(api.bulk).toHaveBeenCalledTimes(1);
  await frame();
  fixture.detectChanges();
  expect(root.querySelector('bx-list-report')?.textContent).toContain('state conflict');
});

it('has the footer of the other lists: the entries in sight, and page numbers from the second page on', async () => {
  const { root, fixture, api, account } = await render();
  expect(plainText(find(root, 'bx-pagination .range'))).toBe('1–1 of 1');
  expect(root.querySelector('bx-pagination a')).toBeNull();
  api.list.mockReturnValue(of({ ...page(), total: 21, pages: 2 }));
  account.update(value => ({ ...value, id: 'another-moderator' }));
  await fixture.whenStable();
  expect(plainText(find(root, 'bx-pagination .range'))).toBe('1–20 of 21');
  expect(root.querySelector('bx-pagination a')).not.toBeNull();
});

it('says how many comments there are only after the answer', async () => {
  const { root, fixture, api, account } = await render();
  const line = root.querySelector('.count-line');
  expect(line?.textContent?.trim()).toBe('1 comments');
  api.list.mockReturnValue(new Subject());
  account.update(value => ({ ...value, id: 'another-moderator' }));
  fixture.detectChanges();
  expect(root.querySelector('bx-skeleton')).not.toBeNull();
  expect(line?.textContent?.trim()).toBe('');
});

it('loads no private data without read permission and removes controls after authority changes', async () => {
  const { root, fixture, api, grants } = await render(undefined, []);
  expect(api.list).not.toHaveBeenCalled();
  expect(root.textContent?.trim()).toBe('');
  grants.set(new Set(['comments.read']));
  await settle(fixture);
  expect(api.list).toHaveBeenCalledTimes(1);
  expect(root.querySelectorAll('bx-menu-button')).toHaveLength(0);
  expect(
    Array.from(root.querySelectorAll('button')).filter(
      item => item.textContent?.trim() === 'Approve',
    ),
  ).toHaveLength(0);
});

it('keeps moderation timeouts in the shared command result without retrying', async () => {
  const { root, fixture, api } = await render();
  api.bulk.mockReturnValueOnce(throwError(() => new ApiError(0, { code: 'mutation_timeout' })));
  button(root.querySelector('bx-table') ?? root, 'Approve').click();
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  expect(api.bulk).toHaveBeenCalledTimes(1);
  expect(root.querySelector('bx-list-report')?.textContent).toContain('1 unknown');
  expect(root.querySelector('bx-list-report')?.textContent).toContain(
    'Check this item before trying again.',
  );
  expect(button(root.querySelector('bx-table') ?? root, 'Approve').disabled).toBe(false);
});

it('keeps a timed-out reply and releases its publish control without retrying', async () => {
  const { root, fixture, api } = await render(ROW.id);
  api.reply.mockReturnValueOnce(throwError(() => new ApiError(0, { code: 'mutation_timeout' })));
  fill(fixture, 'Keep this team reply');
  button(root, 'Approve and reply').click();
  await settle(fixture);
  expect(api.reply).toHaveBeenCalledTimes(1);
  expect(root.querySelector('textarea')?.value).toBe('Keep this team reply');
  expect(root.querySelector('.reply-error')?.textContent).toContain(admin.comments.replyFailed);
  expect(button(root, 'Approve and reply').disabled).toBe(false);
});

it('defaults to the site attribution and approves a pending comment with the reply', async () => {
  const { root, fixture, api } = await render(ROW.id);
  fill(fixture, 'A reply from the team');
  button(root, 'Approve and reply').click();
  await settle(fixture);
  expect(api.reply).toHaveBeenCalledWith(ROW.id, {
    message: 'A reply from the team',
    as: 'site',
    status: 'pending',
    approve: true,
  });
  expect(root.querySelector('textarea')?.value).toBe('');
});

it('offers own attribution only with a display name and explains a stale missing-name refusal', async () => {
  const { root, fixture, api, account } = await render(ROW.id);
  expect(Array.from(root.querySelectorAll('option')).map(option => option.value)).not.toContain(
    'own',
  );
  account.update(person => ({ ...person, displayName: 'Moderator' }));
  await settle(fixture);
  expect(Array.from(root.querySelectorAll('option')).map(option => option.value)).toContain('own');
  const attribution = root.querySelector<HTMLSelectElement>('select');
  if (attribution === null) throw new Error('Missing attribution field');
  attribution.value = 'own';
  attribution.dispatchEvent(new Event('change'));
  fixture.detectChanges();
  api.reply.mockReturnValueOnce(
    throwError(
      () =>
        new HttpErrorResponse({
          status: 422,
          error: {
            code: 'validation',
            violations: [{ field: 'as', code: 'display_name_required' }],
          },
        }),
    ),
  );
  fill(fixture, 'Keep this attributed reply');
  button(root, 'Approve and reply').click();
  await settle(fixture);
  expect(root.querySelector('.reply-error')?.textContent).toContain(
    'Your account has no display name.',
  );
  expect(root.querySelector('textarea')?.value).toBe('Keep this attributed reply');
  expect(api.reply).toHaveBeenLastCalledWith(ROW.id, expect.objectContaining({ as: 'own' }));
});

it('uses the shared secondary line for the private address without nesting links', async () => {
  const { root } = await render();
  const author = root.querySelector('tbody th');
  expect(author?.querySelector('.row-link')?.textContent).toContain('Anna');
  expect(author?.querySelector('.cell-detail')?.textContent).toContain(ROW.email);
  expect(author?.querySelector('a a')).toBeNull();
});

it('shows customer attribution without exposing an account id or a nonexistent detail link', async () => {
  const { root, fixture, api, query } = await render(undefined, ['comments.read', 'users.read']);
  const name = '李'.repeat(100);
  api.list.mockReturnValue(
    of(page([{ ...ROW, name, kind: 'customer', accountId: 'private-account-canary' }])),
  );
  query.next(convertToParamMap({ author: 'customer' }));
  await settle(fixture);
  expect(root.textContent).toContain('Customer');
  expect(root.querySelector('.author-name')?.textContent?.trim()).toBe(name);
  expect(root.textContent).not.toContain('private-account-canary');
  expect(root.querySelector('a[href*="/users/"]')).toBeNull();
});

it('links a customer only while its detail route and the reader permission exist', async () => {
  const { root, fixture, api, query, grants } = await render(undefined, [
    'comments.read',
    'customers.read',
  ]);
  api.list.mockReturnValue(of(page([{ ...ROW, kind: 'customer', accountId: 'customer-one' }])));
  query.next(convertToParamMap({ author: 'customer' }));
  await settle(fixture);
  expect(root.querySelector('a[href="/customers/legacy/customer-one"]')).toBeNull();
  expect(root.querySelector('a[href="/customers/customer-one"]')).toBeNull();
  TestBed.inject(Router).resetConfig([
    { path: '', children: [{ path: 'customers/legacy/:id', children: [] }] },
  ]);
  api.list.mockReturnValue(of(page([{ ...ROW, kind: 'customer', accountId: 'customer-one' }])));
  query.next(convertToParamMap({ author: 'customer', language: 'en' }));
  await settle(fixture);
  expect(root.querySelector('a[href="/customers/legacy/customer-one"]')?.textContent).toBe(
    'Customer',
  );
  expect(root.querySelector('a[href="/customers/customer-one"]')).toBeNull();
  expect(root.querySelector('a a')).toBeNull();
  grants.set(new Set(['comments.read']));
  await settle(fixture);
  expect(root.querySelector('a[href="/customers/legacy/customer-one"]')).toBeNull();
  expect(root.querySelector('a[href="/customers/customer-one"]')).toBeNull();
});

it('validates the reply limit by code points and keeps an oversized draft', async () => {
  const { root, fixture, api } = await render(ROW.id);
  const oversized = 'x'.repeat(2001);
  fill(fixture, oversized);
  button(root, 'Approve and reply').click();
  await settle(fixture);
  expect(api.reply).not.toHaveBeenCalled();
  expect(root.querySelector('textarea')?.value).toBe(oversized);
  const boundary = '🙂'.repeat(2000);
  fill(fixture, boundary);
  button(root, 'Approve and reply').click();
  await settle(fixture);
  expect(api.reply).toHaveBeenCalledWith(ROW.id, {
    message: boundary,
    as: 'site',
    status: 'pending',
    approve: true,
  });
});

it('keeps a rejected reply for conflict recovery and never clears another comment draft', async () => {
  const { root, fixture, api, params } = await render(ROW.id);
  api.reply.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'state_conflict' })));
  fill(fixture, 'Keep this reply');
  button(root, 'Approve and reply').click();
  await settle(fixture);
  expect(root.querySelector('textarea')?.value).toBe('Keep this reply');
  expect(root.querySelector('.reply-error')?.textContent).toContain('state changed');
  const pending = new Subject<{ id: string }>();
  api.reply.mockReturnValueOnce(pending);
  button(root, 'Approve and reply').click();
  await settle(fixture);
  params.next(convertToParamMap({ id: 'second-comment' }));
  api.detail.mockReturnValue(of({ comment: { ...ROW, id: 'second-comment' }, thread: [] }));
  await settle(fixture);
  fill(fixture, 'A different draft');
  pending.next({ id: 'late-reply' });
  pending.complete();
  await settle(fixture);
  expect(root.querySelector('textarea')?.value).toBe('A different draft');
});

it('shows load recovery and empty views, and withholds reply for an unavailable post', async () => {
  const { root, fixture, api, query, params } = await render();
  api.list.mockReturnValueOnce(throwError(() => new ApiError(503)));
  query.next(convertToParamMap({ search: 'failure' }));
  await settle(fixture);
  expect(root.querySelector('bx-error-state')?.textContent).toContain('could not be loaded');
  api.list.mockReturnValue(of(page([])));
  button(root, 'Reload').click();
  await settle(fixture);
  const empty = (): string => plainText(find(root, 'bx-empty-state'));
  expect(empty()).toBe('No comment matches these filters. Clear filters');
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  button(root, 'Clear filters').click();
  expect(navigate.mock.lastCall?.[1]?.queryParams).toMatchObject({ search: null });
  query.next(convertToParamMap({}));
  await settle(fixture);
  expect(empty()).toBe('Nothing to check.');
  api.detail.mockReturnValue(of({ comment: { ...ROW, postGone: true }, thread: [ROW] }));
  params.next(convertToParamMap({ id: ROW.id }));
  await settle(fixture);
  expect(root.textContent).toContain('Post deleted or unavailable');
  expect(root.querySelector('textarea')).toBeNull();
});

it('names the filters that are set as chips and removes one or all of them', async () => {
  const { fixture, root, query } = await render();
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  query.next(
    convertToParamMap({
      view: 'all',
      search: 'thanks',
      language: 'de',
      author: 'guest',
      post: 'p',
    }),
  );
  await settle(fixture);
  const post = 'Post: ' + ROW.postTitle;
  expect(activeFilters(root)).toEqual({
    chips: ['Search name, e-mail or comment: thanks', 'Language: German', 'Author: Guest', post],
    button: 'Filters (4)',
  });
  // the post has no field, so its chip is the one that also stands there from md up
  expect(Array.from(root.querySelectorAll('bx-active-filters li:not(.narrow)'), plainText)).toEqual(
    [post],
  );
  removeFilter(root, 'Language: German');
  expect(navigate).toHaveBeenLastCalledWith(
    [],
    expect.objectContaining({ queryParams: { language: null, page: null } }),
  );
  find(root, 'bx-active-filters li > bx-button button').click();
  expect(navigate).toHaveBeenLastCalledWith(
    [],
    expect.objectContaining({
      queryParams: {
        customer: null,
        member: null,
        search: null,
        language: null,
        author: null,
        post: null,
        page: null,
      },
      queryParamsHandling: 'merge',
    }),
  );
});
