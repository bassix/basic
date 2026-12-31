import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActionBarLink } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { CloseReceipt } from '../close-receipt';
import { CustomerAuthPage } from '../customer-auth-page/customer-auth-page';
import { CustomerPolicy } from '../customer-policy';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ActionBarLink, CustomerAuthPage, TranslocoPipe],
  selector: 'bx-account-closed',
  templateUrl: './account-closed.html',
  styleUrl: './account-closed.scss',
})
export class AccountClosed {
  protected readonly staff = inject(CloseReceipt).take() === 'customer';
  protected readonly policy = inject(CustomerPolicy);
}
