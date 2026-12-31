import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { of, throwError, Subject } from 'rxjs';

import { fieldLocks, find } from '../../../../testing/dom';
import { CUSTOMER, configureAccount, enter, openAccount } from '../account-testing';

describe('AccountPassword', () => {
  it('locks both passwords until the answer and keeps them after a failure', async () => {
    const { api } = configureAccount();
    const answer = new Subject<undefined>();
    api.changePassword.mockReturnValueOnce(answer);
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-password button').click();
    await quiet();
    enter(root, 'input[autocomplete="current-password"]', 'old password');
    enter(root, 'input[autocomplete="new-password"]', 'new password');
    const sending = submit('bx-account-password form');
    await quiet();
    expect(fieldLocks(find(root, 'bx-account-password'))).toEqual([true, true]);

    answer.error(new ApiError(500));
    await sending;
    await quiet();
    expect(fieldLocks(find(root, 'bx-account-password'))).toEqual([false, false]);
    expect(find<HTMLInputElement>(root, 'input[autocomplete="new-password"]').value).toBe(
      'new password',
    );
  });

  it('leaves an origin refusal to the page and keeps the account open', async () => {
    const { api } = configureAccount();
    api.changePassword.mockReturnValueOnce(
      throwError(() => new ApiError(403, { code: 'origin_refused' })),
    );
    const { root, submit, quiet, router } = await openAccount();
    find(root, '.change-password button').click();
    await quiet();
    enter(root, 'input[autocomplete="current-password"]', 'old password');
    enter(root, 'input[autocomplete="new-password"]', 'new password');
    await submit('bx-account-password form');
    expect(api.changePassword).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(router.url).toBe('/en/account/profile');
  });

  it('clears a refused current password and explains the field refusal', async () => {
    const { api } = configureAccount();
    api.changePassword.mockReturnValueOnce(
      throwError(
        () => new ApiError(422, { violations: [{ field: 'currentPassword', code: 'invalid' }] }),
      ),
    );
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-password button').click();
    await quiet();
    enter(root, 'input[autocomplete="current-password"]', 'wrong password');
    enter(root, 'input[autocomplete="new-password"]', 'new password');
    await submit('bx-account-password form');
    expect(find<HTMLInputElement>(root, 'input[autocomplete="current-password"]').value).toBe('');
    expect(root.textContent).toContain('The current password is not correct.');
  });

  it('keeps this session, clears passwords after success and leaves devices on Security', async () => {
    const { api, sessions } = configureAccount({ ...CUSTOMER, emailChangePending: true });
    sessions.me
      .mockReturnValueOnce(of({ ...CUSTOMER, emailChangePending: true }))
      .mockReturnValue(of(CUSTOMER));
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-password button').click();
    await quiet();
    const loads = api.devices.mock.calls.length;
    enter(root, 'input[autocomplete="current-password"]', 'old password');
    enter(root, 'input[autocomplete="new-password"]', 'new password');
    await submit('bx-account-password form');
    expect(api.changePassword).toHaveBeenCalledWith({
      currentPassword: 'old password',
      newPassword: 'new password',
    });
    expect(sessions.logout).not.toHaveBeenCalled();
    expect(root.querySelector('bx-account-password')).toBeNull();
    expect(api.devices.mock.calls.length).toBe(loads);
    expect(root.querySelector('.pending')).toBeNull();
    expect(document.activeElement).toBe(find(root, '.change-password button'));
    expect(
      TestBed.inject(ToastService)
        .toasts()
        .map(toast => toast.message),
    ).toContain('Your password has changed. Other devices have been signed out.');
  });

  it('keeps input for an unavailable leak check and distinguishes a compromised password', async () => {
    const { api } = configureAccount();
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-password button').click();
    await quiet();
    enter(root, 'input[autocomplete="current-password"]', 'old password');
    enter(root, 'input[autocomplete="new-password"]', 'leaked password');
    api.changePassword.mockReturnValueOnce(
      throwError(() => new ApiError(503, { code: 'password_check_unavailable' })),
    );
    await submit('bx-account-password form');
    expect(root.textContent).toContain('Password could not be checked');
    expect(find<HTMLInputElement>(root, 'input[autocomplete="new-password"]').value).toBe(
      'leaked password',
    );
    api.changePassword.mockReturnValueOnce(
      throwError(
        () => new ApiError(422, { violations: [{ field: 'newPassword', code: 'compromised' }] }),
      ),
    );
    await submit('bx-account-password form');
    expect(root.textContent).toContain('This password appears in known data leaks.');
  });
});
