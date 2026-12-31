import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { type RouterTestingHarness } from '@angular/router/testing';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type CustomerAccount, CustomersApi } from '@basic/contexts/customers/api';
import { filter, firstValueFrom, Subject, throwError } from 'rxjs';

import { fieldLocks, find, frame, settleAlerts } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { customerTesting, savedFiles } from '../customer-testing';
import { button } from '../person-testing';

function deleteButton(root: HTMLElement): HTMLButtonElement {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    button => button.textContent?.trim() === 'Delete permanently',
  );
  if (!button) throw new Error('Missing permanent deletion action');
  return button;
}

it.each([
  '',
  '?view=trash&size=50&sort=name&direction=desc',
  '?view=deactivated',
  '?sort=lastLogin',
])(
  'returns to the customer trash without fetching the deleted record (context %s)',
  async context => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    const account = await firstValueFrom(api.invite({ email: 'delete@example.invalid' }));
    await firstValueFrom(api.act(account, 'trash', false));
    await harness.navigateByUrl('/customers/' + account.id + context);
    await settle(harness.fixture);
    const root = harness.fixture.nativeElement as HTMLElement;
    const one = jest.spyOn(api, 'one');
    const act = jest.spyOn(api, 'act');
    deleteButton(find(root, '.actions')).click();
    await settle(harness.fixture);
    expect(act).not.toHaveBeenCalled();
    deleteButton(find(root, 'dialog[open]')).click();
    await settle(harness.fixture);
    const url = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url);
    expect(url.root.children['primary']?.segments.map(segment => segment.path)).toEqual([
      'customers',
    ]);
    expect(url.queryParams['view']).toBe('trash');
    if (context === '?sort=lastLogin') expect(url.queryParams['sort']).toBe('lastLogin');
    if (context.includes('size=50')) {
      expect(url.queryParams).toMatchObject({ size: '50', sort: 'name', direction: 'desc' });
    }
    expect(act).toHaveBeenCalledWith(expect.objectContaining({ id: account.id }), 'delete', false);
    expect(one).not.toHaveBeenCalled();
    expect(root.querySelector('bx-customer-detail')).toBeNull();
    expect(root.querySelector('bx-customer-list')).not.toBeNull();
    expect(root.textContent).not.toContain(account.email);
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      message: 'Customer deleted permanently',
      kind: 'success',
      snackbar: true,
    });
  },
);

it.each([
  { dismissal: 'Escape', replace: false },
  { dismissal: 'X', replace: false },
  { dismissal: 'Escape', replace: true },
  { dismissal: 'X', replace: true },
])('finishes deletion after $dismissal dismissal (Restore opened: $replace)', async scenario => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'delayed-delete@example.invalid' }));
  await firstValueFrom(api.act(account, 'trash', false));
  await harness.navigateByUrl('/customers/' + account.id + '?view=trash&size=50');
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const one = jest.spyOn(api, 'one');
  const reply = new Subject<null>();
  const act = jest.spyOn(api, 'act').mockReturnValue(reply);
  deleteButton(find(root, '.actions')).click();
  await settle(harness.fixture);
  deleteButton(find(root, 'dialog[open]')).click();
  await settle(harness.fixture);
  const dialog = find<HTMLDialogElement>(root, 'dialog[open]');
  if (scenario.dismissal === 'Escape')
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  else find(dialog, 'header button').click();
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  if (scenario.replace) {
    const restore = [...root.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      button => button.textContent?.trim() === 'Restore',
    );
    if (!restore) throw new Error('Missing restore action');
    restore.click();
    await settle(harness.fixture);
    expect(find(root, 'dialog[open]').textContent).toContain('Restore');
  }
  expect(act).toHaveBeenCalledTimes(1);
  expect(TestBed.inject(Router).url).toContain('/customers/' + account.id);
  reply.next(null);
  reply.complete();
  await settle(harness.fixture);
  const url = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url);
  expect(url.root.children['primary']?.segments.map(segment => segment.path)).toEqual([
    'customers',
  ]);
  expect(url.queryParams).toMatchObject({ view: 'trash', size: '50' });
  expect(one).not.toHaveBeenCalled();
  expect(root.querySelector('bx-customer-detail')).toBeNull();
  expect(root.querySelector('bx-customer-list')).not.toBeNull();
  expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
    message: 'Customer deleted permanently',
    kind: 'success',
    snackbar: true,
  });
});

it('keeps a refused deletion on the detail without a success announcement or automatic fetch', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'refused@example.invalid' }));
  await firstValueFrom(api.act(account, 'trash', false));
  const path = '/customers/' + account.id + '?view=trash';
  await harness.navigateByUrl(path);
  await settle(harness.fixture);
  jest.spyOn(api, 'act').mockReturnValue(throwError(() => new ApiError(503)));
  const one = jest.spyOn(api, 'one');
  const root = harness.fixture.nativeElement as HTMLElement;
  deleteButton(find(root, '.actions')).click();
  await settle(harness.fixture);
  deleteButton(find(root, 'dialog[open]')).click();
  await settle(harness.fixture);
  expect(TestBed.inject(Router).url).toBe(path);
  expect(root.querySelector('dialog[open] bx-alert')).not.toBeNull();
  expect(one).not.toHaveBeenCalled();
  expect(TestBed.inject(ToastService).toasts()).toEqual([]);
});

it('saves identity with its revision and offers permanent deletion for a trashed account without view context', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(
    api.invite({ email: 'detail@example.invalid', displayName: 'Customer' }),
  );
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const edit = jest.spyOn(api, 'edit');
  const field = find<HTMLInputElement>(root, 'bx-input input');
  field.value = 'Changed customer';
  field.dispatchEvent(new Event('input'));
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(harness.fixture);
  expect(edit).toHaveBeenCalledWith(
    expect.objectContaining({ id: account.id, version: 1 }),
    'Changed customer',
    'en',
  );
  expect(root.querySelector('h2')?.textContent).toBe('Linked user · Changed customer');
  expect(find<HTMLAnchorElement>(root, '.identity a').getAttribute('href')).toBe(
    '/users/' + account.id,
  );
  expect(root.textContent).toContain('This customer has no saved addresses.');
  expect(root.querySelector('.address-list bx-profile-save-bar')).toBeNull();
  expect(root.textContent).not.toContain('Delete permanently');
  const latest = await firstValueFrom(api.one(account.id));
  await firstValueFrom(api.act(latest, 'trash', false));
  await harness.navigateByUrl('/customers');
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  expect(root.textContent).toContain('Delete permanently');
  expect(root.querySelector('form')).toBeNull();
});

it('uses the fetched deactivated state despite an unrelated view and retains erasure with the module off', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'inactive@example.invalid' }));
  await firstValueFrom(api.act(account, 'deactivate', false));
  await harness.navigateByUrl('/customers/' + account.id + '?view=active');
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const button = (label: string): HTMLButtonElement => {
    const found = [...root.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      button => button.textContent?.trim() === label,
    );
    if (!found) throw new Error('Missing customer action: ' + label);
    return found;
  };
  expect(root.querySelector('.actions')?.textContent).not.toContain('Deactivate');
  expect(button('Reactivate').disabled).toBe(false);
  const session = TestBed.inject(AdminSession);
  const me = session.me();
  if (!me) throw new Error('The customer administrator must be signed in');
  const withoutFeatureGrants = {
    ...me,
    permissions: me.permissions.filter(
      permission => permission !== 'customers.write' && permission !== 'customers.invite',
    ),
  };
  await session.update(withoutFeatureGrants);
  await settle(harness.fixture);
  expect(root.querySelector('.actions')?.textContent).not.toContain('Reactivate');
  await session.update({ ...withoutFeatureGrants, modules: [] });
  await settle(harness.fixture);
  await frame();
  await settle(harness.fixture);
  expect(button('Reactivate').disabled).toBe(true);
  expect(button('Move to trash').disabled).toBe(false);
  expect(button('Export data').disabled).toBe(false);
  expect(root.querySelector('form')).toBeNull();
  expect(root.textContent).toContain('The module Customers is switched off.');
  expect(root.querySelector('bx-customer-module-notice a')?.getAttribute('href')).toBe(
    '/modules#m-customers',
  );
  const deactivated = await firstValueFrom(api.one(account.id));
  await firstValueFrom(api.act(deactivated, 'trash', false));
  await harness.navigateByUrl('/customers');
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  expect(button('Restore').disabled).toBe(true);
  expect(button('Delete permanently').disabled).toBe(false);
  expect(root.querySelector('.actions')?.textContent).not.toContain('Reactivate');
});

it('saves the data export as a file and names a failed one', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'export@example.invalid' }));
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const files = savedFiles(root);
  const download = (): void =>
    [...root.querySelectorAll<HTMLButtonElement>('.actions button')]
      .find(button => button.textContent?.trim() === 'Export data')
      ?.click();
  download();
  await settle(harness.fixture);
  expect(files).toEqual([{ name: 'customer-account.json', type: 'application/json' }]);
  jest.spyOn(api, 'export').mockReturnValue(throwError(() => new ApiError(503)));
  download();
  await settle(harness.fixture);
  await settle(harness.fixture);
  expect(root.textContent).toContain('The download did not work. Please try again.');
  expect(files).toHaveLength(1);
});

it('shows a missing customer without keeping personal facts', async () => {
  const harness = await customerTesting('/customers/missing');
  const root = harness.fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('This customer is no longer available.');
  expect(root.querySelector('dl')).toBeNull();
});

it('locks name and language until the answer and keeps the name after a failure', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'locked@example.invalid' }));
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const answer = new Subject<typeof account>();
  jest.spyOn(api, 'edit').mockReturnValue(answer);
  const form = find(root, 'form');
  const name = find<HTMLInputElement>(form, 'input');
  name.value = 'Late Name';
  name.dispatchEvent(new Event('input'));
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(harness.fixture);
  expect(fieldLocks(form)).toEqual([true, true]);

  answer.error(new ApiError(503));
  await settle(harness.fixture);
  expect(fieldLocks(form)).toEqual([false, false]);
  expect(name.value).toBe('Late Name');
});

it('asks about typed input before an action, and closes a question for a right that is gone', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'typed@example.invalid' }));
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const act = jest.spyOn(api, 'act');
  const name = find<HTMLInputElement>(root, 'form input');
  name.value = 'Typed Name';
  name.dispatchEvent(new Event('input'));
  const press = async (label: string): Promise<void> => {
    const scope = root.querySelector('dialog[open]') ?? find(root, '.actions');
    [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === label)?.click();
    for (let round = 0; round < 3; round += 1) {
      harness.fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve));
    }
  };
  await press('Invite again');
  expect(find(root, 'dialog[open]').textContent).toContain('Discard changes');
  await press('Keep editing');
  expect(name.value).toBe('Typed Name');

  await press('Invite again');
  await press('Discard changes');
  expect(find(root, 'dialog[open]').textContent).toContain('Invite again');
  const session = TestBed.inject(AdminSession);
  const me = session.me();
  if (!me) throw new Error('no session');
  await session.update({ ...me, permissions: ['customers.read'] });
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(act).not.toHaveBeenCalled();
});

/** Renders while a request or a question is still open, when the page cannot become stable. */
async function rounds(harness: RouterTestingHarness): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    harness.fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
  }
}
const type = (root: ParentNode, value: string): void => {
  const name = find<HTMLInputElement>(root, 'form input');
  name.value = value;
  name.dispatchEvent(new Event('input'));
};
const typed = (root: ParentNode): string => find<HTMLInputElement>(root, 'form input').value;
const submit = (root: ParentNode): boolean =>
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));

describe('the customers one after the other on one page', () => {
  it.each(['success', 'conflict', 'timeout'])(
    'keeps what is typed on the second visit when the save of the first one answers (%s)',
    async outcome => {
      const harness = await customerTesting();
      const api = TestBed.inject(CustomersApi);
      const first = await firstValueFrom(api.invite({ email: 'first@example.invalid' }));
      const second = await firstValueFrom(api.invite({ email: 'second@example.invalid' }));
      const root = harness.fixture.nativeElement as HTMLElement;
      const show = async (account: CustomerAccount): Promise<void> => {
        await harness.navigateByUrl('/customers/' + account.id);
        await settle(harness.fixture);
        expect(find(root, '.facts').textContent).toContain(account.email);
      };
      const saved = new Subject<CustomerAccount>();
      const exported = new Subject<never>();
      jest.spyOn(api, 'edit').mockReturnValueOnce(saved);
      jest.spyOn(api, 'export').mockReturnValueOnce(exported);

      await show(first);
      type(root, 'First Visit');
      submit(root);
      await settle(harness.fixture);
      expect(fieldLocks(find(root, 'form'))).toEqual([true, true]);
      await show(second);
      button(find(root, '.actions'), 'Export data').click();
      await settle(harness.fixture);
      await show(first);
      expect(fieldLocks(find(root, 'form'))).toEqual([false, false]);
      type(root, 'Second Visit');

      if (outcome === 'success') {
        saved.next({ ...first, displayName: 'First Visit', version: 2 });
        saved.complete();
      } else if (outcome === 'conflict')
        saved.error(new ApiError(409, { code: 'version_conflict' }));
      else saved.error(new ApiError(0, { code: 'mutation_timeout' }));
      await settle(harness.fixture);
      expect(typed(root)).toBe('Second Visit');
      await settleAlerts(harness.fixture);
      expect(root.querySelectorAll('bx-alert')).toHaveLength(1);
      expect(find(root, 'bx-alert[tone="info"]').textContent).toContain(
        'The account holder confirms',
      );
      expect(fieldLocks(find(root, 'form'))).toEqual([false, false]);

      // The export belongs to the other customer: its failure names them and leaves this page alone.
      exported.error(new ApiError(503));
      await settle(harness.fixture);
      await settleAlerts(harness.fixture);
      expect(root.querySelectorAll('bx-alert')).toHaveLength(1);
      expect(find(root, 'bx-alert[tone="info"]').textContent).toContain(
        'The account holder confirms',
      );
      expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
        message: 'second@example.invalid: The download did not work. Please try again.',
        kind: 'error',
      });
      expect(typed(root)).toBe('Second Visit');
    },
  );

  it('never puts the answer for one customer on the page that is just opening for another', async () => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    const first = await firstValueFrom(api.invite({ email: 'closing@example.invalid' }));
    const second = await firstValueFrom(api.invite({ email: 'opening@example.invalid' }));
    await harness.navigateByUrl('/customers/' + first.id);
    await settle(harness.fixture);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<CustomerAccount>();
    jest.spyOn(api, 'edit').mockReturnValueOnce(answer);
    type(root, 'Closing');
    submit(root);
    await settle(harness.fixture);
    // The route has changed and the page has not rendered yet.
    TestBed.inject(Router)
      .events.pipe(filter(event => event instanceof NavigationEnd))
      .subscribe(() => {
        answer.next({ ...first, displayName: 'Closing', version: 2 });
        answer.complete();
      });
    await harness.navigateByUrl('/customers/' + second.id);
    await settle(harness.fixture);
    expect(find(root, '.facts').textContent).toContain(second.email);
    expect(typed(root)).toBe('');
  });

  it('leaves the message, the recovery and the open question of one customer behind', async () => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    const first = await firstValueFrom(api.invite({ email: 'behind@example.invalid' }));
    const second = await firstValueFrom(api.invite({ email: 'ahead@example.invalid' }));
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = jest.spyOn(api, 'edit');
    for (const failure of [
      new ApiError(503),
      new ApiError(0, { code: 'mutation_timeout' }),
      null,
    ]) {
      await harness.navigateByUrl('/customers/' + first.id);
      await settle(harness.fixture);
      if (failure) {
        answer.mockReturnValueOnce(throwError(() => failure));
        type(root, 'Refused');
        submit(root);
        await settle(harness.fixture);
        expect(root.querySelector('form bx-alert, form ~ bx-alert')).not.toBeNull();
      } else {
        button(find(root, '.actions'), 'Move to trash').click();
        await settle(harness.fixture);
        expect(root.querySelector('dialog[open]')).not.toBeNull();
      }
      await harness.navigateByUrl('/customers/' + second.id);
      await settle(harness.fixture);
      expect(find(root, '.facts').textContent).toContain(second.email);
      expect(root.querySelector('dialog[open]')).toBeNull();
      await settleAlerts(harness.fixture);
      expect(root.querySelectorAll('bx-alert')).toHaveLength(1);
      expect(find(root, 'bx-alert[tone="info"]').textContent).toContain(
        'The account holder confirms',
      );
    }
  });
});

it('asks before the customer is read again over typed input', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'reload@example.invalid' }));
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  jest
    .spyOn(api, 'edit')
    .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'version_conflict' })));
  type(root, 'Refused Name');
  submit(root);
  await settle(harness.fixture);
  const one = jest.spyOn(api, 'one');

  button(root, 'Try again').click();
  await rounds(harness);
  button(find(root, 'dialog[open]'), 'Keep editing').click();
  await rounds(harness);
  expect(one).not.toHaveBeenCalled();
  expect(typed(root)).toBe('Refused Name');

  button(root, 'Try again').click();
  await rounds(harness);
  button(find(root, 'dialog[open]'), 'Discard changes').click();
  await rounds(harness);
  await settle(harness.fixture);
  expect(one).toHaveBeenCalledTimes(1);
  expect(typed(root)).toBe('');
  await settleAlerts(harness.fixture);
  expect(root.querySelectorAll('bx-alert')).toHaveLength(1);
  expect(find(root, 'bx-alert[tone="info"]').textContent).toContain('The account holder confirms');
});

it('reads nothing again and keeps the input when the account object of the staff is replaced', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'language@example.invalid' }));
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const one = jest.spyOn(api, 'one');
  type(root, 'Typed Name');
  const session = TestBed.inject(AdminSession);
  const me = session.me();
  if (!me) throw new Error('no session');
  // What a change of the admin language does: the same account and rights in a new object.
  await session.update({ ...me });
  await settle(harness.fixture);
  expect(one).not.toHaveBeenCalled();
  expect(typed(root)).toBe('Typed Name');
});

it('keeps what was typed after the question of a running action closed', async () => {
  const harness = await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'running@example.invalid' }));
  await harness.navigateByUrl('/customers/' + account.id);
  await settle(harness.fixture);
  const root = harness.fixture.nativeElement as HTMLElement;
  const answer = new Subject<null>();
  jest.spyOn(api, 'act').mockReturnValue(answer);
  button(find(root, '.actions'), 'Move to trash').click();
  await settle(harness.fixture);
  button(find(root, 'dialog[open]'), 'Move to trash').click();
  await settle(harness.fixture);
  const session = TestBed.inject(AdminSession);
  const me = session.me();
  if (!me) throw new Error('no session');
  await session.update({
    ...me,
    permissions: me.permissions.filter(permission => permission !== 'customers.delete'),
  });
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  type(root, 'Typed Behind');
  const one = jest.spyOn(api, 'one');
  answer.next(null);
  answer.complete();
  await settle(harness.fixture);
  expect(one).not.toHaveBeenCalled();
  expect(typed(root)).toBe('Typed Behind');
  expect(root.textContent).toContain('This account has changed. Reload before continuing.');
});
