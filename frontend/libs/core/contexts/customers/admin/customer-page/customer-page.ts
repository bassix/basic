import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Button, ErrorState, Skeleton } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { CustomerDetail } from '../customer-detail/customer-detail';
import { CustomerModelState } from '../customer-model';
import { PersonDetail } from '../person-detail/person-detail';

/** One customer, in the model the installation serves; the leave question goes to the form that is shown. */
@Component({
  selector: 'bx-customer-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, CustomerDetail, PersonDetail, ErrorState, Skeleton, TranslocoPipe],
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
          @if (!model.accounts() && query().get('owner') !== 'record') {
            <bx-customer-detail />
          } @else {
            <bx-person-detail />
          }
        }
        @case ('account') {
          <bx-customer-detail />
        }
        @default {
          <bx-skeleton [lines]="6" />
        }
      }
    }
  `,
  styleUrl: './customer-page.scss',
})
export class CustomerPage {
  // Unmarked links from before issue 2905 still belong to the installation's original directory.
  private readonly route = inject(ActivatedRoute);
  protected readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly model = inject(CustomerModelState);
  private readonly account = viewChild(CustomerDetail);
  private readonly person = viewChild(PersonDetail);

  public canLeave(): boolean | Promise<boolean> {
    return (this.account() ?? this.person())?.canLeave() ?? true;
  }
}
