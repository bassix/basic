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
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { Alert, Button, Checkbox, Dialog, FormFieldWrapper, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import { PeopleApi, type PersonCustomer } from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { contactLine } from '../person-contacts/contact-labels';
import { accountTarget, personFailure, personName, personOutdated } from '../person-data';

interface Hidden {
  readonly label: string;
  readonly value: string;
}

/**
 * Staff invite a customer they have entered to an account (plan 31, R-31-44, R-31-73). What the customer has not seen
 * yet stands beside a box nobody has ticked. The customer captured at the click is the one that is sent. When the
 * dialog is gone by the time the answer comes, a toast says what became of it; another staff member hears nothing.
 */
@Component({
  selector: 'bx-person-invite',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Checkbox, Dialog, FormFieldWrapper, TranslocoPipe],
  templateUrl: './person-invite.html',
  styleUrl: './person-invite.scss',
})
export class PersonInvite {
  public readonly open = model(false);
  public readonly person = input.required<PersonCustomer>();
  public readonly invited = output<void>();
  public readonly reloaded = output<void>();
  protected readonly share = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The customer changed, is gone, or may be invited by now: the dialog offers to read again, not to repeat. */
  protected readonly outdated = signal(false);
  protected readonly name = personName;
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);

  /** The contact details of the person share with the invitation (plan 31, 25.4). */
  private readonly contacts = rxResource({
    params: () => (this.open() ? this.person().id : undefined),
    stream: ({ params }) => this.api.contacts(params),
  });
  /** Until they are here nobody knows what the box would share, so nothing is sent. */
  protected readonly reading = computed(() => this.contacts.isLoading());
  protected readonly unread = computed(() => this.contacts.error() !== undefined);
  private readonly lang = toSignal(this.text.langChanges$);
  /** The person's contact details the box would share, each as a whole. */
  protected readonly hiddenContacts = computed(() => {
    this.lang();
    const customer = this.person();
    return (this.contacts.hasValue() ? this.contacts.value().items : [])
      .filter(
        item =>
          item.personId === customer.mainPerson?.id &&
          item.source === 'staff' &&
          item.sharedAt === null,
      )
      .map(item => ({ id: item.id, line: contactLine(this.text, item, customer) }));
  });
  /** What staff entered and the customer would not see without the box. */
  protected readonly hidden = computed<readonly Hidden[]>(() => {
    const customer = this.person();
    const person = customer.mainPerson;
    const own = (source: 'customer' | 'staff', sharedAt: string | null): boolean =>
      source === 'staff' && sharedAt === null;
    const name =
      person && own(person.profileSource, person.sharedAt)
        ? [
            { label: 'admin.people.fact.firstName', value: person.firstName },
            { label: 'admin.people.fact.lastName', value: person.lastName },
          ]
        : [];
    const company = own(customer.source, customer.sharedAt)
      ? [
          { label: 'admin.people.company.name', value: customer.companyName },
          { label: 'admin.people.company.vatId', value: customer.vatId },
        ]
      : [];
    return [...name, ...company].flatMap(({ label, value }) => (value ? [{ label, value }] : []));
  });

  protected async run(): Promise<void> {
    if (this.busy() || this.reading() || this.unread() || !this.session.can('customers.invite'))
      return;
    const person = this.person();
    const generation = this.session.generation();
    // The page or the question may be gone when the answer comes; the person still hears what happened.
    const current = (): boolean => generation === this.session.generation();
    const sameDialog = (): boolean =>
      !this.destroy.destroyed && this.open() && this.person().id === person.id;
    this.busy.set(true);
    this.error.set(null);
    this.outdated.set(false);
    try {
      await firstValueFrom(
        adminMutation(this.api.inviteExisting(accountTarget(person), this.share()), 'outcome'),
      );
      if (!current()) return;
      if (sameDialog()) this.open.set(false);
      this.toasts.show(
        this.text.translate('admin.users.toast.invited', { name: personName(person) }),
        { kind: 'success', snackbar: true },
      );
      if (!this.destroy.destroyed) this.invited.emit();
    } catch (error: unknown) {
      if (!current()) return;
      const failure = personFailure(error);
      if (!sameDialog()) {
        this.toasts.show(
          this.text.translate<string>('admin.people.failedFor', {
            name: personName(person),
            reason: this.text.translate<string>(failure),
          }),
          { kind: 'error' },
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
    this.share.set(false);
    this.error.set(null);
    this.outdated.set(false);
  }
  protected reload(): void {
    this.open.set(false);
    this.reloaded.emit();
  }
}
