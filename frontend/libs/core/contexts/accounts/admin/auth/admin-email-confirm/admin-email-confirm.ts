import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { type AdminMe } from '@basic/api';

import { EmailConfirmContent } from '../../../shared/email-confirm-content/email-confirm-content';
import { EmailConfirmFlow } from '../../../shared/email-confirm-flow';
import { AdminAuthPage } from '../admin-auth-page';
import { AdminSession } from '../admin-session';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminAuthPage, EmailConfirmContent],
  selector: 'bx-admin-email-confirm',
  templateUrl: './admin-email-confirm.html',
  styleUrl: './admin-email-confirm.scss',
})
export class AdminEmailConfirm extends EmailConfirmFlow {
  protected readonly flow: EmailConfirmFlow = this;
  private readonly session = inject(AdminSession);
  protected override sessionGeneration(): number {
    return this.session.generation();
  }
  protected override accept(me: AdminMe): Promise<void> {
    return this.session.update(me);
  }
}
