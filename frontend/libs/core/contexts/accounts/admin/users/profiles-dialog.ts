import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { form, requiredError, submit, validate } from '@angular/forms/signals';
import {
  type AdminProfile,
  ModuleState,
  type StaffAccount,
  type StaffInvitation,
  toApiError,
  UsersAdminApi,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  BusyFields,
  Button,
  Dialog,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { userErrorKey } from './invite-dialog';
import { ProfileChoice } from './profile-choice';
import { accountName } from './users-data';

/**
 * What the dialog shows: the choice, the question before the customer access is taken away, or the invitation the
 * change has just invalidated.
 */
type Step = 'choose' | 'removal' | 'invalidated';
/** A refusal the dialog explains in place; anything else is reported to the list. */
type Refusal = 'own_account' | 'last_admin' | 'customers_module_off' | 'unknown' | 'failed' | null;

const EXPLAINED: readonly string[] = ['own_account', 'last_admin', 'customers_module_off'];

/** What became of a change whose dialog is gone. */
function lostKey(error: unknown): string {
  if (outcomeUnknown(error)) return 'admin.selection.reason.unknown';

  switch (toApiError(error).code) {
    case 'last_admin':
      return 'admin.users.lastAdmin.title';
    case 'own_account':
      return 'admin.users.ownAccount.title';
    case 'customer_access_removal':
      return 'admin.users.customerRemoval.lost';
    case 'customers_module_off':
      return 'admin.users.customerRemoval.moduleOff';
    default:
      return 'admin.users.toast.failed';
  }
}

/**
 * Changes the profiles of an account (R-32-34, R-32-30). For a `pending` account with an open invitation the dialog
 * first warns that the change invalidates the link, and afterwards offers "Invite again" (R-32-31 step 8). The last
 * active administrator cannot lose the profile: the 409 `last_admin` is explained and the list stays as it was.
 *
 * Unticking "Customer" erases the addresses and what else is kept of the customer. The server refuses that until it
 * is said on purpose (409 `customer_access_removal`, issue 2828): the dialog then asks, and only its button sends the
 * same profiles again with `removeCustomerAccess`; no retry ever carries it. "Cancel" puts the tick back and keeps the
 * other choices.
 *
 * Without an answer nobody knows what is stored (`outcomeUnknown`). Every way out of the dialog then has the list read
 * again, so the next opening starts from the profiles the account has and not from the ones it had.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BusyFields, AdminSaveRecovery, Alert, Button, Dialog, ProfileChoice, TranslocoPipe],
  selector: 'bx-admin-profiles-dialog',
  templateUrl: './profiles-dialog.html',
  styleUrl: './users-dialog.scss',
})
export class ProfilesDialog {
  protected readonly saveFailure = new AdminSaveFailure();
  public readonly account = input.required<StaffAccount>();
  /** The invitation as it is now: it may run out while the profiles are being chosen (issue 3014). */
  public readonly invitation = input<StaffInvitation | null>(null);
  public readonly open = model(false);
  public readonly changed = output<StaffAccount>();
  public readonly reinvited = output<StaffAccount>();
  /** A refusal that means the list is out of date (404, 422): the list reloads. */
  public readonly stale = output<void>();
  /** The dialog was left with an outcome nobody knows: the list reloads and says how the account is. */
  public readonly unknown = output<StaffAccount>();

  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  protected readonly step = signal<Step>('choose');
  protected readonly refusal = signal<Refusal>(null);
  protected readonly busy = signal(false);
  protected readonly name = computed(() => accountName(this.account()));
  protected readonly invitationOpen = computed(() => this.invitation()?.state === 'open');
  protected readonly self = computed(() => this.account().id === this.session.me()?.id);
  protected readonly customerOnly = computed(() =>
    this.account().profiles.every(profile => profile === 'ROLE_CUSTOMER'),
  );
  protected readonly form = form(signal({ profiles: [] as readonly AdminProfile[] }), path => {
    validate(path.profiles, ({ value }) => (value().length === 0 ? requiredError() : undefined));
  });

  private readonly api = inject(UsersAdminApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly transloco = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly lang = toSignal(this.transloco.langChanges$);
  /** Counts the openings, so an answer that arrives after the dialog closed or opened again leaves it alone. */
  private opening = 0;
  /** A request of this opening got no answer and nothing has succeeded since: the account may have changed. */
  private uncertain = false;

  constructor() {
    // every opening starts from the account's current profiles
    effect(() => {
      if (this.open()) {
        this.opening += 1;
        this.uncertain = false;
        this.saveFailure.clear();
        this.form().reset({ profiles: this.account().profiles });
        this.step.set('choose');
        this.refusal.set(null);
      } else untracked(() => this.leaveUnknown());
    });
  }

  /** A choice that is not saved yet, or a request on its way: the page asks before it goes. */
  public unsaved(): boolean {
    return this.open() && (this.busy() || (this.step() !== 'invalidated' && this.form().dirty()));
  }

  protected error(): string | undefined {
    const key = userErrorKey(this.form.profiles(), true);

    this.lang();

    return key === undefined ? undefined : this.transloco.translate(key);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();

    if (this.busy()) return;
    this.saveFailure.clear();
    this.refusal.set(null);
    await submit(this.form, { action: () => this.save() });
  }

  /**
   * The answer to the question on the screen: the same profiles again, and this time the removal is said on purpose.
   * The only place that says it. Without an answer the question stays and its button is the way to say it again.
   */
  protected async confirmRemoval(): Promise<void> {
    if (this.busy() || this.step() !== 'removal') return;

    await this.run(
      adminMutation(
        this.api.changeProfiles(this.account().id, this.form.profiles().value(), true),
        'outcome',
      ),
      'profiles',
      this.saved(),
      null,
    );
  }

  /** "Cancel" of the question. Without an answer the access may be gone already, so no tick claims that it is there. */
  protected cancelRemoval(): void {
    if (this.uncertain) this.open.set(false);
    else this.keepCustomer();
  }

  /** The dialog has closed; what it did not learn, the list has to say. */
  private leaveUnknown(): void {
    if (!this.uncertain) return;

    this.uncertain = false;
    this.unknown.emit(this.account());
  }

  /** The removal did not happen, by "Cancel" or by a refusal: the tick is back, the other choices stay. */
  private keepCustomer(focus = 'input[name="ROLE_CUSTOMER"]'): void {
    const chosen = this.form.profiles().value();

    if (!chosen.includes('ROLE_CUSTOMER')) {
      this.form.profiles().value.set([...chosen, 'ROLE_CUSTOMER']);
    }
    this.step.set('choose');
    focusResult(this.host, this.destroy, focus);
  }

  protected async inviteAgain(): Promise<void> {
    await this.run(
      adminMutation(this.api.reinvite(this.account().id), {
        failure: this.saveFailure,
        retry: () => this.inviteAgain(),
      }),
      'reinvited',
      () => this.open.set(false),
    );
  }

  private async save(): Promise<undefined> {
    const retry = (): Promise<void> => this.onSubmit(new Event('submit'));

    await this.run(
      adminMutation(this.api.changeProfiles(this.account().id, this.form.profiles().value()), {
        failure: this.saveFailure,
        retry,
      }),
      'profiles',
      this.saved(),
      retry,
    );

    return undefined;
  }

  /** What follows a saved change: the offer to invite again when it ended an open invitation, otherwise nothing. */
  private saved(): (account: StaffAccount) => void {
    const invalidates = this.invitationOpen();

    return account => {
      if (invalidates && account.invitation?.state === 'invalidated') {
        this.step.set('invalidated');
      } else {
        this.open.set(false);
      }
    };
  }

  /**
   * Sends a change of the account the dialog was opened for; `what` names it in the message. The answer always reaches
   * the list; it changes the dialog only while that same opening is still shown, so a late answer never acts on another
   * person's dialog. Without a `retry` a missing answer is said in place and nothing can repeat the request by itself.
   */
  private async run(
    call: ReturnType<UsersAdminApi['reinvite']>,
    what: 'profiles' | 'reinvited',
    done: (account: StaffAccount) => void,
    retry: (() => Promise<void>) | null = () => this.run(call, what, done),
  ): Promise<void> {
    const opening = this.opening;
    const generation = this.session.generation();
    const current = (): boolean => opening === this.opening && this.open();
    const name = this.name();

    this.busy.set(true);
    this.refusal.set(null);
    this.saveFailure.clear();

    try {
      const account = await firstValueFrom(call);

      // The dialog is gone with its page: the result is said where the person is now.
      if (this.destroy.destroyed) {
        if (generation === this.session.generation())
          this.toasts.show(this.transloco.translate('admin.users.toast.' + what, { name }), {
            kind: 'success',
            snackbar: true,
          });
        return;
      }

      this.uncertain = false;
      (what === 'profiles' ? this.changed : this.reinvited).emit(account);

      if (current()) {
        done(account);
      }
    } catch (error: unknown) {
      if (this.destroy.destroyed) {
        if (generation === this.session.generation())
          this.toasts.show(this.transloco.translate(lostKey(error)), {
            kind: 'error',
          });
        return;
      }
      const { status, code } = toApiError(error);

      const unknown = outcomeUnknown(error);

      if (unknown) this.uncertain = true;
      if (current() && this.saveFailure.capture(error, retry, () => this.open.set(false))) return;

      if (status === 404 || status === 422) {
        this.uncertain = false;
        this.stale.emit();

        if (current()) {
          this.open.set(false);
        }
      } else if (current() && code === 'customer_access_removal') {
        // nothing changed: the dialog asks, and the focus goes to the question
        this.step.set('removal');
        focusResult(this.host, this.destroy, '.question');
      } else if (current() && status !== 401 && status !== 403) {
        const refusal = unknown
          ? 'unknown'
          : code !== undefined && EXPLAINED.includes(code)
            ? (code as Refusal)
            : 'failed';

        this.refusal.set(refusal);

        if (refusal === 'customers_module_off') {
          this.keepCustomer('.module-off');
        } else if (
          this.step() === 'removal' &&
          (refusal === 'last_admin' || refusal === 'own_account')
        ) {
          // the choice has the words for it, the question has not; the next save asks again
          this.step.set('choose');
          focusResult(this.host, this.destroy, '.refused');
        }
      }
    } finally {
      this.busy.set(false);
    }
  }
}
