import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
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
import {
  MailPreviewsApi,
  type MailPreview as MailTemplatePreview,
  ModuleState,
  RETENTION_DAYS_MAX,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormFieldWrapper,
  Input,
  MailPreview,
  SectionFooter,
  SectionNav,
  Skeleton,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { isKnownLocale, KNOWN_LOCALES, LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { CODEC } from '../../../../features/admin-settings/content-codec';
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
    RouterLink,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    Skeleton,
    SectionNav,
    SectionFooter,
    MailPreview,
    TranslocoPipe,
  ],
  selector: 'bx-settings-content',
  styleUrl: './contact-settings.scss',
  templateUrl: './contact-settings.html',
})
export class ContactSettingsPage {
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  protected readonly content = this.session.can('settings.content.read');
  protected readonly module = 'contact';
  protected readonly page = new SettingsPage('content', CODEC, this.content, 'contact');
  private readonly previewsApi = inject(MailPreviewsApi);
  protected readonly locales = KNOWN_LOCALES;
  protected readonly languageNames = LANGUAGE_NAMES;
  protected readonly previewTemplate = signal('contact-confirmation');
  protected readonly previewLocale = signal<(typeof KNOWN_LOCALES)[number]>('en');
  protected readonly templatePreview = signal<MailTemplatePreview | null>(null);
  protected readonly templatePreviewBusy = signal(false);
  protected readonly templatePreviewError = signal(false);
  protected async showTemplatePreview(): Promise<void> {
    if (this.templatePreviewBusy()) return;
    this.templatePreviewBusy.set(true);
    this.templatePreviewError.set(false);
    this.templatePreview.set(null);
    try {
      this.templatePreview.set(
        await firstValueFrom(this.previewsApi.get(this.previewTemplate(), this.previewLocale())),
      );
    } catch {
      this.templatePreviewError.set(true);
    } finally {
      this.templatePreviewBusy.set(false);
    }
  }
  protected choosePreviewTemplate(event: Event): void {
    this.previewTemplate.set((event.target as HTMLSelectElement).value);
    this.templatePreview.set(null);
  }
  protected choosePreviewLocale(event: Event): void {
    const locale = (event.target as HTMLSelectElement).value;
    if (isKnownLocale(locale)) {
      this.previewLocale.set(locale);
      this.templatePreview.set(null);
    }
  }

  protected readonly sections = computed(() => [
    ...this.page.sections(),
    { id: 'mail-policy-preview', title: this.page.t('mail.policyPreview'), changes: 0 },
  ]);
  protected shortcut(event: KeyboardEvent): void {
    this.page.shortcut(event, this.form);
  }
  constructor() {
    this.page.configure(
      !this.content
        ? []
        : [
            {
              id: 'settings-contact',
              title: 'admin.moduleSettings.notifications',
              fields: ['contact'],
              endpoint: 'contact',
              root: 'contact',
            },
            {
              id: 'settings-retention',
              title: 'admin.settings.content.retentionDays',
              fields: ['legal.retentionDays'],
              endpoint: 'contact',
              root: 'legal.retentionDays',
            },
          ],
    );
  }
  protected readonly form = form(this.page.model, path => {
    readonly(path, () => !this.page.canWrite);
    disabled(path.contact, () => !this.page.canWrite);
    required(path.legal.retentionDays);
    pattern(path.legal.retentionDays, /^[1-9][0-9]*$/);
    validate(path.legal.retentionDays, ({ value }) =>
      Number(value()) > RETENTION_DAYS_MAX ? maxError(RETENTION_DAYS_MAX) : undefined,
    );
  });
  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }
}
