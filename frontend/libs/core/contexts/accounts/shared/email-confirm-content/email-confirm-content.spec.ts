import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';

import { configureAccount, openAccount } from '../account-testing';
import { EmailConfirmFlow } from '../email-confirm-flow';

import { EmailConfirmContent } from './email-confirm-content';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EmailConfirmContent],
  template: '<bx-email-confirm-content [flow]="flow" />',
})
class EmailHost extends EmailConfirmFlow {
  protected readonly flow: EmailConfirmFlow = this;
}

it('keeps the confirmation form in place and blocks a second redemption while sending', async () => {
  const { email } = configureAccount(null);
  const router = TestBed.inject(Router);
  router.resetConfig([
    { path: 'en/account/confirm-email', component: EmailHost },
    ...router.config,
  ]);
  const pending = new Subject<void>();
  email.confirm.mockReturnValue(pending);
  const { root, submit, quiet } = await openAccount('/en/account/confirm-email?token=synthetic');
  await submit();
  await submit();
  expect(email.confirm).toHaveBeenCalledTimes(1);
  expect(root.querySelector('form')?.getAttribute('aria-busy')).toBe('true');
  pending.next();
  pending.complete();
  await quiet();
});
