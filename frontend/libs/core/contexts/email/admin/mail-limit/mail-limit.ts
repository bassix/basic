import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import {
  FormField,
  form,
  maxError,
  pattern,
  readonly,
  required,
  validate,
} from '@angular/forms/signals';
import { BUDGET_MAX } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  SectionFooter,
  type SettingsSection,
  Skeleton,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { CODEC, POSITIVE } from '../../../../features/admin-settings/security-codec';
import { SettingsPage } from '../../../../features/admin-settings/settings-page';

/** The section Sending limit of E-mail › Settings. The value stays in the security settings, with their rights. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminSaveRecovery,
    Alert,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    SectionFooter,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-mail-limit',
  styleUrl: './mail-limit.scss',
  templateUrl: './mail-limit.html',
})
export class MailLimit {
  protected readonly page = new SettingsPage('security', CODEC, true, 'form-protection');
  protected readonly form = form(this.page.model, ({ antispam }) => {
    const limit = antispam.budgets.mailsPerHour;
    readonly(limit, () => !this.page.canWrite);
    required(limit);
    pattern(limit, POSITIVE);
    validate(limit, ({ value }) =>
      Number(value()) > BUDGET_MAX ? maxError(BUDGET_MAX) : undefined,
    );
  });
  protected readonly limit = this.form.antispam.budgets.mailsPerHour;

  public readonly dirty = this.page.dirty;
  public readonly sections = computed((): SettingsSection[] =>
    this.page
      .sections()
      .map(section => ({ ...section, group: this.page.t('admin.communication.limit') })),
  );

  constructor() {
    this.page.configure([
      {
        id: 'mail-limit',
        title: 'admin.communication.limitTitle',
        fields: ['antispam.budgets.mailsPerHour'],
        endpoint: 'form-protection',
        root: 'antispam.budgets.mailsPerHour',
      },
    ]);
  }

  public shortcut(event: KeyboardEvent): void {
    this.page.shortcut(event, this.form);
  }

  public unload(event: BeforeUnloadEvent): void {
    this.page.unload(event);
  }

  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }
}
