import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';

import { AccountEntry } from '../../../../templates/public-shell/account-entry/account-entry';
import { AccountState } from '../../../../templates/public-shell/account-state';
import { injectLocale } from '../../locale';

/** A deterministic, invented session for the header example; no real account or request. */
function exampleAccount(): Pick<
  AccountState,
  | 'shown'
  | 'signedIn'
  | 'name'
  | 'customers'
  | 'customersActive'
  | 'customer'
  | 'permissions'
  | 'me'
  | 'mayEnterAdmin'
  | 'signOut'
> {
  const signedIn = signal(true);
  return {
    shown: signal(true),
    signedIn,
    name: computed(() => (signedIn() ? 'Ada Lovelace' : null)),
    customers: signal(true),
    customersActive: signal(true),
    customer: computed(() => signedIn()),
    me: signal(null),
    permissions: signal(['admin.access', 'account.access']),
    mayEnterAdmin: signal(true),
    signOut: (): Promise<void> => {
      signedIn.set(false);
      return Promise.resolve();
    },
  };
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountEntry],
  providers: [{ provide: AccountState, useFactory: exampleAccount }],
  selector: 'bx-styleguide-account-entry',
  template: '<bx-account-entry compact [locale]="locale()" />',
})
export class StyleguideAccountEntry {
  protected readonly locale = injectLocale();
}
