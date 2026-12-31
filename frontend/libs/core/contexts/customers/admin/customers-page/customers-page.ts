import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import { Button, ErrorState, Skeleton } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { CustomerList } from '../customer-list/customer-list';
import { CustomerModelState } from '../customer-model';
import { PersonList } from '../person-list/person-list';

/** The Customers list of the installation: the accounts of today, or the customers of the person model. */
@Component({
  selector: 'bx-customers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, CustomerList, PersonList, ErrorState, Skeleton, TranslocoPipe],
  template: `
    @if (model.failed()) {
      <bx-error-state
        [problem]="{
          title: ('admin.customers.loadTitle' | transloco),
          detail: ('admin.customers.loadText' | transloco),
        }"
        [level]="2"
        ><bx-button actions variant="secondary" (click)="model.retry()">{{
          'admin.users.retry' | transloco
        }}</bx-button></bx-error-state
      >
    } @else {
      @switch (model.value()) {
        @case ('person') {
          <bx-person-list />
        }
        @case ('account') {
          <bx-customer-list />
        }
        @default {
          <bx-skeleton [lines]="6" />
        }
      }
    }
  `,
  styleUrl: './customers-page.scss',
})
export class CustomersPage {
  protected readonly model = inject(CustomerModelState);
  private readonly accounts = viewChild(CustomerList);
  private readonly people = viewChild(PersonList);

  public canLeave(): boolean | Promise<boolean> {
    return (this.accounts() ?? this.people())?.canLeave() ?? true;
  }
}
