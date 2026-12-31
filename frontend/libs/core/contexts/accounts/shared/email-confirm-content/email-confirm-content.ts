import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alert, Button, RateLimitNotice, Skeleton } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthFormTrap } from '../auth-form-trap/auth-form-trap';
import { type EmailConfirmFlow } from '../email-confirm-flow';

/** The one confirmation body projected into either entry's existing auth frame. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, AuthFormTrap, Button, RateLimitNotice, RouterLink, Skeleton, TranslocoPipe],
  selector: 'bx-email-confirm-content',
  templateUrl: './email-confirm-content.html',
  styleUrl: './email-confirm-content.scss',
})
export class EmailConfirmContent {
  public readonly flow = input.required<EmailConfirmFlow>();
}
