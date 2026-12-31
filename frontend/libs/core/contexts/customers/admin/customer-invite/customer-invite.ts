import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import {
  email,
  FormField,
  form,
  maxLength,
  required,
  submit,
  type ValidationError,
} from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { type ApiError, toApiError } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  BusyFields,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  Select,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import { type CustomerAccount, CustomersApi } from '@basic/contexts/customers/api';
import { isKnownLocale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { customerName } from '../customer-data';
import { CustomerLanguages } from '../customer-languages';
import { type TakenAddress } from '../person-form';

const EMPTY = { email: '', displayName: '', locale: '' };
/** The refusal of an address that has an account; only a customer's own account can be opened from here. */
function accountTaken(failure: ApiError): TakenAddress | null {
  if (failure.code !== 'account_exists') return null;
  const kind = failure.violations[0]?.code;
  return {
    text:
      'admin.customers.invite.' +
      (kind === 'trash' ? 'trash' : kind === 'staff' ? 'staff' : 'exists'),
    customer: kind === 'customer' ? (failure.accountId ?? null) : null,
  };
}
function lostKey(failure: ApiError): string {
  if (outcomeUnknown(failure)) return 'admin.selection.reason.unknown';
  if (failure.code === 'registration_closed') return 'admin.customers.invite.off';
  return accountTaken(failure)?.text ?? 'admin.users.toast.failed';
}

@Component({
  selector: 'bx-customer-invite',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    BusyFields,
    Alert,
    AdminSaveRecovery,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    Select,
    RouterLink,
    TranslocoPipe,
  ],
  templateUrl: './customer-invite.html',
  styleUrl: './customer-invite.scss',
})
export class CustomerInviteDialog {
  protected readonly saveFailure = new AdminSaveFailure();
  public readonly open = model(false);
  public readonly invited = output<CustomerAccount>();
  protected readonly draft = form(signal({ ...EMPTY }), path => {
    required(path.email);
    email(path.email);
    maxLength(path.email, 254);
    maxLength(path.displayName, 100);
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the server said about the address; it is over once the address is another one. */
  protected readonly taken = linkedSignal<TakenAddress | null>(() => {
    this.draft.email().value();
    return null;
  });
  protected readonly language = new CustomerLanguages();
  private readonly api = inject(CustomersApi);
  private readonly session = inject(AdminSession);
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroy = inject(DestroyRef);
  private opening = 0;

  protected fieldError(field: 'email' | 'displayName' | 'locale'): string | undefined {
    const state = this.draft[field]();
    return state.touched() && state.invalid()
      ? this.text.translate('admin.users.error.invalid')
      : undefined;
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.saveFailure.clear();
    this.error.set(null);
    this.taken.set(null);
    await submit(this.draft, {
      action: () => this.send(),
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }
  protected readonly leaving = signal(false);
  private decide: ((answer: boolean) => void) | null = null;
  /** An open form with input, or whose request runs, is not thrown away without a question. */
  private unsaved(): boolean {
    return this.open() && (this.busy() || this.draft().dirty());
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.unsaved()) event.preventDefault();
  }
  public canLeave(): boolean | Promise<boolean> {
    if (!this.unsaved()) return true;
    this.decide?.(false);
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  protected answer(answer: boolean): void {
    this.decide?.(answer);
    this.decide = null;
    this.leaving.set(false);
  }
  protected readonly guardClose = (): boolean | Promise<boolean> => this.canLeave();
  protected async cancel(): Promise<void> {
    if (await this.canLeave()) this.close();
  }
  protected close(): void {
    this.saveFailure.clear();
    this.opening += 1;
    this.open.set(false);
    this.error.set(null);
    this.taken.set(null);
    this.draft().reset({ ...EMPTY });
  }
  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const opening = this.opening;
    const generation = this.session.generation();
    const current = (): boolean =>
      !this.destroy.destroyed &&
      opening === this.opening &&
      generation === this.session.generation();
    const { email, displayName, locale } = this.draft().value();
    this.busy.set(true);
    try {
      const account = await firstValueFrom(
        adminMutation(
          this.api.invite({
            email: email.trim(),
            displayName: displayName.trim() || null,
            ...(isKnownLocale(locale) ? { locale } : {}),
          }),
          { failure: this.saveFailure, current, retry: () => this.save(new Event('submit')) },
        ),
      );
      if (generation !== this.session.generation()) return undefined;
      if (current()) {
        this.invited.emit(account);
        this.close();
      }
      this.toasts.show(
        this.text.translate('admin.users.toast.invited', { name: customerName(account) }),
        { kind: 'success', snackbar: true },
      );
    } catch (error: unknown) {
      const failure = toApiError(error);
      // The form is gone: what became of it is said where the person is now.
      if (this.destroy.destroyed && generation === this.session.generation())
        this.toasts.show(this.text.translate(lostKey(failure)), { kind: 'error' });
      if (!current() || this.saveFailure.told()) return undefined;
      const taken = accountTaken(failure);
      if (taken) this.taken.set(taken);
      else if (failure.code === 'registration_closed') this.error.set('admin.customers.invite.off');
      else if (failure.violations.length) {
        focusResult(this.host, this.destroy, '[aria-invalid="true"]');
        return failure.violations.map(violation => ({
          kind: 'server',
          message: violation.code,
          fieldTree:
            violation.field === 'displayName'
              ? this.draft.displayName
              : violation.field === 'locale'
                ? this.draft.locale
                : this.draft.email,
        }));
      } else this.error.set('admin.users.failed');
      focusResult(this.host, this.destroy, '[role="alert"]');
    } finally {
      this.busy.set(false);
    }
    return undefined;
  }
}
