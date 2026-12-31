import { computed, Injectable, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type CustomerModel, PeopleApi } from '@basic/contexts/customers/api';

/**
 * Read directory capabilities once per staff session. A failed read offers retry and grants no account features.
 */
@Injectable({ providedIn: 'root' })
export class CustomerModelState {
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly asked = rxResource({
    // A plain number: a replaced account object with the same rights, for example after a change of the admin
    // language, is no new session and asks nothing again.
    params: () => (this.session.can('customers.read') ? this.session.generation() : undefined),
    stream: () => this.api.model(),
  });
  /** The question failed; `value()` stays `null` until `retry()` gets an answer. */
  public readonly failed = computed(
    () => this.session.can('customers.read') && this.asked.error() !== undefined,
  );
  /** `null` while the answer is on its way or after a failed question. */
  public readonly value = computed<CustomerModel | null>(() => {
    // Without the permission no list is read; the screens of today say so themselves.
    if (!this.session.can('customers.read')) return 'account';
    if (this.asked.error() !== undefined) return null;
    return this.asked.hasValue() && !this.asked.isLoading() ? this.asked.value().model : null;
  });

  public readonly accounts = computed(
    () => this.value() === 'person' && this.asked.value()?.customerArea === true,
  );

  public readonly pages = computed(
    () => this.accounts() && this.asked.value()?.customerAccountPages === true,
  );

  public readonly explainInvitations = computed(
    () =>
      !this.pages() &&
      (this.session.can('customers.invite') || this.session.can('customers.write')),
  );

  private added?: { id: string; generation: number };
  public focusOnReturn(id: string): void {
    this.added = { id, generation: this.session.generation() };
  }
  public takeFocus(): string | undefined {
    const added = this.added;
    this.added = undefined;
    return added?.generation === this.session.generation() ? added.id : undefined;
  }

  public retry(): void {
    this.asked.reload();
  }
}
