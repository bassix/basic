import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { email, form, required, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { AuthApi, isOriginRefused, toApiError } from '@basic/api';
import {
  Alert,
  BusyFields,
  Button,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { AuthFormToken } from '../../shared/auth-form-token';
import { AuthFormTrap } from '../../shared/auth-form-trap/auth-form-trap';

import { AdminAuthPage } from './admin-auth-page';

type Outcome =
  | { readonly kind: 'idle' | 'sending' | 'sent' | 'failed' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number };

/**
 * "Forgot password" of the admin (R-32-11, R-95-34): the e-mail address with the honeypot and the `forgot` token.
 * The server answers every address with the same 202, so the page shows the same neutral confirmation for any address
 * and never says whether an account exists.
 */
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
  selector: 'bx-admin-forgot-password',
  styleUrl: './admin-auth.scss',
  templateUrl: './admin-forgot-password.html',
})
export class AdminForgotPassword {
  protected readonly form = form(signal({ email: '' }), path => {
    required(path.email);
    email(path.email);
  });
  protected readonly hp = signal('');
  protected readonly outcome = signal<Outcome>({ kind: 'idle' });
  protected readonly busy = computed(() => this.outcome().kind === 'sending');

  private readonly api = inject(AuthApi);
  protected readonly token = new AuthFormToken(this.api, 'forgot');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    afterNextRender(() => this.focus('input[type="email"]'));
    this.token.load();
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();

    if (this.busy()) {
      return;
    }

    await submit(this.form, {
      action: () => this.send(),
      onInvalid: () => this.focus('[aria-invalid="true"]'),
    });
  }

  private async send(): Promise<undefined> {
    this.outcome.set({ kind: 'sending' });

    try {
      await this.token.send(token =>
        firstValueFrom(
          adminMutation(
            this.api.forgotPassword({
              email: this.form.email().value().trim(),
              hp: this.hp(),
              ...token,
            }),
            'outcome',
          ),
          { defaultValue: undefined },
        ),
      );
      this.outcome.set({ kind: 'sent' });
      this.focus('.done');
    } catch (error: unknown) {
      if (isOriginRefused(error)) {
        this.outcome.set({ kind: 'idle' });
        return undefined;
      }
      const { status, retryAfter } = toApiError(error);

      this.outcome.set(
        status === 429
          ? { kind: 'rate-limited', retryAfter: retryAfter ?? 60 }
          : { kind: 'failed' },
      );
    }

    return undefined;
  }

  private focus(selector: string): void {
    setTimeout(() => this.host.querySelector<HTMLElement>(selector)?.focus());
  }
}
