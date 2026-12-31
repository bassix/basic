import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ModuleState } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe } from '@jsverse/transloco';

/** Customer preferences stay on Website; the only activation action is in Modules. */
@Component({
  selector: 'bx-customer-module-switch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  templateUrl: './customer-module-switch.html',
  styleUrl: './customer-module-switch.scss',
})
export class CustomerModuleSwitch {
  protected readonly modules = inject(ModuleState);
  protected readonly session = inject(AdminSession);
}
