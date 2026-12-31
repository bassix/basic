import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  Alert,
  BusyFields,
  Button,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
} from '@basic/components';
import { AuthFormTrap } from '@basic/contexts/accounts/shared';
import { TranslocoPipe } from '@jsverse/transloco';

import { CustomerAuthPage } from '../customer-auth-page/customer-auth-page';
import { CustomerForm } from '../customer-form';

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
    AuthFormTrap,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-customer-forgot-password',
  styleUrl: './customer-forgot-password.scss',
  templateUrl: './customer-forgot-password.html',
})
export class CustomerForgotPassword extends CustomerForm {}
