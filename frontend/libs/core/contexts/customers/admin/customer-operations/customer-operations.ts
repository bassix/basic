import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { ModuleState } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AccountConfirm } from '@basic/contexts/accounts/forms';
import { PasswordConfirmation } from '@basic/contexts/accounts/shared';
import {
  type CustomerAccount,
  type CustomerAction,
  type CustomerResult,
  type CustomerRevision,
  CustomersApi,
} from '@basic/contexts/customers/api';
import { type AdminListResult } from '@basic/features/admin-layout';
import { changedLabelOf } from '@basic/features/admin-layout/admin-list-result.pipe';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { listResultToast } from '../../../../features/admin-layout/list-result-toast';
import {
  CUSTOMER_ACTIONS,
  customerActionDisabled,
  customerFailure,
  customerName,
  customerRefusal,
} from '../customer-data';

export interface CustomerOperationOutcome {
  action: CustomerAction;
  result: AdminListResult | null;
}

/** Captures the confirmed revisions; late replies never restore data into another session. */
@Component({
  selector: 'bx-customer-operations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountConfirm],
  templateUrl: './customer-operations.html',
})
export class CustomerOperations {
  public readonly open = model(false);
  public readonly accounts = input.required<readonly CustomerAccount[]>();
  public readonly action = input.required<CustomerAction>();
  public readonly showAccounts = input(true);
  public readonly bulk = input(false);
  public readonly changed = output<CustomerOperationOutcome>();
  public readonly reloaded = output<void>();
  public readonly closed = output<void>();
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly name = customerName;
  protected readonly first = computed(() => this.accounts()[0]);
  protected readonly firstName = computed(() => {
    const first = this.first();
    return first ? customerName(first) : '';
  });
  private readonly api = inject(CustomersApi);
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly confirmation = inject(PasswordConfirmation);
  private readonly destroy = inject(DestroyRef);
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly report = listResultToast();

  constructor() {
    this.destroy.onDestroy(() => this.confirmation.cancel());
  }

  protected async run(notify: boolean): Promise<void> {
    if (this.busy() || !this.session.can(CUSTOMER_ACTIONS[this.action()])) return;
    if (customerActionDisabled(this.action(), this.modules.active('customers'))) return;
    const accounts = this.accounts();
    const action = this.action();
    const bulk = this.bulk();
    const generation = this.session.generation();
    // The page or the question may be gone when the answer comes; the person still hears what happened.
    const current = (): boolean => generation === this.session.generation();
    const sameDialog = (): boolean =>
      this.open() && this.accounts() === accounts && this.action() === action;
    this.busy.set(true);
    this.error.set(null);
    try {
      let result: AdminListResult | null = null;
      if (bulk) {
        const revisions = accounts.map(({ id, version }) => ({ id, version }));
        const results = await this.runBulk(
          revisions,
          action,
          notify,
          () => !this.destroy.destroyed && current() && sameDialog(),
        );
        const rows: AdminListResult['rows'] = accounts.map(account => {
          const row = results.find(row => row.id === account.id);
          return {
            id: account.id,
            label: customerName(account),
            outcome: row?.status === 'ok' ? 'changed' : 'failed',
            ...(row?.status === 'ok'
              ? {}
              : {
                  detail:
                    customerName(account) + ': ' + this.text.translate(customerRefusal(row?.code)),
                }),
          };
        });
        result = {
          rows,
          counts: {
            changed: rows.filter(row => row.outcome === 'changed').length,
            failed: rows.filter(row => row.outcome === 'failed').length,
            unchanged: 0,
            skipped: 0,
            unknown: 0,
          },
        };
      } else {
        const account = accounts[0];
        if (!account) return;
        await firstValueFrom(adminMutation(this.api.act(account, action, notify), 'outcome'));
      }
      if (!current()) return;
      const completedDialog = !this.destroy.destroyed && sameDialog();
      if (completedDialog) this.open.set(false);
      const key =
        action === 'trash'
          ? 'admin.trash.moved'
          : action === 'restore'
            ? 'admin.trash.restored'
            : action === 'delete'
              ? 'admin.customers.deleted'
              : action === 'invite'
                ? 'admin.users.toast.reinvited'
                : action === 'reactivate'
                  ? 'admin.users.toast.reactivated'
                  : 'admin.users.toast.deactivated';
      const name = accounts[0] ? customerName(accounts[0]) : '';
      if (!bulk)
        this.toasts.show(this.text.translate(key, { name, title: name }), {
          kind: 'success',
          snackbar: true,
        });
      if (result && !completedDialog) this.report(result, changedLabelOf(action));
      if (!this.destroy.destroyed)
        this.changed.emit({ action, result: completedDialog ? result : null });
    } catch (error: unknown) {
      if (!current()) return;
      const refusal = customerFailure(error, this.showAccounts());
      if (!this.destroy.destroyed && sameDialog()) this.error.set(refusal);
      else this.say(accounts, customerName, refusal);
    } finally {
      this.busy.set(false);
    }
  }
  protected reset(): void {
    this.error.set(null);
    this.closed.emit();
  }
  protected reload(): void {
    this.open.set(false);
    this.reloaded.emit();
  }

  private async runBulk(
    revisions: readonly CustomerRevision[],
    action: CustomerAction,
    notify: boolean,
    current: () => boolean,
  ): Promise<readonly CustomerResult[]> {
    const results = await firstValueFrom(
      adminMutation(this.api.bulk(revisions, action, notify), 'outcome'),
    );
    const ids = new Set(
      results.filter(row => row.code === 'password_confirmation_required').map(row => row.id),
    );
    if (ids.size === 0 || !current()) return results;
    const confirmed = await this.confirmation.request(() => this.session.generation());
    if (!confirmed || !current()) return results;
    const retry = revisions.filter(row => ids.has(row.id));
    const retried = await firstValueFrom(
      adminMutation(this.api.bulk(retry, action, notify), 'outcome'),
    );
    return results.map(row => retried.find(updated => updated.id === row.id) ?? row);
  }
  private say(
    entries: readonly CustomerAccount[],
    name: (entry: CustomerAccount) => string,
    key: string,
  ): void {
    const who = entries.map(name).join(', ');
    this.toasts.show(who + ': ' + this.text.translate(key), { kind: 'error' });
  }
}
