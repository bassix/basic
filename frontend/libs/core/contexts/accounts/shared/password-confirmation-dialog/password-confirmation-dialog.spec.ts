import { TestBed } from '@angular/core/testing';
import { MeApi } from '@basic/api';
import { Subject } from 'rxjs';

import { find } from '../../../../testing/dom';
import { configureAccount, openAccount } from '../account-testing';
import { PasswordConfirmation } from '../password-confirmation';

it('cancels the waiting device action and clears the password on departure', async () => {
  configureAccount();
  const { quiet, harness } = await openAccount('/en/account/security');
  const confirmation = TestBed.inject(PasswordConfirmation);
  const pending = confirmation.request(() => 0);
  confirmation.password.set('synthetic password');
  await quiet();
  find(
    document.body,
    'bx-password-confirmation-dialog bx-button[variant="secondary"] button',
  ).click();
  await expect(pending).resolves.toBe(false);
  expect(confirmation.password()).toBe('');
  const next = confirmation.request(() => 0);
  await harness.navigateByUrl('/en');
  await expect(next).resolves.toBe(false);
});

it('locks the password until the answer to it and opens it after a failure', async () => {
  configureAccount();
  const { quiet } = await openAccount('/en/account/security');
  const confirmation = TestBed.inject(PasswordConfirmation);
  void confirmation.request(() => 0);
  const answer = new Subject<undefined>();
  jest.spyOn(TestBed.inject(MeApi), 'confirmPassword').mockReturnValue(answer);
  confirmation.password.set('synthetic password');
  await quiet();
  const field = (): HTMLInputElement =>
    find<HTMLInputElement>(document.body, 'bx-password-confirmation-dialog input');
  const confirmed = confirmation.confirm();
  await quiet();
  expect(field().matches(':disabled')).toBe(true);

  answer.error(new Error('offline'));
  await confirmed;
  await quiet();
  expect(field().matches(':disabled')).toBe(false);
});
