import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { type AdminMe } from '@basic/api';
import { EmailConfirmContent, EmailConfirmFlow } from '@basic/contexts/accounts/confirmation';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { CustomerAuthPage } from '../customer-auth-page/customer-auth-page';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CustomerAuthPage, EmailConfirmContent],
  selector: 'bx-customer-email-confirm',
  templateUrl: './customer-email-confirm.html',
  styleUrl: './customer-email-confirm.scss',
})
export class CustomerEmailConfirm extends EmailConfirmFlow {
  protected readonly flow: EmailConfirmFlow = this;
  private readonly account = inject(AccountState);
  protected override sessionGeneration(): number {
    return this.account.generation();
  }
  protected override accept(me: AdminMe): Promise<void> {
    this.account.update(me);
    return Promise.resolve();
  }
}
