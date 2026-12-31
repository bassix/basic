import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { Alert, Button, Dialog, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PeopleApi, type PersonCustomer } from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { personName, personFailure } from '../person-data';

/**
 * Staff end every session and remembered device of a customer's account. The customer captured at the click is the
 * one that is sent. While the request runs the question is locked. When the page or the question is gone as the
 * answer comes, the person still hears what happened, as a toast that names the customer; an answer for another
 * staff session says nothing.
 */
@Component({
  selector: 'bx-person-end-sessions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Dialog, TranslocoPipe],
  templateUrl: './person-end-sessions.html',
})
export class PersonEndSessions {
  public readonly open = model(false);
  public readonly person = input.required<PersonCustomer>();
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The person who is signed out: at a company the contact person, not the company. */
  protected name(customer: PersonCustomer): string {
    return personName({ mainPerson: customer.mainPerson });
  }
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly destroy = inject(DestroyRef);
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);

  protected async run(): Promise<void> {
    if (this.busy() || !this.session.can('customers.write')) return;
    const person = this.person();
    const generation = this.session.generation();
    const current = (): boolean => generation === this.session.generation();
    // By id: the same customer read anew is still the one that was asked about.
    const sameDialog = (): boolean =>
      !this.destroy.destroyed && this.open() && this.person().id === person.id;
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(
        adminMutation(this.api.endSessions(person.id, person.mainPerson?.id ?? ''), 'outcome'),
      );
      if (!current()) return;
      if (sameDialog()) this.open.set(false);
      this.toasts.show(
        this.text.translate('admin.people.endSessions.done', { name: this.name(person) }),
        { kind: 'success', snackbar: true },
      );
    } catch (error: unknown) {
      if (!current()) return;
      const refusal = personFailure(error);
      if (sameDialog()) this.error.set(refusal);
      else
        this.toasts.show(
          this.text.translate<string>('admin.people.failedFor', {
            name: this.name(person),
            reason: this.text.translate<string>(refusal),
          }),
          {
            kind: 'error',
          },
        );
    } finally {
      this.busy.set(false);
    }
  }
  protected reset(): void {
    this.error.set(null);
  }
}
