import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { disabled, FormField, form, readonly } from '@angular/forms/signals';
import { ModuleState } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  RadioGroup,
  SectionFooter,
  SectionNav,
  Skeleton,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe } from '@jsverse/transloco';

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
    Dialog,
    FormField,
    Skeleton,
    SectionNav,
    SectionFooter,
    RadioGroup,
    TranslocoPipe,
  ],
  selector: 'bx-settings-content',
  styleUrl: './blog-settings.scss',
  templateUrl: './blog-settings.html',
})
export class BlogSettings {
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  protected readonly content = this.session.can('settings.content.read');
  protected readonly module = 'blog';
  protected readonly page = new SettingsPage(
    'content',
    { ...CODEC, toRecord: draft => ({ ...CODEC.toRecord(draft), blog: draft.blog }) },
    this.content,
    'blog',
  );
  protected readonly views = computed(() =>
    ['grid', 'list'].map(value => ({ value, label: this.page.t('admin.moduleSettings.' + value) })),
  );
  protected readonly sections = computed(() => [...this.page.sections()]);
  protected shortcut(event: KeyboardEvent): void {
    this.page.shortcut(event, this.form);
  }
  constructor() {
    this.page.configure(
      !this.content
        ? []
        : [
            {
              id: 'settings-blog',
              title: 'admin.moduleSettings.view',
              fields: ['blog'],
              root: 'blog',
              endpoint: 'blog',
            },
          ],
    );
  }
  protected readonly form = form(this.page.model, path => {
    readonly(path, () => !this.page.canWrite);
    disabled(path.blog, () => !this.page.canWrite);
  });
  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }
}
