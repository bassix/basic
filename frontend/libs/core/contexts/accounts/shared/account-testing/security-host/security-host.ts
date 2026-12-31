import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { AccountState } from '../../../../../templates/public-shell/account-state';
import { PasswordConfirmationDialog } from '../../password-confirmation-dialog/password-confirmation-dialog';
import { SignedInDevices } from '../../signed-in-devices/signed-in-devices';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SignedInDevices, PasswordConfirmationDialog],
  template: '<bx-signed-in-devices [generation]="generation" /><bx-password-confirmation-dialog />',
})
export class SecurityHost {
  private readonly account = inject(AccountState);
  protected readonly generation = (): number => this.account.generation();
}
