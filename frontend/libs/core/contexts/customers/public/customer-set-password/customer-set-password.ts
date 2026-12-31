import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  Alert,
  BusyFields,
  Button,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
  Skeleton,
} from '@basic/components';
import {
  AuthFormTrap,
  PUBLIC_PASSWORD_ENTRY,
  SetPasswordFlow,
} from '@basic/contexts/accounts/shared';
import { CustomerAccountApi } from '@basic/contexts/customers/api';
import { TranslocoPipe } from '@jsverse/transloco';

import { CustomerAuthPage } from '../customer-auth-page/customer-auth-page';
import { CustomerPolicy } from '../customer-policy';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BusyFields,
    CustomerAuthPage,
    Alert,
    Button,
    FormFieldWrapper,
    Input,
    RateLimitNotice,
    Skeleton,
    AuthFormTrap,
    RouterLink,
    TranslocoPipe,
  ],
  providers: [{ provide: PUBLIC_PASSWORD_ENTRY, useExisting: CustomerAccountApi }],
  selector: 'bx-customer-set-password',
  styleUrl: './customer-set-password.scss',
  templateUrl: './customer-set-password.html',
})
export class CustomerSetPassword extends SetPasswordFlow {
  protected readonly policy = inject(CustomerPolicy);
  protected readonly keys =
    this.purpose === 'confirm'
      ? {
          title: 'account.link.confirm.title',
          invalidTitle: 'account.link.confirm.invalidTitle',
          invalidText: 'account.link.confirm.invalidText',
          intro: 'account.link.confirm.intro',
          submit: 'account.link.confirm.submit',
        }
      : {
          title: `auth.link.${this.purpose}.title`,
          invalidTitle: `auth.link.${this.purpose}.invalidTitle`,
          invalidText: `auth.link.${this.purpose}.invalidText`,
          intro: `auth.link.${this.purpose}.intro`,
          submit: `auth.link.${this.purpose}.submit`,
        };
}
