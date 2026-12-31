import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { form, readonly } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { type CommentPreferences, ModuleState } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  SectionFooter,
  SectionNav,
  Skeleton,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { CommentsSettings } from '@basic/contexts/comments';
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
    CommentsSettings,
    RouterLink,
    Dialog,
    Skeleton,
    SectionNav,
    SectionFooter,
    TranslocoPipe,
  ],
  selector: 'bx-settings-content',
  styleUrl: './comments-settings-page.scss',
  templateUrl: './comments-settings-page.html',
})
export class CommentsSettingsPage {
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  protected readonly content = this.session.can('settings.content.read');
  protected readonly module = 'comments';
  protected readonly page = new SettingsPage('content', CODEC, this.content, 'comments');
  protected commentsChanged(comments: CommentPreferences): void {
    this.page.model.update(row => ({ ...row, comments }));
  }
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
              id: 'comments-settings-title',
              title: 'admin.comments.title',
              fields: ['comments'],
              endpoint: 'comments',
              root: 'comments',
            },
          ],
    );
  }
  protected readonly form = form(this.page.model, path => {
    readonly(path, () => !this.page.canWrite);
  });
  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }
}
