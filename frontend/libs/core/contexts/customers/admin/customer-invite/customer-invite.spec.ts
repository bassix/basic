import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { type CustomerAccount, CustomersApi } from '@basic/contexts/customers/api';
import { firstValueFrom, Subject } from 'rxjs';

import { fieldLocks, find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { customerTesting } from '../customer-testing';

import { CustomerInviteDialog } from './customer-invite';

it('keeps an existing customer invitation open and offers its authorised detail link', async () => {
  await customerTesting();
  const api = TestBed.inject(CustomersApi);
  const existing = await firstValueFrom(api.invite({ email: 'exists@example.invalid' }));
  const fixture = TestBed.createComponent(CustomerInviteDialog);
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const email = find<HTMLInputElement>(root, 'input[type="email"]');
  email.value = existing.email;
  email.dispatchEvent(new Event('input'));
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(fixture);
  expect(root.textContent).toContain('This address already has a customer account.');
  expect(root.querySelector('a')?.getAttribute('href')).toBe('/customers/' + existing.id);
  expect(fixture.componentInstance.open()).toBe(true);
  expect(root.querySelector('input[type="email"]')).toBe(email);
});

it('retains a pending invitation after a timeout and retries only from the recovery control', async () => {
  await customerTesting();
  const pending = new Subject<CustomerAccount>();
  const retry = new Subject<CustomerAccount>();
  const invite = jest
    .spyOn(TestBed.inject(CustomersApi), 'invite')
    .mockReturnValueOnce(pending)
    .mockReturnValueOnce(retry);
  const fixture = TestBed.createComponent(CustomerInviteDialog);
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const email = find<HTMLInputElement>(root, 'input[type="email"]');
  email.value = 'pending@example.invalid';
  email.dispatchEvent(new Event('input'));
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(fixture);
  pending.error(new ApiError(0, { code: 'mutation_timeout' }));
  await settle(fixture);
  expect(fixture.componentInstance.open()).toBe(true);
  expect(email.value).toBe('pending@example.invalid');
  expect(root.querySelector('bx-admin-save-recovery')?.textContent).toContain(
    'The save outcome is unknown.',
  );
  expect(invite).toHaveBeenCalledTimes(1);
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    button => button.textContent?.trim() === 'Retry save',
  );
  expect(button?.disabled).toBe(false);
  button?.click();
  await settle(fixture);
  expect(invite).toHaveBeenCalledTimes(2);
  expect(invite.mock.calls[1]).toEqual(invite.mock.calls[0]);
  retry.error(new ApiError(422));
  await settle(fixture);
});

it('locks the invitation until the answer and keeps what was typed after a failure', async () => {
  await customerTesting();
  const answer = new Subject<CustomerAccount>();
  jest.spyOn(TestBed.inject(CustomersApi), 'invite').mockReturnValue(answer);
  const fixture = TestBed.createComponent(CustomerInviteDialog);
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const email = find<HTMLInputElement>(root, 'input[type="email"]');
  email.value = 'late@example.invalid';
  email.dispatchEvent(new Event('input'));
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(fixture);
  expect(fieldLocks(root)).toEqual([true, true, true]);
  expect(find<HTMLButtonElement>(root, 'header button').disabled).toBe(true);

  answer.error(new ApiError(503));
  await settle(fixture);
  expect(fieldLocks(root)).toEqual([false, false, false]);
  expect(email.value).toBe('late@example.invalid');
});
