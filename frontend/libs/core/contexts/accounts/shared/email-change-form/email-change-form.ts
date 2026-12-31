import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  email,
  form,
  maxLength,
  required,
  submit,
  type ValidationError,
} from '@angular/forms/signals';
import { type AccountEntry, EmailChangeApi, isOriginRefused, toApiError } from '@basic/api';
import {
  Alert,
  BusyFields,
  Button,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { focusResult } from '../focus-result';
import { passwordErrorKey } from '../password-error';

const EMAIL_MAX = 254;

/** Availability stays private: every accepted request shows the same pending notice. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BusyFields, Alert, Button, FormFieldWrapper, Input, RateLimitNotice, TranslocoPipe],
  selector: 'bx-email-change-form',
  templateUrl: './email-change-form.html',
  styleUrl: './email-change-form.scss',
})
export class EmailChangeForm {
  public readonly entry = input<AccountEntry>('account');
  public readonly generation = input<() => number>(() => 0);
  public readonly expired = output<void>();
  public readonly completed = output<void>();
  public readonly cancelled = output<void>();
  public readonly dirty = computed(() => Object.values(this.draft()).some(value => value !== ''));
  protected readonly draft = signal({ newEmail: '', password: '' });
  protected readonly fields = form(this.draft, path => {
    required(path.newEmail);
    email(path.newEmail);
    maxLength(path.newEmail, EMAIL_MAX);
    required(path.password);
  });
  public readonly busy = signal(false);
  protected readonly failure = signal<'idle' | 'failed' | 'limited'>('idle');
  protected readonly wait = signal(0);
  private readonly api = inject(EmailChangeApi);
  private readonly texts = inject(TranslocoService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    this.destroy.onDestroy(() => this.draft.set({ newEmail: '', password: '' }));
  }

  protected error(field: 'newEmail' | 'password'): string | undefined {
    const state = this.fields[field]();
    if (!state.touched() || state.errors().length === 0) return undefined;
    const key =
      field === 'password'
        ? passwordErrorKey(this.fields.password())
        : state.errors().some(error => error.message === 'own_address')
          ? 'account.area.email.own'
          : state.errors().some(error => error.kind === 'maxLength' || error.message === 'too_long')
            ? 'account.register.error.email'
            : 'auth.login.error.email';
    return this.texts.translate(key ?? 'auth.password.error.current');
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    await submit(this.fields, {
      action: () => this.send(),
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }

  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const generation = this.generation()();
    const { newEmail, password } = this.draft();
    this.busy.set(true);
    this.failure.set('idle');
    try {
      await firstValueFrom(this.api.request(newEmail.trim(), password, this.entry()), {
        defaultValue: undefined,
      });
      if (!this.active(generation)) return;
      this.fields().reset({ newEmail: '', password: '' });
      this.completed.emit();
    } catch (error: unknown) {
      if (!this.active(generation)) return;
      const failure = toApiError(error);
      if (isOriginRefused(failure)) return undefined;
      if (failure.status === 401) this.expired.emit();
      this.draft.update(value => ({ ...value, password: '' }));
      this.wait.set(failure.retryAfter ?? 60);
      if (failure.violations.length > 0) {
        focusResult(this.host, this.destroy, '[aria-invalid="true"]');
        return failure.violations.flatMap(violation =>
          violation.field === 'password' || violation.field === 'newEmail'
            ? [{ kind: 'server', message: violation.code, fieldTree: this.fields[violation.field] }]
            : [],
        );
      }
      this.failure.set(failure.status === 429 ? 'limited' : 'failed');
      focusResult(this.host, this.destroy, '.outcome [role]');
    } finally {
      this.busy.set(false);
    }
    return undefined;
  }

  private active(generation: number): boolean {
    return !this.destroy.destroyed && generation === this.generation()();
  }
}
