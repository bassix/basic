import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { PasswordConfirmation } from '@basic/contexts/accounts/shared';
import { CustomersApi } from '@basic/contexts/customers/api';
import { firstValueFrom, of, Subject } from 'rxjs';

import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { customerTesting } from '../customer-testing';

import { type CustomerOperationOutcome, CustomerOperations } from './customer-operations';

it('confirms one bulk request and preserves per-row revision refusals', async () => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const first = await firstValueFrom(api.invite({ email: 'first@example.invalid' }));
  const stale = await firstValueFrom(api.invite({ email: 'stale@example.invalid' }));
  await firstValueFrom(api.edit(stale, 'A newer revision', 'de'));
  const bulk = jest.spyOn(api, 'bulk');
  const fixture = TestBed.createComponent(CustomerOperations);
  fixture.componentRef.setInput('accounts', [first, stale]);
  fixture.componentRef.setInput('action', 'trash');
  fixture.componentRef.setInput('bulk', true);
  fixture.componentRef.setInput('open', true);
  const changed = jest.fn<void, [CustomerOperationOutcome]>();
  fixture.componentInstance.changed.subscribe(changed);
  await settle(fixture);
  expect(bulk).not.toHaveBeenCalled();
  find(fixture.nativeElement as HTMLElement, 'dialog footer bx-button:last-child button').click();
  await settle(fixture);
  expect(bulk).toHaveBeenCalledWith(
    [
      { id: first.id, version: 1 },
      { id: stale.id, version: 1 },
    ],
    'trash',
    false,
  );
  expect(changed.mock.calls[0]?.[0].action).toBe('trash');
  const result = changed.mock.calls[0]?.[0].result;
  expect(result?.counts.changed).toBe(1);
  expect(result?.counts.failed).toBe(1);
  expect(result?.rows[1]?.detail).toContain('Reload before continuing');
});

it('emits the completed action and announces it without closing a replacement dialog', async () => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'late-delete@example.invalid' }));
  const reply = new Subject<null>();
  jest.spyOn(api, 'act').mockReturnValue(reply);
  const fixture = TestBed.createComponent(CustomerOperations);
  fixture.componentRef.setInput('accounts', [account]);
  fixture.componentRef.setInput('action', 'delete');
  fixture.componentRef.setInput('open', true);
  const changed = jest.fn<void, [CustomerOperationOutcome]>();
  fixture.componentInstance.changed.subscribe(changed);
  await settle(fixture);
  find(fixture.nativeElement as HTMLElement, 'dialog footer bx-button:last-child button').click();
  await settle(fixture);
  fixture.componentRef.setInput('open', false);
  await settle(fixture);
  fixture.componentRef.setInput('action', 'restore');
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  expect(changed).not.toHaveBeenCalled();
  reply.next(null);
  reply.complete();
  await settle(fixture);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith({ action: 'delete', result: null });
  expect(fixture.componentInstance.open()).toBe(true);
  expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
    'Customer deleted permanently',
  );
});

it('sends a reactivation notice only after the unticked checkbox is selected', async () => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const pending = await firstValueFrom(api.invite({ email: 'reactivate@example.invalid' }));
  const account = await firstValueFrom(api.act(pending, 'deactivate', false));
  if (!account) throw new Error('Missing deactivated customer');
  const act = jest.spyOn(api, 'act');
  const fixture = TestBed.createComponent(CustomerOperations);
  fixture.componentRef.setInput('accounts', [account]);
  fixture.componentRef.setInput('action', 'reactivate');
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const notify = find<HTMLInputElement>(root, 'input[type="checkbox"]');
  expect(notify.checked).toBe(false);
  notify.click();
  await settle(fixture);
  find(root, 'dialog footer bx-button:last-child button').click();
  await settle(fixture);
  expect(act).toHaveBeenCalledWith(account, 'reactivate', true);
});

it('locks the notice choice until the answer and keeps it after a failure', async () => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const pending = await firstValueFrom(api.invite({ email: 'locked-notice@example.invalid' }));
  const account = await firstValueFrom(api.act(pending, 'deactivate', false));
  if (!account) throw new Error('Missing deactivated customer');
  const answer = new Subject<null>();
  jest.spyOn(api, 'act').mockReturnValue(answer);
  const fixture = TestBed.createComponent(CustomerOperations);
  fixture.componentRef.setInput('accounts', [account]);
  fixture.componentRef.setInput('action', 'reactivate');
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const notify = find<HTMLInputElement>(root, 'input[type="checkbox"]');
  notify.click();
  await settle(fixture);
  find(root, 'dialog footer bx-button:last-child button').click();
  await settle(fixture);
  expect(notify.matches(':disabled')).toBe(true);

  answer.error(new ApiError(500));
  await settle(fixture);
  expect(notify.matches(':disabled')).toBe(false);
  expect(notify.checked).toBe(true);
});

it('keeps a stale action open and reloads explicitly without repeating the write', async () => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'conflict@example.invalid' }));
  await firstValueFrom(api.edit(account, 'New name', 'en'));
  const act = jest.spyOn(api, 'act');
  const fixture = TestBed.createComponent(CustomerOperations);
  fixture.componentRef.setInput('accounts', [account]);
  fixture.componentRef.setInput('action', 'deactivate');
  fixture.componentRef.setInput('open', true);
  const reloaded = jest.fn<void, []>();
  fixture.componentInstance.reloaded.subscribe(reloaded);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  find(root, 'dialog footer bx-button:last-child button').click();
  await settle(fixture);
  expect(fixture.componentInstance.open()).toBe(true);
  expect(root.textContent).toContain('This account has changed.');
  find(root, 'dialog footer bx-button:last-child button').click();
  await settle(fixture);
  expect(reloaded).toHaveBeenCalledTimes(1);
  expect(act).toHaveBeenCalledTimes(1);
  expect(fixture.componentInstance.open()).toBe(false);
});

it('confirms remembered bulk staff writes and retries only rows that refused the fresh-password check', async () => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const first = await firstValueFrom(api.invite({ email: 'already-changed@example.invalid' }));
  const mixed = await firstValueFrom(api.invite({ email: 'needs-confirmation@example.invalid' }));
  const bulk = jest
    .spyOn(api, 'bulk')
    .mockReturnValueOnce(
      of([
        { id: first.id, status: 'ok' },
        { id: mixed.id, status: 'failed', code: 'password_confirmation_required' },
      ]),
    )
    .mockReturnValueOnce(of([{ id: mixed.id, status: 'ok' }]));
  const confirm = jest
    .spyOn(TestBed.inject(PasswordConfirmation), 'request')
    .mockResolvedValue(true);
  const fixture = TestBed.createComponent(CustomerOperations);
  fixture.componentRef.setInput('accounts', [first, mixed]);
  fixture.componentRef.setInput('action', 'deactivate');
  fixture.componentRef.setInput('bulk', true);
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  find(fixture.nativeElement as HTMLElement, 'dialog footer bx-button:last-child button').click();
  await settle(fixture);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(bulk).toHaveBeenCalledTimes(2);
  expect(bulk.mock.calls[1]).toEqual([
    [{ id: mixed.id, version: mixed.version }],
    'deactivate',
    false,
  ]);
});

it.each([
  [500, 'The change could not be saved'],
  [502, 'Result unknown. Check this item before trying again.'],
])('says what became of a %s whose question is gone by then', async (status, message) => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const account = await firstValueFrom(api.invite({ email: 'gone@example.invalid' }));
  const answer = new Subject<null>();
  jest.spyOn(api, 'act').mockReturnValue(answer);
  const fixture = TestBed.createComponent(CustomerOperations);
  fixture.componentRef.setInput('accounts', [account]);
  fixture.componentRef.setInput('action', 'trash');
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  find(fixture.nativeElement as HTMLElement, 'dialog footer bx-button:last-child button').click();
  fixture.destroy();
  answer.error(new ApiError(status));
  await new Promise(resolve => setTimeout(resolve));
  expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
    message: 'gone@example.invalid: ' + message,
    kind: 'error',
  });
});
