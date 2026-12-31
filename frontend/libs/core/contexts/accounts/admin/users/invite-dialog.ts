import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  email,
  type FieldState,
  FormField,
  form,
  maxLength,
  required,
  requiredError,
  submit,
  type ValidationError,
  validate,
} from '@angular/forms/signals';
import {
  type AdminProfile,
  type ApiError,
  type StaffAccount,
  toApiError,
  UsersAdminApi,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  BusyFields,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  Select,
  type SelectOption,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import { isKnownLocale, KNOWN_LOCALES, LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { ProfileChoice } from './profile-choice';
import { accountName } from './users-data';

/** The longest display name the server accepts (R-32-33). */
const DISPLAY_NAME_MAX = 100;
const EMPTY = { email: '', displayName: '', locale: '', profiles: [] as readonly AdminProfile[] };

/**
 * The text key of a field error once the field was left or a send was tried; server codes ride in `message`. Every
 * error of the profile choice asks for at least one profile.
 */
export function userErrorKey(state: FieldState<unknown>, profiles = false): string | undefined {
  const [error] = state.errors();

  if (!state.touched() || error === undefined) {
    return undefined;
  }

  if (profiles) {
    return 'admin.users.error.profiles';
  }

  const code = error.kind === 'server' ? (error.message ?? 'invalid') : error.kind;

  return `admin.users.error.${['required', 'email', 'maxLength', 'too_long', 'taken', 'trash'].includes(code) ? code : 'invalid'}`;
}

/** What became of an invitation whose dialog is gone. */
function lostKey(failure: ApiError): string {
  if (outcomeUnknown(failure)) return 'admin.selection.reason.unknown';
  if (failure.status !== 409) return 'admin.users.toast.failed';
  return failure.violations.some(item => item.code === 'trash')
    ? 'admin.users.error.trash'
    : 'admin.users.error.taken';
}

/**
 * The dialog "Invite staff member" (R-32-31 steps 1 and 2, R-32-34): address, optional display name, the language of
 * the mails (the site default unless chosen) and at least one profile, none preselected. An address in use (409)
 * and the server's violations land on their fields; the invited account is handed to the list.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BusyFields,
    AdminSaveRecovery,
    Alert,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    ProfileChoice,
    Select,
    TranslocoPipe,
  ],
  selector: 'bx-admin-invite-dialog',
  templateUrl: './invite-dialog.html',
  styleUrl: './users-dialog.scss',
})
export class InviteDialog {
  protected readonly saveFailure = new AdminSaveFailure();
  public readonly open = model(false);
  public readonly invited = output<StaffAccount>();
  public readonly assigning = output<StaffAccount>();
  /** Asked before "Assign staff profiles" throws away more than the address the account was found by. */
  public readonly beforeAssign = input<() => boolean | Promise<boolean>>(() => true);
  protected readonly session = inject(AdminSession);

  protected readonly form = form(signal({ ...EMPTY }), path => {
    required(path.email);
    email(path.email);
    maxLength(path.displayName, DISPLAY_NAME_MAX);
    validate(path.profiles, ({ value }) => (value().length === 0 ? requiredError() : undefined));
  });
  /** The account the server named for the address; it is over once the address is another one. */
  protected readonly existing = linkedSignal<string | null>(() => {
    this.form.email().value();
    return null;
  });
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  protected readonly languages: readonly SelectOption[] = KNOWN_LOCALES.map(locale => ({
    value: locale,
    label: LANGUAGE_NAMES[locale],
  }));

  private readonly api = inject(UsersAdminApi);
  private readonly destroy = inject(DestroyRef);
  private readonly transloco = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** Counts the closings, so an answer that arrives after the dialog was closed leaves the next form alone. */
  private closings = 0;

  protected error(state: FieldState<unknown>, profiles = false): string | undefined {
    const key = userErrorKey(state, profiles);

    this.lang();

    return key === undefined ? undefined : this.transloco.translate(key, { max: DISPLAY_NAME_MAX });
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();

    if (this.busy()) return;
    this.saveFailure.clear();
    this.failed.set(false);
    this.existing.set(null);
    await submit(this.form, { action: () => this.send(), onInvalid: () => this.focusInvalid() });
  }

  /** Input that is not sent yet, or a request on its way: the page asks before it goes. */
  public unsaved(): boolean {
    return this.open() && (this.busy() || this.form().dirty());
  }

  /** Closing starts the next invitation with an empty form. */
  protected close(): void {
    this.closings += 1;
    this.saveFailure.clear();
    this.open.set(false);
    this.form().reset({ ...EMPTY });
    this.failed.set(false);
    this.existing.set(null);
  }

  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const { email: address, displayName, locale, profiles } = this.form().value();

    const closings = this.closings;
    const generation = this.session.generation();

    this.busy.set(true);

    try {
      const account = await firstValueFrom(
        adminMutation(
          this.api.invite({
            email: address.trim(),
            displayName: displayName.trim() || null,
            ...(isKnownLocale(locale) ? { locale } : {}),
            profiles,
          }),
          {
            failure: this.saveFailure,
            current: () => closings === this.closings && generation === this.session.generation(),
            retry: () => this.onSubmit(new Event('submit')),
          },
        ),
      );

      if (generation !== this.session.generation()) return undefined;
      if (this.destroy.destroyed) {
        this.toasts.show(
          this.transloco.translate('admin.users.toast.invited', { name: accountName(account) }),
          { kind: 'success', snackbar: true },
        );
        return undefined;
      }
      this.invited.emit(account);

      if (closings === this.closings) {
        this.close();
      }

      return undefined;
    } catch (error: unknown) {
      const failure = toApiError(error);

      // The form is gone: what became of it is said where the person is now.
      if (this.destroy.destroyed) {
        if (generation === this.session.generation())
          this.toasts.show(this.transloco.translate(lostKey(failure)), { kind: 'error' });
        return undefined;
      }

      if (closings !== this.closings) {
        return undefined;
      }

      if (this.saveFailure.capture(error, () => this.onSubmit(new Event('submit')))) return;
      const fields: Readonly<Record<string, ValidationError.WithOptionalFieldTree['fieldTree']>> = {
        email: this.form.email,
        displayName: this.form.displayName,
        locale: this.form.locale,
        profiles: this.form.profiles,
      };
      const errors =
        failure.status === 409
          ? [
              {
                kind: 'server',
                message: failure.violations.some(item => item.code === 'trash') ? 'trash' : 'taken',
                fieldTree: this.form.email,
              },
            ]
          : failure.violations.map(violation => ({
              kind: 'server',
              message: violation.code,
              fieldTree: fields[violation.field] ?? this.form.email,
            }));

      if (
        failure.code === 'account_exists' &&
        failure.accountId &&
        !failure.violations.some(item => item.code === 'trash')
      ) {
        this.existing.set(failure.accountId);
      }
      this.failed.set(errors.length === 0 && failure.status !== 401 && failure.status !== 403);
      this.focusInvalid();

      return errors;
    } finally {
      this.busy.set(false);
    }
  }

  private focusInvalid(): void {
    focusResult(this.host, this.destroy, '[aria-invalid="true"]');
  }

  /** Goes on with the account that has the address; this form is over once that account is read. */
  protected async assign(): Promise<void> {
    const id = this.existing();
    if (!id || this.busy() || !this.session.can('users.profiles')) return;
    const { displayName, locale, profiles } = this.form().value();
    const more = displayName.trim() !== '' || locale !== '' || profiles.length > 0;
    if (more && !(await this.beforeAssign()())) return;
    this.busy.set(true);
    const generation = this.session.generation();
    const closings = this.closings;
    try {
      const account = await firstValueFrom(this.api.profiles(id));
      if (generation !== this.session.generation() || closings !== this.closings || !this.open())
        return;
      this.close();
      this.assigning.emit(account);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
