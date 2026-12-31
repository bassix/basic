import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { SignedInDevices } from '@basic/contexts/accounts/shared';

import { AccountState } from '../../../../templates/public-shell/account-state';

@Component({
  selector: 'bx-account-security',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SignedInDevices],
  template: `
    <bx-signed-in-devices
      [generation]="generation"
      (currentEnded)="account.forget(true, 'signedOut')"
      (expired)="account.forget()"
    />
  `,
})
export class AccountSecurity {
  protected readonly account = inject(AccountState);
  protected readonly generation = (): number => this.account.generation();
}
