import { ChangeDetectionStrategy, Component, input, type Signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Alert } from '../alert/alert';
import { Button } from '../button/button';
import { RateLimitNotice } from '../rate-limit-notice/rate-limit-notice';

/** The shared renderer needs only local state and deliberate recovery actions, never API or request data. */
export interface AdminSaveRecoveryState {
  readonly unknown: Signal<boolean>;
  /** Key of the text that names why the server refused, or empty. */
  readonly explanation: Signal<string>;
  /** The seconds to wait after a rate limit, or null. */
  readonly wait: Signal<number | null>;
  /** The person knows what became of the last request. */
  readonly told: Signal<boolean>;
  retry(): void;
  reload(): void;
}

/** Shared recovery in the editor or its existing dialog, beside the retained draft. */
@Component({
  selector: 'bx-admin-save-recovery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.shown]':
      "failure().unknown() || failure().explanation() !== '' || failure().wait() !== null",
  },
  imports: [Alert, Button, RateLimitNotice, TranslocoPipe],
  templateUrl: './admin-save-recovery.html',
  styleUrl: './admin-save-recovery.scss',
})
export class AdminSaveRecovery {
  public readonly failure = input.required<AdminSaveRecoveryState>();
}
