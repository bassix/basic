import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Button, ErrorState, Skeleton } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { CustomerModelState } from '../customer-model';
import { RegistrationList } from '../registration-list/registration-list';

/** The registrations of the person model. An installation with the accounts of today has them in its customer list. */
@Component({
  selector: 'bx-registrations-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ErrorState, RegistrationList, Skeleton, TranslocoPipe],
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
    } @else if (model.accounts()) {
      <bx-registration-list />
    } @else {
      <bx-skeleton [lines]="6" />
    }
  `,
  styleUrl: './registrations-page.scss',
})
export class RegistrationsPage {
  protected readonly model = inject(CustomerModelState);

  constructor() {
    const router = inject(Router);
    effect(() => {
      if (this.model.value() !== null && !this.model.accounts())
        void router.navigateByUrl('/customers', { replaceUrl: true });
    });
  }
}
