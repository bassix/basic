import {
  computed,
  Directive,
  effect,
  inject,
  input,
  TemplateRef,
  ViewContainerRef,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ModuleState } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PeopleApi, type RecordCustomerName, type RecordKind } from '@basic/contexts/customers/api';

import { CustomerModelState } from './customer-model';
import { areaOpen } from './record-areas';

interface RecordCustomerContext {
  readonly $implicit: RecordCustomerName;
}

/**
 * Renders its template only when there is a customer with the e-mail address of a record, the viewer may read
 * customers and the area of the record is open to them, each as it is at this moment:
 * `<div *bxRecordCustomer="'comment'; id: row.id; let customer">`. Without that nothing is rendered, not even the
 * frame of a fact.
 */
@Directive({ selector: '[bxRecordCustomer]' })
export class RecordCustomer {
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly model = inject(CustomerModelState);
  private readonly template = inject<TemplateRef<RecordCustomerContext>>(TemplateRef);
  private readonly container = inject(ViewContainerRef);
  public readonly bxRecordCustomer = input.required<RecordKind>();
  public readonly bxRecordCustomerId = input.required<string>();
  /** Only the person model knows customers by their address. */
  private readonly asked = computed(
    () =>
      areaOpen(this.bxRecordCustomer(), this.session, this.modules) &&
      this.session.can('customers.read') &&
      this.modules.active('customers') &&
      this.model.value() === 'person'
        ? {
            kind: this.bxRecordCustomer(),
            id: this.bxRecordCustomerId(),
            generation: this.session.generation(),
          }
        : undefined,
    { equal: (a, b) => a?.kind === b?.kind && a?.id === b?.id && a?.generation === b?.generation },
  );
  private readonly found = rxResource({
    params: () => this.asked(),
    stream: ({ params }) => this.api.customerFor(params.kind, params.id),
  });

  public static ngTemplateContextGuard(
    _directive: RecordCustomer,
    _context: unknown,
  ): _context is RecordCustomerContext {
    return true;
  }

  constructor() {
    effect(() => {
      const customer =
        this.asked() !== undefined && this.found.hasValue() ? this.found.value() : null;
      this.container.clear();
      if (customer) {
        this.container.createEmbeddedView(this.template, { $implicit: customer });
      }
    });
  }
}
