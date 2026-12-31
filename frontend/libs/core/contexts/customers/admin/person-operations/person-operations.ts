import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { ModuleState, toApiError } from '@basic/api';
import { TIMEZONE_READER, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AccountConfirm, focusResult } from '@basic/contexts/accounts/forms';
import {
  PeopleApi,
  CustomersApi,
  type PersonAction,
  type PersonCustomer,
  type PersonResult,
} from '@basic/contexts/customers/api';
import { type AdminListResult } from '@basic/features/admin-layout';
import { changedLabelOf } from '@basic/features/admin-layout/admin-list-result.pipe';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { listResultToast } from '../../../../features/admin-layout/list-result-toast';
import {
  accountHolder,
  accountTarget,
  directoryId,
  nextInvitation,
  PERSON_ACTIONS,
  personActionDisabled,
  personFailure,
  personMailRecent,
  personName,
  personOutdated,
  personRefusal,
  personSkipped,
  personWait,
} from '../person-data';

export interface PersonOperationOutcome {
  action: PersonAction;
  result: AdminListResult | null;
}

const DONE: Readonly<Record<PersonAction, string>> = {
  trash: 'admin.trash.moved',
  restore: 'admin.trash.restored',
  delete: 'admin.customers.deleted',
  deactivate: 'admin.users.toast.deactivated',
  reactivate: 'admin.users.toast.reactivated',
  invite: 'admin.users.toast.reinvited',
};

/**
 * Trash, restore and deletion of customers and what staff do with their accounts; the confirmed revisions are captured,
 * late replies change nothing.
 */
@Component({
  selector: 'bx-person-operations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountConfirm],
  templateUrl: './person-operations.html',
})
export class PersonOperations {
  public readonly open = model(false);
  public readonly people = input.required<readonly PersonCustomer[]>();
  public readonly action = input.required<PersonAction>();
  public readonly accounts = input(false);
  protected readonly legacy = computed(() => this.people().every(row => row.owner === 'legacy'));
  private readonly legacyApi = inject(CustomersApi);
  public readonly bulk = input(false);
  public readonly changed = output<PersonOperationOutcome>();
  public readonly reloaded = output<void>();
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The refusal says that the customer changed or is gone: the dialog offers to read again, not to repeat. */
  protected readonly outdated = signal(false);
  /** How long a mail refused for now has to wait. */
  protected readonly wait = signal('');
  private readonly timeZone = inject(TIMEZONE_READER);
  protected readonly time = signal('');
  protected readonly first = computed(() => this.people()[0]);
  protected readonly company = computed(() => this.first()?.kind === 'company');
  protected readonly companyText = computed(() => {
    if (!this.company() || !this.accounts()) return null;
    const contact = this.first()?.mainPerson;
    switch (this.action()) {
      case 'trash':
        return contact ? 'admin.people.trash.company' : 'admin.people.trash.companyAlone';
      case 'restore':
        return contact ? 'admin.people.restore.company' : 'admin.people.restore.companyAlone';
      case 'delete':
        return contact ? 'admin.people.delete.company' : 'admin.people.delete.companyAlone';
      default:
        return null;
    }
  });
  protected readonly accountTitle = computed(() => {
    const action = this.action();
    return this.company() && (action === 'deactivate' || action === 'reactivate')
      ? 'admin.people.' + action + '.title'
      : null;
  });
  protected readonly firstName = computed(() => {
    const first = this.first();
    if (!first) return '';
    return this.accountTitle() ? accountHolder(first) : personName(first);
  });
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly report = listResultToast();

  protected async run(notify: boolean): Promise<void> {
    if (this.busy() || !this.session.can(PERSON_ACTIONS[this.action()])) return;
    if (personActionDisabled(this.action(), this.modules.active('customers'))) return;
    const people = this.people();
    const action = this.action();
    const bulk = this.bulk();
    const account = this.accountTitle() !== null && !bulk;
    const label = account ? accountHolder : personName;
    const done = account ? 'admin.people.' + action + '.done' : DONE[action];
    const generation = this.session.generation();
    // The page or the question may be gone when the answer comes; the person still hears what happened.
    const current = (): boolean => generation === this.session.generation();
    const sameDialog = (): boolean =>
      this.open() && this.people() === people && this.action() === action;
    this.busy.set(true);
    this.reset();
    try {
      let result: AdminListResult | null = null;
      if (bulk) {
        result = await this.runBulk(people, action, notify);
      } else {
        const person = people[0];
        if (!person) return;
        await firstValueFrom(
          adminMutation<unknown>(
            this.legacy()
              ? this.legacyApi.act({ id: person.id, version: person.version }, action, notify)
              : this.api.act(accountTarget(person), action, notify),
            'outcome',
          ),
        );
      }
      if (!current()) return;
      const completedDialog = !this.destroy.destroyed && sameDialog();
      if (completedDialog) this.open.set(false);
      const name = people[0] ? label(people[0]) : '';
      if (!bulk)
        this.toasts.show(this.text.translate(done, { name, title: name }), {
          kind: 'success',
          snackbar: true,
        });
      if (result && !completedDialog) this.report(result, changedLabelOf(action));
      if (!this.destroy.destroyed)
        this.changed.emit({ action, result: completedDialog ? result : null });
    } catch (error: unknown) {
      if (!current()) return;
      const failure = toApiError(error);
      const recent = personMailRecent(failure);
      const key = recent ? 'admin.people.recent.' + action : personFailure(error);
      const wait = recent ? this.waiting(failure.retryAfter) : '';
      const time =
        recent && action === 'invite'
          ? nextInvitation(failure.retryAfter, this.text.getActiveLang(), this.timeZone())
          : '';
      if (this.destroy.destroyed || !sameDialog())
        return this.say(people, label, this.text.translate(key, { wait, time }));
      this.time.set(time);
      this.wait.set(wait);
      this.error.set(key);
      this.outdated.set(personOutdated(error));
      // AccountConfirm focuses Reload when it replaces the action.
      if (!this.outdated()) focusResult(this.host, this.destroy, '[role="alert"]');
    } finally {
      this.busy.set(false);
    }
  }
  protected reset(): void {
    this.error.set(null);
    this.outdated.set(false);
  }
  protected reload(): void {
    this.open.set(false);
    this.reloaded.emit();
  }

  private waiting(seconds: number | undefined): string {
    return personWait(seconds, this.text.getActiveLang());
  }
  private async runBulk(
    people: readonly PersonCustomer[],
    action: PersonAction,
    notify: boolean,
  ): Promise<AdminListResult> {
    // The two directories can use the same id. Match replies within their source before combining them.
    const groups = [
      { api: this.legacyApi, group: people.filter(row => row.owner === 'legacy') },
      { api: this.api, group: people.filter(row => row.owner !== 'legacy') },
    ].filter(({ group }) => group.length > 0);
    const batches = await Promise.all(
      groups.map(async ({ api, group }): Promise<AdminListResult['rows']> => {
        const revisions = group.map(({ id, version }) => ({ id, version }));
        try {
          const results = await firstValueFrom(
            adminMutation<readonly PersonResult[]>(api.bulk(revisions, action, notify), 'outcome'),
          );
          return this.resultRows(group, results);
        } catch (error: unknown) {
          // A single request can use the dialog's normal recovery. Never retry a completed batch.
          if (groups.length === 1) throw error;
          return group.map(person => ({
            id: directoryId(person),
            label: personName(person),
            outcome: outcomeUnknown(error) ? 'unknown' : 'failed',
            detail: this.text.translate<string>('admin.people.failedFor', {
              name: personName(person),
              reason: this.text.translate<string>(personFailure(error)),
            }),
          }));
        }
      }),
    );
    const rows = batches.flat();
    return {
      rows,
      counts: {
        changed: rows.filter(row => row.outcome === 'changed').length,
        failed: rows.filter(row => row.outcome === 'failed').length,
        unchanged: 0,
        skipped: rows.filter(row => row.outcome === 'skipped').length,
        unknown: rows.filter(row => row.outcome === 'unknown').length,
      },
    };
  }
  private resultRows(
    people: readonly PersonCustomer[],
    results: readonly PersonResult[],
  ): AdminListResult['rows'] {
    return people.map(person => {
      const row = results.find(row => row.id === person.id);
      const name = personName(person);
      return {
        id: directoryId(person),
        label: name,
        outcome:
          row?.status === 'ok' ? 'changed' : row?.status === 'skipped' ? 'skipped' : 'failed',
        ...(row?.status === 'ok'
          ? {}
          : {
              detail: this.text.translate<string>('admin.people.failedFor', {
                name: name,
                reason: this.text.translate<string>(
                  row?.status === 'skipped' ? personSkipped(row.code) : personRefusal(row?.code),
                  { wait: this.waiting(row?.retryAfter) },
                ),
              }),
            }),
      };
    });
  }
  private say(
    entries: readonly PersonCustomer[],
    name: (entry: PersonCustomer) => string,
    what: string,
  ): void {
    const who = entries.map(name).join(', ');
    this.toasts.show(
      this.text.translate<string>('admin.people.failedFor', {
        name: who,
        reason: what,
      }),
      { kind: 'error' },
    );
  }
}
