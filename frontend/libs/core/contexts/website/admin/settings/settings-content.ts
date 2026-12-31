import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { disabled, FormField, form, maxLength, readonly } from '@angular/forms/signals';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormFieldWrapper,
  SectionFooter,
  SectionNav,
  Skeleton,
  Switch,
  Textarea,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { KNOWN_LOCALES, LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminHint } from '../../../../features/admin-layout/admin-hint';
import { CODEC } from '../../../../features/admin-settings/content-codec';
import { SettingsPage } from '../../../../features/admin-settings/settings-page';
import { AdminLegal } from '../legal';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(window:beforeunload)': 'page.unload($event)',
  },
  imports: [
    AdminHint,
    AdminSaveRecovery,
    Alert,
    Button,
    Checkbox,
    AdminLegal,
    Dialog,
    FormField,
    FormFieldWrapper,
    Skeleton,
    Textarea,
    SectionNav,
    SectionFooter,
    Switch,
    TranslocoPipe,
  ],
  selector: 'bx-settings-content',
  styleUrl: '../../../../features/admin-settings/settings-form.scss',
  templateUrl: './settings-content.html',
})
export class SettingsContent {
  protected readonly session = inject(AdminSession);

  protected readonly content = this.session.can('settings.content.read');
  protected readonly page = new SettingsPage('content', CODEC, this.content, 'legal');
  protected readonly names = LANGUAGE_NAMES;
  /** The hint below a terms switch that cannot be turned on (one that is stored on can always be turned off). */
  protected readonly termsMissing = computed(() => {
    const { termsAvailable, termsStored } = this.page.model();

    return this.page.state() === 'ready' && !termsAvailable && !termsStored;
  });
  protected readonly sections = computed(() => [
    ...(this.session.can('legal.read')
      ? [{ id: 'settings-documents', title: this.page.t('admin.nav.legal'), changes: 0 }]
      : []),
    ...this.page.sections(),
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
              id: 'settings-legal',
              title: 'admin.settings.content.legal',
              fields: ['legal.terms', 'legal.showTemplateNotice'],
              metadata: ['termsStored', 'termsAvailable'],
              endpoint: 'legal',
              root: 'legal',
            },
            {
              id: 'settings-cookie-notice',
              title: 'consent.title',
              fields: ['cookieNotice'],
              endpoint: 'legal',
              root: 'cookieNotice',
            },
          ],
    );
  }
  protected readonly form = form(this.page.model, path => {
    readonly(path, () => !this.page.canWrite);
    disabled(path.cookieNotice.enabled, () => !this.page.canWrite);
    for (const locale of KNOWN_LOCALES) {
      maxLength(path.cookieNotice.texts[locale], 400);
    }
    disabled(path.legal.terms, () => {
      const { termsAvailable, termsStored } = this.page.model();

      return !this.page.canWrite || (!termsAvailable && !termsStored);
    });
    disabled(path.legal.showTemplateNotice, () => !this.page.canWrite);
  });
  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }
}
