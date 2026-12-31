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
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthFormTrap } from '../../shared/auth-form-trap/auth-form-trap';
import { SetPasswordFlow } from '../../shared/set-password-flow';

import { AdminAuthPage } from './admin-auth-page';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BusyFields,
    AdminAuthPage,
    Alert,
    AuthFormTrap,
    Button,
    FormFieldWrapper,
    Input,
    RateLimitNotice,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-admin-set-password',
  styleUrl: './admin-auth.scss',
  templateUrl: './admin-set-password.html',
})
export class AdminSetPassword extends SetPasswordFlow {}
