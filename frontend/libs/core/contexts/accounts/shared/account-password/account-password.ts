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
import { form, required, submit, type ValidationError } from '@angular/forms/signals';
import { isOriginRefused, MeApi, toApiError } from '@basic/api';
import {
  Alert,
  BusyFields,
  Button,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
  ToastService,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { focusResult } from '../focus-result';
import { PASSWORD_MAX, PASSWORD_MIN, passwordErrorKey, passwordLength } from '../password-error';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BusyFields, Alert, Button, FormFieldWrapper, Input, RateLimitNotice, TranslocoPipe],
  selector: 'bx-account-password',
  templateUrl: './account-password.html',
  styleUrl: './account-password.scss',
})
export class AccountPassword {
  protected readonly min = PASSWORD_MIN;
  protected readonly max = PASSWORD_MAX;
  public readonly generation = input.required<() => number>();
  public readonly expired = output<void>();
  public readonly completed = output<void>();
  public readonly cancelled = output<void>();
  public readonly dirty = computed(() => Object.values(this.draft()).some(value => value !== ''));
  protected readonly draft = signal({ currentPassword: '', newPassword: '' });
  protected readonly fields = form(this.draft, path => {
    required(path.currentPassword);
    required(path.newPassword);
    passwordLength(path.newPassword);
  });
  public readonly busy = signal(false);
  protected readonly outcome = signal<'idle' | 'failed' | 'unchecked' | 'limited'>('idle');
  protected readonly wait = signal(0);
  private readonly api = inject(MeApi);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    this.destroy.onDestroy(() => this.draft.set({ currentPassword: '', newPassword: '' }));
  }

  protected error(field: 'currentPassword' | 'newPassword'): string | undefined {
    const key = passwordErrorKey(this.fields[field]());
    return key === undefined
      ? undefined
      : this.texts.translate(key, { min: PASSWORD_MIN, max: PASSWORD_MAX });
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
    this.busy.set(true);
    this.outcome.set('idle');
    try {
      await firstValueFrom(this.api.changePassword(this.draft()), { defaultValue: undefined });
      if (!this.active(generation)) return;
      this.fields().reset({ currentPassword: '', newPassword: '' });
      this.completed.emit();
      this.toasts.show(this.texts.translate('account.area.password.saved'), {
        kind: 'success',
        snackbar: true,
      });
    } catch (error: unknown) {
      if (!this.active(generation)) return;
      const failure = toApiError(error);
      if (isOriginRefused(failure)) return undefined;
      if (failure.status === 401) this.expired.emit();
      if (failure.violations.some(violation => violation.field === 'currentPassword'))
        this.draft.update(value => ({ ...value, currentPassword: '' }));
      if (failure.violations.length > 0) {
        focusResult(this.host, this.destroy, '[aria-invalid="true"]');
        return failure.violations.flatMap(violation =>
          violation.field === 'currentPassword' || violation.field === 'newPassword'
            ? [{ kind: 'server', message: violation.code, fieldTree: this.fields[violation.field] }]
            : [],
        );
      }
      this.wait.set(failure.retryAfter ?? 60);
      this.outcome.set(
        failure.status === 429
          ? 'limited'
          : failure.code === 'password_check_unavailable'
            ? 'unchecked'
            : 'failed',
      );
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
