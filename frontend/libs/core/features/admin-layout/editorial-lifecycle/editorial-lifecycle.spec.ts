import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiError, MeApi, PageAdministrationApi } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoService } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';

import { adminAuthInterceptor } from '../../../contexts/accounts/admin/auth/admin-auth-interceptor';
import { PasswordConfirmation } from '../../../contexts/accounts/admin/auth/password-confirmation';
import admin from '../../../i18n/en/admin.json';
import { polyfillDialog } from '../../../testing/dialog';
import { find, plainText, settleAlerts } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { PageLifecycle } from './editorial-lifecycle';

async function render(change?: jest.Mock) {
  polyfillDialog();
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      provideHttpClient(withInterceptors([adminAuthInterceptor])),
      provideHttpClientTesting(),
      { provide: MeApi, useValue: { confirmPassword: () => of(undefined) } },
      ...(change ? [{ provide: PageAdministrationApi, useValue: { change } }] : []),
      {
        provide: AdminSession,
        useValue: { can: () => true, me: () => ({ id: 'editor' }), generation: signal(1) },
      },
    ],
  });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(PageLifecycle);
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

function actions(dialog: Element | null, labels: readonly string[]): HTMLButtonElement[] {
  expect(
    [...(dialog?.querySelectorAll('footer bx-button .text') ?? [])].map(node =>
      node.textContent?.trim(),
    ),
  ).toEqual(labels);
  expect(dialog?.querySelectorAll('.body bx-button').length).toBe(0);
  return [...(dialog?.querySelectorAll<HTMLButtonElement>('footer button') ?? [])];
}

it.each([
  { kind: 'page', action: 'trash' },
  { kind: 'page', action: 'delete' },
  { kind: 'content', action: 'trash' },
  { kind: 'content', action: 'delete' },
] as const)(
  'keeps $kind $action actions in the footer before sending, during password confirmation and after a failure',
  async ({ kind, action }) => {
    const { fixture, root } = await render();
    fixture.componentRef.setInput('kind', kind);
    const backend = TestBed.inject(HttpTestingController);
    const password = TestBed.inject(PasswordConfirmation);
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    fixture.componentInstance.prepare({ id: 'page', version: 4, title: 'Parent' }, action);
    await settle(fixture);
    if (kind === 'content' && action === 'trash') {
      backend
        .expectOne('/api/admin/contents/page/trash-check?locale=en')
        .flush({ usedOnCount: 0, usedOn: [] });
      await settle(fixture);
    }
    const labels = ['Cancel', action === 'trash' ? 'Move to trash' : 'Delete permanently'];
    const dialog = root.querySelector('dialog[open]');
    actions(dialog, labels)[1]?.click();
    await settle(fixture);
    const request = backend.expectOne(
      request => request.method === (action === 'delete' ? 'DELETE' : 'POST'),
    );
    expect(request.request.body).toEqual(
      kind === 'content' ? { version: 4 } : { version: 4, confirmPaths: false },
    );
    actions(dialog, labels);
    if (action === 'delete') {
      request.flush(
        { code: 'password_confirmation_required' },
        { status: 403, statusText: 'Forbidden' },
      );
      await settle(fixture);
      expect(password.open()).toBe(true);
      expect(changed).not.toHaveBeenCalled();
      expect(actions(dialog, labels)[0]?.disabled).toBe(true);
      await password.confirm();
      await settle(fixture);
      const retry = backend.expectOne(request => request.method === 'DELETE');
      expect(retry.request.body).toEqual(request.request.body);
      retry.flush(null, { status: 500, statusText: 'Failed' });
    } else {
      request.flush(null, { status: 500, statusText: 'Failed' });
    }
    await settle(fixture);
    expect(dialog?.querySelector('[role="alert"]')?.textContent).toContain(
      'The change could not be saved. Please try again.',
    );
    expect(actions(dialog, labels)[0]?.disabled).toBe(false);
    actions(dialog, labels)[1]?.click();
    await settle(fixture);
    backend
      .expectOne(request => request.method === (action === 'delete' ? 'DELETE' : 'POST'))
      .flush({ id: 'page', changed: true, reason: null });
    await settle(fixture);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(changed).toHaveBeenCalledWith(action);
    backend.verify();
  },
);

it('restores directly without opening a confirmation dialog', async () => {
  const change = jest.fn().mockReturnValue(of({ id: 'page', changed: true, reason: null }));
  const { fixture, root } = await render(change);
  const item = { id: 'page', version: 4, title: 'Parent' };
  const changed = jest.fn();
  fixture.componentInstance.changed.subscribe(changed);
  fixture.componentInstance.prepare(item, 'restore');
  await settle(fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(change).toHaveBeenCalledWith(item, 'restore', false);
  expect(changed).toHaveBeenCalledWith('restore');
});

it('names what permanent deletion keeps and confirms changed child addresses before retrying the same version', async () => {
  const change = jest
    .fn()
    .mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(409, {
            code: 'paths_change',
            editor: {
              conflicts: [],
              paths: [{ locale: 'en', from: '/en/parent/child', to: '/en/child' }],
            },
          }),
      ),
    )
    .mockReturnValue(of({ id: 'page', changed: true, reason: null }));
  const { fixture, root } = await render(change);
  const item = { id: 'page', version: 4, title: 'Parent' };
  fixture.componentInstance.prepare(item, 'delete');
  await settle(fixture);
  const deletion = root.querySelector('dialog[open]');
  expect(deletion?.textContent).toContain('Its contents stay in Contents.');
  actions(deletion, ['Cancel', 'Delete permanently'])[1]?.click();
  await settle(fixture);
  const paths = root.querySelector('bx-page-path-confirmation dialog[open]');
  expect(paths?.textContent).toContain('/en/parent/child');
  expect(paths?.textContent).toContain('/en/child');
  expect(change).toHaveBeenCalledTimes(1);
  actions(deletion, ['Cancel', 'Delete permanently']);
  actions(paths, ['Confirm', 'Cancel'])[0]?.click();
  await settle(fixture);
  expect(change.mock.calls).toEqual([
    [item, 'delete', false],
    [item, 'delete', true],
  ]);
});

it.each([
  { home: true, hasDescendants: false },
  { home: false, hasDescendants: true },
  { home: true, hasDescendants: true },
  { home: false, hasDescendants: false },
])('names the applicable trash consequences: %j', async flags => {
  const { fixture, root } = await render();
  fixture.componentInstance.prepare(
    { id: 'page', version: 1, title: 'Example', ...flags },
    'trash',
  );
  await settle(fixture);
  const text = root.querySelector('dialog[open]')?.textContent ?? '';
  expect(text.includes(admin.page.list.trashHome)).toBe(flags.home);
  expect(text.includes(admin.page.list.trashDescendants)).toBe(flags.hasDescendants);
});

it('keeps the usage count while hiding titles and addresses in content trash confirmation without page.read', async () => {
  const { fixture, root } = await render();
  const session = TestBed.inject(AdminSession);
  const permission = jest
    .spyOn(session, 'can')
    .mockImplementation(action => action !== 'page.read');
  fixture.componentRef.setInput('kind', 'content');
  fixture.componentInstance.prepare(
    { id: 'content', version: 4, title: 'Shared content' },
    'trash',
  );
  await settle(fixture);
  const backend = TestBed.inject(HttpTestingController);
  backend.expectOne('/api/admin/contents/content/trash-check?locale=en').flush({
    usedOnCount: 2,
    usedOn: [
      {
        pageId: 'private',
        title: 'PRIVATE title canary',
        path: '/private-canary',
        type: 'page',
        publishedLanguages: ['en'],
      },
    ],
  });
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  expect(dialog?.textContent).toContain('2 pages');
  expect(dialog?.textContent).toContain('If a page is public, the website changes immediately.');
  expect(dialog?.textContent).not.toContain('PRIVATE title canary');
  expect(dialog?.textContent).not.toContain('/private-canary');
  backend.verify();
  permission.mockRestore();
});

it.each(['page', 'content'] as const)(
  'returns to the %s deletion dialog without an error when password confirmation is canceled',
  async kind => {
    const { fixture, root } = await render();
    fixture.componentRef.setInput('kind', kind);
    const backend = TestBed.inject(HttpTestingController);
    fixture.componentInstance.prepare({ id: 'item', version: 4, title: 'Example' }, 'delete');
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    actions(dialog, ['Cancel', 'Delete permanently'])[1]?.click();
    await settle(fixture);
    backend
      .expectOne(request => request.method === 'DELETE')
      .flush({ code: 'password_confirmation_required' }, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    TestBed.inject(PasswordConfirmation).cancel();
    await settle(fixture);
    expect(dialog?.hasAttribute('open')).toBe(true);
    expect(dialog?.querySelector('[role="alert"]')).toBeNull();
    expect(actions(dialog, ['Cancel', 'Delete permanently'])[1]?.disabled).toBe(false);
    backend.verify();
  },
);

it.each([1, 2])(
  'uses the page-count form for %i page(s) in content trash confirmation',
  async count => {
    const { fixture, root } = await render();
    fixture.componentRef.setInput('kind', 'content');
    fixture.componentInstance.prepare({ id: 'item', version: 1, title: 'Example' }, 'trash');
    await settle(fixture);
    const backend = TestBed.inject(HttpTestingController);
    backend.expectOne('/api/admin/contents/item/trash-check?locale=en').flush({
      usedOnCount: count,
      usedOn: [{ pageId: 'page', title: 'Home', publishedLanguages: [] }],
    });
    await settle(fixture);
    expect(root.querySelector('dialog[open]')?.textContent).toContain(
      'from ' + count + (count === 1 ? ' page:' : ' pages:'),
    );
    backend.verify();
  },
);

it('shows the existing reason when restore is refused in the wrong state', async () => {
  const { fixture, root } = await render(
    jest.fn().mockReturnValue(throwError(() => new ApiError(409, { code: 'state_conflict' }))),
  );
  fixture.componentInstance.prepare({ id: 'item', version: 1, title: 'Example' }, 'restore');
  await settle(fixture);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(
    admin.selection.reason.conflict,
  );
});

it.each(
  (['page', 'content'] as const).flatMap(kind =>
    (['trash', 'restore', 'delete'] as const).map(action => ({ kind, action })),
  ),
)('closes and requests a refresh when $kind $action returns 404', async ({ kind, action }) => {
  const { fixture, root } = await render();
  fixture.componentRef.setInput('kind', kind);
  const backend = TestBed.inject(HttpTestingController);
  const refreshed = jest.fn();
  const changed = jest.fn();
  fixture.componentInstance.refreshRequested.subscribe(refreshed);
  fixture.componentInstance.changed.subscribe(changed);
  fixture.componentInstance.prepare({ id: 'item', version: 1, title: 'Example' }, action);
  await settle(fixture);
  if (kind === 'content' && action === 'trash') {
    backend
      .expectOne('/api/admin/contents/item/trash-check?locale=en')
      .flush({ usedOnCount: 0, usedOn: [] });
    await settle(fixture);
  }
  if (action !== 'restore') {
    actions(root.querySelector('dialog[open]'), [
      'Cancel',
      action === 'trash' ? 'Move to trash' : 'Delete permanently',
    ])[1]?.click();
    await settle(fixture);
  }
  backend
    .expectOne(request => request.method === (action === 'delete' ? 'DELETE' : 'POST'))
    .flush(null, { status: 404, statusText: 'Not Found' });
  await settle(fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(
    admin.selection.reason.missing,
  );
  expect(root.querySelector('[role="alert"] button')).toBeNull();
  expect(refreshed).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  backend.verify();
});

it('treats a content deleted before its trash check as a refusal and requests a refresh', async () => {
  const { fixture, root } = await render();
  fixture.componentRef.setInput('kind', 'content');
  const refreshed = jest.fn();
  fixture.componentInstance.refreshRequested.subscribe(refreshed);
  fixture.componentInstance.prepare({ id: 'item', version: 1, title: 'Example' }, 'trash');
  await settle(fixture);
  const backend = TestBed.inject(HttpTestingController);
  backend
    .expectOne('/api/admin/contents/item/trash-check?locale=en')
    .flush(null, { status: 404, statusText: 'Not Found' });
  await settle(fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(
    admin.selection.reason.missing,
  );
  expect(root.querySelector('[role="alert"] button')).toBeNull();
  expect(refreshed).toHaveBeenCalledTimes(1);
  backend.verify();
});

it('names a running backup in the open dialog and nowhere else', async () => {
  const { fixture, root } = await render();
  fixture.componentInstance.prepare({ id: 'page', version: 4, title: 'Parent' }, 'trash');
  await settle(fixture);
  const dialog = find(root, 'dialog[open]');
  actions(dialog, ['Cancel', 'Move to trash'])[1]?.click();
  await settle(fixture);
  TestBed.inject(HttpTestingController)
    .expectOne(request => request.method === 'POST')
    .flush(
      { code: 'storage_busy' },
      { status: 503, statusText: 'Busy', headers: { 'Retry-After': '60' } },
    );
  await settle(fixture);
  expect(plainText(find(dialog, '[role="alert"]'))).toContain('The site is being backed up');
  expect(root.querySelector('bx-rate-limit-notice')).toBeNull();
  expect(TestBed.inject(ToastService).toasts()).toEqual([]);
});

it('says only how long to wait in the open dialog, and nothing more once the next try has worked', async () => {
  const { fixture, root } = await render();
  fixture.componentInstance.prepare({ id: 'page', version: 4, title: 'Parent' }, 'trash');
  await settle(fixture);
  const dialog = find(root, 'dialog[open]');
  const answer = async (body: object, options: object): Promise<void> => {
    actions(dialog, ['Cancel', 'Move to trash'])[1]?.click();
    await settle(fixture);
    TestBed.inject(HttpTestingController)
      .expectOne(request => request.method === 'POST')
      .flush(body, options);
    await settle(fixture);
  };
  await answer({}, { status: 429, statusText: 'Limited', headers: { 'Retry-After': '125' } });
  await settleAlerts(fixture);
  expect(Array.from(root.querySelectorAll('bx-alert .text'), plainText)).toEqual([
    'Please try again in 2 minutes, 5 seconds.',
  ]);
  expect(dialog.querySelector('bx-rate-limit-notice')).not.toBeNull();
  await answer({ id: 'page', changed: true, reason: null }, {});
  expect(root.querySelector('bx-alert')).toBeNull();
});
