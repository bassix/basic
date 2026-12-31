import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ModuleState } from '@basic/api';
import { Alert } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe } from '@jsverse/transloco';

/** Retained customer records stay available for staff data-protection duties. */
@Component({
  selector: 'bx-customer-module-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, RouterLink, TranslocoPipe],
  styleUrl: './customer-module-notice.scss',
  template: `@if (!modules.active(module())) {
    <bx-alert tone="info"
      [heading]="'admin.unavailable.admin' | transloco: { name: ('admin.moduleNames.' + module() | transloco) }">
      <p>{{ text() | transloco }}</p>
      @if (session.can('modules.read')) {
        <a class="settings-link" routerLink="/modules" [fragment]="'m-' + module()">{{
          'admin.modules.activationInModules' | transloco
        }}</a>
      }
    </bx-alert>
  }`,
})
export class CustomerModuleNotice {
  public readonly module = input('customers');
  /** What stays possible while the module is off. */
  public readonly text = input('admin.customers.moduleOff');
  protected readonly modules = inject(ModuleState);
  protected readonly session = inject(AdminSession);
}
