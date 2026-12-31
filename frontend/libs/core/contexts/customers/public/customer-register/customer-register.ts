import { ChangeDetectionStrategy, Component } from '@angular/core';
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
    Skeleton,
    AuthFormTrap,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-customer-register',
  styleUrl: './customer-register.scss',
  templateUrl: './customer-register.html',
})
export class CustomerRegister extends CustomerForm {}
