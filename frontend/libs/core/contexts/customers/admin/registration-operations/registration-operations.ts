import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { ModuleState, toApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AccountConfirm } from '@basic/contexts/accounts/forms';
import { PasswordConfirmation } from '@basic/contexts/accounts/shared';
import {
  type Registration,
  type RegistrationAction,
  RegistrationsApi,
} from '@basic/contexts/customers/api';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import {
  REGISTRATION_PERMISSION,
  registrationActionDisabled,
  registrationRefusal,
} from '../registration-data';

const DONE: Readonly<Record<RegistrationAction, string>> = {
  trash: 'admin.trash.moved',
  restore: 'admin.registrations.restored',
  delete: 'admin.trash.purged',
};

/** Trash, restore and deletion of one registration, in the version of the list; late replies change nothing. */
@Component({
  selector: 'bx-registration-operations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountConfirm],
  template: `<bx-account-confirm
    [(open)]="open"
    scope="registrations"
    [action]="action()"
    [name]="registration().email"
    [email]="registration().email"
    [busy]="busy()"
    [error]="error()"
    (confirmed)="run()"
    (reloadRequested)="open.set(false)"
    (closed)="close()"
  />`,
})
export class RegistrationOperations {
  public readonly open = model(false);
  public readonly registration = input.required<Registration>();
  public readonly action = input.required<RegistrationAction>();
  /** The action is done: the row has left the view. */
  public readonly changed = output<void>();
  /** The dialog closed after a refusal: what the list shows is out of date. */
  public readonly refused = output<void>();
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly api = inject(RegistrationsApi);
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private destroyed = false;

  constructor() {
    const confirmation = inject(PasswordConfirmation);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      confirmation.cancel();
    });
  }

  protected async run(): Promise<void> {
    const registration = this.registration();
    const action = this.action();
    if (
      this.busy() ||
      !this.session.can(REGISTRATION_PERMISSION) ||
      registrationActionDisabled(action, this.modules.active('customer_account'))
    )
      return;
    const generation = this.session.generation();
    const current = (): boolean => !this.destroyed && generation === this.session.generation();
    const sameDialog = (): boolean =>
      current() && this.open() && this.registration() === registration && this.action() === action;
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(adminMutation(this.api.act(registration, action), 'outcome'));
      if (!current()) return;
      if (sameDialog()) this.open.set(false);
      const { email } = registration;
      this.toasts.show(this.text.translate(DONE[action], { email, title: email }), {
        kind: 'success',
        snackbar: true,
      });
      this.changed.emit();
    } catch (error: unknown) {
      if (sameDialog()) this.error.set(registrationRefusal(toApiError(error), action));
    } finally {
      this.busy.set(false);
    }
  }

  protected close(): void {
    if (this.error() === null) return;
    this.error.set(null);
    this.refused.emit();
  }
}
