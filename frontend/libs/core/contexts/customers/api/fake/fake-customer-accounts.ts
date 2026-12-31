import { Injectable } from '@angular/core';
import { type StaffAccount } from '@basic/contexts/accounts/api';

import { type CustomerAccount } from '../customers';

/** Both fake directories read the same in-memory customer rows, including accounts granted staff profiles. */
@Injectable({ providedIn: 'root' })
export class FakeCustomerAccounts {
  public accounts: CustomerAccount[] = [];

  public adopt(account: StaffAccount): void {
    const before = this.accounts.find(item => item.id === account.id);
    const updated: CustomerAccount = {
      registered: false,
      registeredAt: null,
      confirmedAt: account.status === 'active' ? account.createdAt : null,
      invitedAt: null,
      registrationExpired: false,
      ...before,
      ...account,
      version: (before?.version ?? 0) + 1,
    };
    this.accounts = [...this.accounts.filter(item => item.id !== account.id), updated];
  }
}
