import { ChangeDetectionStrategy, Component, computed, inject, viewChild } from '@angular/core';
import { SectionNav } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe } from '@jsverse/transloco';

import { ModuleSettingsHeader } from '../../../../features/admin-settings/module-settings-header/module-settings-header';
import { AdminMailAccount } from '../mail-account';
import { MailLimit } from '../mail-limit/mail-limit';

/** E-mail › Settings: each part loads and saves on its own; the page holds the navigation and the leave guard. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(window:beforeunload)': 'unload($event)',
  },
  imports: [AdminMailAccount, MailLimit, ModuleSettingsHeader, SectionNav, TranslocoPipe],
  selector: 'bx-email-settings',
  styleUrl: './email-settings.scss',
  templateUrl: './email-settings.html',
})
export class EmailSettingsPage {
  private readonly session = inject(AdminSession);
  protected readonly readsAccount = this.session.can('mail.accounts.read');
  protected readonly readsLimit = this.session.can('settings.security.read');
  private readonly account = viewChild(AdminMailAccount);
  private readonly limit = viewChild(MailLimit);

  /** Empty until the account has its height, so that a link with an anchor ends at its section. */
  protected readonly sections = computed(() => {
    const account = this.account();
    if (this.readsAccount && (account?.state() ?? 'loading') === 'loading') return [];
    return [
      ...(account?.state() === 'ready' ? account.sections() : []),
      ...(this.limit()?.sections() ?? []),
    ];
  });

  protected shortcut(event: KeyboardEvent): void {
    const [account, limit] = [this.account(), this.limit()];
    const inLimit = (event.target as HTMLElement | null)?.closest?.('bx-mail-limit');
    if (limit?.dirty() && (inLimit || !account?.dirty())) limit.shortcut(event);
    else (account ?? limit)?.shortcut(event);
  }

  protected unload(event: BeforeUnloadEvent): void {
    this.account()?.unload(event);
    this.limit()?.unload(event);
  }

  public canLeave(): boolean | Promise<boolean> {
    const account = this.account();
    return account?.dirty() ? account.canLeave() : (this.limit()?.canLeave() ?? true);
  }
}
