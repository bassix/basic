import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Badge, Card } from '@basic/components';
import type { Address } from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { countryNames } from '../postal';

@Component({
  selector: 'bx-customer-address',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Card, Badge, TranslocoPipe],
  templateUrl: './customer-address.html',
  styleUrl: './customer-address.scss',
})
export class CustomerAddress {
  public readonly address = input.required<Address>();
  public readonly level = input<2 | 3>(3);
  private readonly texts = inject(TranslocoService);
  private readonly lang = toSignal(this.texts.langChanges$, {
    initialValue: this.texts.getActiveLang(),
  });
  protected readonly country = computed(() => countryNames(this.lang()).of(this.address().country));
}
