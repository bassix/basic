import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatDuration } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { Alert } from '../alert/alert';
import { injectLocale } from '../format/locale';

/**
 * The notice for an HTTP 429 response: "Too many requests. Please try again in 2 minutes, 30 seconds." `retryAfter`
 * is the value of the `Retry-After` header in seconds. The wait is shown as a fixed text, not as a countdown: a
 * counting text would make a screen reader read every change or none, and the visitor needs the number once. It is a
 * polite live region (`role="status"`), because the limit is an expected condition and not a failure; the owner shows
 * the notice when the response arrives, which makes the reader announce it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, TranslocoPipe],
  selector: 'bx-rate-limit-notice',
  styleUrl: './rate-limit-notice.scss',
  templateUrl: './rate-limit-notice.html',
})
export class RateLimitNotice {
  /** Seconds from the `Retry-After` header. */
  public readonly retryAfter = input.required<number>();

  protected readonly wait = computed(() =>
    formatDuration(this.retryAfter(), this.locale(), 'wait'),
  );

  private readonly locale = injectLocale();
}
