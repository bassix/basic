import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { disabled, FormField, form, readonly } from '@angular/forms/signals';
import { ModuleState } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormFieldWrapper,
  RadioGroup,
  type RadioOption,
  SectionFooter,
  SectionNav,
  Skeleton,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { CustomerModuleSwitch } from '@basic/contexts/customers';
import { TranslocoPipe } from '@jsverse/transloco';

import { CODEC } from '../../../../features/admin-settings/identity-codec';
import { ModuleSettingsHeader } from '../../../../features/admin-settings/module-settings-header/module-settings-header';
import { SettingsPage } from '../../../../features/admin-settings/settings-page';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(window:beforeunload)': 'page.unload($event)',
  },
  imports: [
    ModuleSettingsHeader,
    AdminSaveRecovery,
    Alert,
    Button,
    Checkbox,
    CustomerModuleSwitch,
    Dialog,
    FormField,
    FormFieldWrapper,
    RadioGroup,
    Skeleton,
    SectionNav,
    SectionFooter,
    TranslocoPipe,
  ],
  selector: 'bx-settings-identity',
  styleUrl: './customers-settings.scss',
  templateUrl: './customers-settings.html',
})
export class CustomersSettingsPage {
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  protected readonly registrationOptions = computed((): RadioOption[] =>
    ['open', 'invitation', 'off'].map(value => ({
      value,
      label: this.page.t('admin.settings.identity.customers.' + value),
    })),
  );
  protected readonly identity = this.session.can('settings.identity.read');
  protected readonly page = new SettingsPage(
    'identity',
    {
      ...CODEC,
      toRecord: draft => ({
        ...CODEC.toRecord(draft),
        registration: draft.registration,
      }),
    },
    this.identity,
    'customers',
  );
  protected readonly form = form(this.page.model, path => {
    readonly(path, () => !this.page.canWrite);
    disabled(path.accountHeaderLink, () => !this.page.canWrite);
    disabled(path.registration, () => !this.page.canWrite);
  });
  protected readonly sections = this.page.sections;
  protected shortcut(event: KeyboardEvent): void {
    this.page.shortcut(event, this.form);
  }
  constructor() {
    this.page.configure(
      !this.identity
        ? []
        : [
            {
              id: 'settings-customers',
              title: this.modules.active('customer_account')
                ? 'admin.settings.identity.customers.title'
                : 'admin.moduleNames.customers',
              fields: ['accountHeaderLink', 'registration'],
              endpoint: 'customers',
              root: 'registration',
            },
          ],
    );
  }
  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }
}
