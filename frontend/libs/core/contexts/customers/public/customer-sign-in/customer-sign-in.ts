import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  Alert,
  BusyFields,
  Button,
  Checkbox,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
} from '@basic/components';
import { AuthFormTrap } from '@basic/contexts/accounts/shared';
import { administrationSignInAddress } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { CustomerAuthPage } from '../customer-auth-page/customer-auth-page';
import { CustomerForm } from '../customer-form';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BusyFields,
    CustomerAuthPage,
    Alert,
    Checkbox,
    Button,
    FormFieldWrapper,
    Input,
    RateLimitNotice,
    AuthFormTrap,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-customer-sign-in',
  styleUrl: './customer-sign-in.scss',
  templateUrl: './customer-sign-in.html',
})
export class CustomerSignIn extends CustomerForm {
  protected readonly administrationSignInAddress = administrationSignInAddress;
}
