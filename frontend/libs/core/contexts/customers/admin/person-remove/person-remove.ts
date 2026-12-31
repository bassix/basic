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
  viewChild,
} from '@angular/core';
import { Alert, Button, Dialog, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import { PeopleApi, type PersonCustomer } from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { personFailure, personName, personOutdated } from '../person-data';
import { PersonMentions } from '../person-mentions/person-mentions';

/**
 * Staff remove the contact person of a company with everything kept about them (plan 31, R-31-128). The company, its
 * contact details and addresses stay. The question says where the name goes and which texts still have it afterwards.
 */
@Component({
  selector: 'bx-person-remove',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Dialog, PersonMentions, TranslocoPipe],
  templateUrl: './person-remove.html',
})
export class PersonRemove {
  public readonly accounts = input(false);
  public readonly open = model(false);
  public readonly person = input.required<PersonCustomer>();
  public readonly removed = output<void>();
  public readonly reloaded = output<void>();
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly outdated = signal(false);
  private readonly mentions = viewChild(PersonMentions);
  /** Nobody confirms before the person and the places are on the screen. */
  protected readonly ready = computed(() => {
    const mentions = this.mentions();
    return !!mentions && !mentions.loading() && mentions.shown() !== null && !mentions.turned();
  });
  /** The only person of a private customer goes with the customer, not alone. */
  protected readonly turned = computed(() => this.mentions()?.turned() ?? false);
  protected readonly shown = computed(() => this.mentions()?.shown() ?? this.person());
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);

  protected name(customer: PersonCustomer): string {
    return personName({ mainPerson: customer.mainPerson });
  }
  protected async run(): Promise<void> {
    const customer = this.shown();
    const contact = customer.mainPerson;
    if (this.busy() || !this.ready() || !contact || !this.session.can('customers.delete')) return;
    const generation = this.session.generation();
    const done = this.mentions()?.complete() ? 'removedAll' : 'removed';
    const sameDialog = (): boolean =>
      !this.destroy.destroyed && this.open() && this.person().id === customer.id;
    this.busy.set(true);
    this.error.set(null);
    this.outdated.set(false);
    try {
      await firstValueFrom(adminMutation(this.api.removePerson(customer, contact.id), 'outcome'));
      if (generation !== this.session.generation()) return;
      if (sameDialog()) this.open.set(false);
      this.toasts.show(
        this.text.translate<string>(`admin.people.contactPerson.${done}`, {
          name: this.name(customer),
        }),
        { kind: 'success' },
      );
      if (!this.destroy.destroyed) this.removed.emit();
    } catch (error: unknown) {
      if (generation !== this.session.generation()) return;
      const failure = personFailure(error);
      if (!sameDialog()) {
        this.toasts.show(
          this.text.translate<string>('admin.people.failedFor', {
            name: this.name(customer),
            reason: this.text.translate<string>(failure),
          }),
          {
            kind: 'error',
          },
        );
        return;
      }
      this.error.set(failure);
      this.outdated.set(personOutdated(error));
      focusResult(this.host, this.destroy, '[role="alert"]');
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
}
