import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  disabled,
  FormField,
  form,
  maxError,
  pattern,
  readonly,
  required,
  validate,
} from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { ModuleState, RETENTION_DAYS_MAX, type SecuritySettings } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  SectionFooter,
  SectionNav,
  Skeleton,
  Switch,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { usagePrivacyText } from '@basic/contexts/statistics';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoPipe } from '@jsverse/transloco';

import { ModuleSettingsHeader } from '../../../../features/admin-settings/module-settings-header/module-settings-header';
import {
  CODEC,
  POSITIVE,
  type SecurityDraft,
} from '../../../../features/admin-settings/security-codec';
import { SettingsPage } from '../../../../features/admin-settings/settings-page';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(window:beforeunload)': 'page.unload($event)',
  },
  imports: [
    ModuleSettingsHeader,
    RouterLink,
    AdminSaveRecovery,
    Alert,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    Skeleton,
    Switch,
    SectionNav,
    SectionFooter,
    TranslocoPipe,
  ],
  selector: 'bx-settings-security',
  styleUrl: './statistics-settings.scss',
  templateUrl: './statistics-settings.html',
})
export class StatisticsSettingsPage {
  private readonly language = inject(AdminLanguage);
  private readonly privacySwitch = viewChild<Switch>('privacySwitch');
  protected readonly session = inject(AdminSession);
  protected readonly page = new SettingsPage('security', CODEC, true, 'statistics');
  protected readonly usageCloseGuard = (): boolean => !this.page.saving();
  protected readonly pendingPrivacy = signal<boolean | null>(null);
  protected readonly confirming = signal<'privacy' | null>(null);
  protected readonly privacyText = computed(() => {
    const model = this.page.model();
    return usagePrivacyText(model.usagePrivacy.templates[this.language.locale()] ?? '');
  });
  protected readonly form = form(this.page.model, path => {
    disabled(path.usage.retentionDays, () => this.page.saving());
    required(path.usage.retentionDays);
    pattern(path.usage.retentionDays, POSITIVE);
    validate(path.usage.retentionDays, ({ value }) =>
      Number(value()) > RETENTION_DAYS_MAX ? maxError(RETENTION_DAYS_MAX) : undefined,
    );
    readonly(path, () => !this.page.canWrite);
  });

  protected readonly modules = inject(ModuleState);
  protected readonly sections = this.page.sections;
  protected shortcut(event: KeyboardEvent): void {
    this.page.shortcut(event, this.form);
  }
  constructor() {
    this.page.configure([
      {
        id: 'settings-usage',
        title: 'admin.settings.security.usage.title',
        fields: ['usage'],
        metadata: ['usagePrivacy'],
        endpoint: 'statistics',
        root: 'usage',
      },
    ]);
  }
  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }

  protected togglePrivacy(respectPrivacySignals: boolean): void {
    this.pendingPrivacy.set(respectPrivacySignals);
    if (!respectPrivacySignals) this.confirming.set('privacy');
    else
      void this.saveUsage({ respectPrivacySignals }).then(saved => {
        if (saved) this.pendingPrivacy.set(null);
      });
  }

  protected cancelUsage(): void {
    this.pendingPrivacy.set(null);
    this.confirming.set(null);
  }

  protected async confirmUsage(): Promise<void> {
    const kind = this.confirming();
    if (kind === null) return;
    const saved = await this.saveUsage(
      { respectPrivacySignals: false },
      { confirmPrivacySignals: true },
    );
    if (saved) this.cancelUsage();
  }

  protected restoreSwitchFocus(): void {
    this.privacySwitch()?.focus();
  }

  private async saveUsage(
    change: Partial<SecurityDraft['usage']>,
    acknowledgement: Partial<SecuritySettings> = {},
  ): Promise<boolean> {
    const usage = { ...this.page.model().usage, ...change };
    const retentionDays = this.page.storedSection('usage')?.retentionDays ?? 400;
    const stored = await this.page.saveSection(
      'usage',
      { ...usage, retentionDays },
      acknowledgement,
      {
        retry: async () => {
          if (await this.saveUsage(change, acknowledgement)) this.cancelUsage();
        },
        reload: () => {
          this.cancelUsage();
          this.page.load();
        },
      },
    );
    if (stored) this.form.usage.retentionDays().value.set(usage.retentionDays);
    if (stored?.usagePrivacy !== undefined) {
      const usagePrivacy = stored.usagePrivacy;
      this.page.model.update(model => ({ ...model, usagePrivacy }));
    }
    return stored !== null;
  }
}
