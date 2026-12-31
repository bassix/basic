import { ApiError } from '@basic/api';
import { Subject, throwError } from 'rxjs';

import { fieldLocks, find } from '../../../../testing/dom';
import { configureAccount, enter, openAccount } from '../account-testing';

describe('EmailChangeForm', () => {
  it('locks address and password until the answer and keeps the address', async () => {
    const { email } = configureAccount();
    const answer = new Subject<void>();
    email.request.mockReturnValue(answer);
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-email button').click();
    await quiet();
    enter(root, 'input[type="email"]', 'new@example.invalid');
    enter(root, 'input[type="password"]', 'current password');
    const sending = submit('bx-email-change-form form');
    await quiet();
    expect(fieldLocks(find(root, 'bx-email-change-form'))).toEqual([true, true]);

    answer.error(new ApiError(503));
    await sending;
    await quiet();
    expect(fieldLocks(find(root, 'bx-email-change-form'))).toEqual([false, false]);
    expect(find<HTMLInputElement>(root, 'input[type="email"]').value).toBe('new@example.invalid');
  });

  it('shows the same pending result for accepted addresses and prevents duplicate sends', async () => {
    const { email } = configureAccount();
    const pending = new Subject<void>();
    email.request.mockReturnValue(pending);
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-email button').click();
    await quiet();
    enter(root, 'input[type="email"]', 'new@example.invalid');
    enter(root, 'input[type="password"]', 'current password');
    const sending = submit('bx-email-change-form form');
    await quiet();
    await submit('bx-email-change-form form');
    expect(email.request).toHaveBeenCalledTimes(1);
    expect(email.request).toHaveBeenCalledWith(
      'new@example.invalid',
      'current password',
      'account',
    );
    pending.next();
    pending.complete();
    await sending;
    await quiet();
    expect(root.textContent).toContain('Check your new inbox');
    expect(root.textContent).not.toContain('new@example.invalid');
    expect(root.textContent).toContain('48 hours');
    expect(root.querySelector('bx-email-change-form')).toBeNull();
  });

  it('puts a refused own address on its field and clears a definitely refused password', async () => {
    const { email } = configureAccount();
    email.request.mockReturnValue(
      throwError(
        () => new ApiError(422, { violations: [{ field: 'newEmail', code: 'own_address' }] }),
      ),
    );
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-email button').click();
    await quiet();
    enter(root, 'input[type="email"]', 'account-canary@example.invalid');
    enter(root, 'input[type="password"]', 'current password');
    await submit('bx-email-change-form form');
    expect(root.textContent).toContain('This is already your e-mail address.');
    expect(document.activeElement).toBe(find(root, 'input[type="email"]'));
    expect(find<HTMLInputElement>(root, 'input[type="password"]').value).toBe('');
  });

  it.each([429, 503])('distinguishes rate and service failures (%s)', async status => {
    const { email } = configureAccount();
    email.request.mockReturnValue(throwError(() => new ApiError(status, { retryAfter: 120 })));
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-email button').click();
    await quiet();
    enter(root, 'input[type="email"]', 'new@example.invalid');
    enter(root, 'input[type="password"]', 'current password');
    await submit('bx-email-change-form form');
    expect(root.textContent).toContain(status === 429 ? 'Too many requests' : 'Not sent');
    expect(root.textContent).not.toContain('Check your new inbox');
  });
});
