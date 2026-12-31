import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import {
  Alert,
  type AlertTone,
  Button,
  EmptyState,
  ErrorState,
  Progress,
  type ProblemDetails,
  OriginRefusalNotice,
  RateLimitNotice,
  Skeleton,
  Spinner,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { injectScopedTexts } from '../scoped-texts';
import { StyleguideSection } from '../section/styleguide-section';

/** What each tone of an alert announces: the role of the live region and its politeness. */
export const ALERT_ROLES = [
  { tone: 'info', role: 'status', live: 'polite' },
  { tone: 'success', role: 'status', live: 'polite' },
  { tone: 'warning', role: 'alert', live: 'assertive' },
  { tone: 'error', role: 'alert', live: 'assertive' },
] as const;

const notes = (part: string, keys: readonly string[]): string[] =>
  keys.map(key => `styleguide.feedback.notes.${part}.${key}`);

/** Components: alert and banner, skeleton, spinner, progress, empty state, error state and the 429 notice (R-22-08). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    Button,
    EmptyState,
    ErrorState,
    Progress,
    OriginRefusalNotice,
    RateLimitNotice,
    Skeleton,
    Spinner,
    StyleguideNotes,
    StyleguideSection,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-feedback',
  styleUrls: ['../styleguide-table.scss', './styleguide-feedback.scss'],
  templateUrl: './styleguide-feedback.html',
})
export class StyleguideFeedback {
  protected readonly tones: readonly AlertTone[] = ['info', 'success', 'warning', 'error'];
  protected readonly roles = ALERT_ROLES;
  protected readonly sizes = ['sm', 'md', 'lg'] as const;
  protected readonly progress = signal(40);
  /** Alerts that the visitor adds with the buttons: a live region announces each one when it appears. */
  protected readonly added = signal<readonly AlertTone[]>([]);
  protected readonly limited = signal(false);
  protected readonly retryAfter = 150;
  protected readonly longRetryAfter = 3725;

  protected readonly problem = computed<ProblemDetails>(() => {
    const texts = this.texts();

    return {
      type: 'https://example.org/problems/service-unavailable',
      title: texts.title,
      status: 503,
      detail: texts.detail,
      instance: '/orders/4711',
    };
  });
  protected readonly problemJson = computed(() => JSON.stringify(this.problem(), null, 2));
  protected readonly titleOnly = computed<ProblemDetails>(() => ({
    title: this.texts().title,
  }));

  protected readonly alertNotes = notes('alerts', ['roles', 'tone', 'dynamic', 'banner']);
  protected readonly loadingNotes = notes('loading', ['busy', 'motion', 'progress']);
  protected readonly stateNotes = notes('states', ['empty', 'error', 'problem', 'rate']);
  protected readonly alertCode = `<bx-alert tone="info">Your changes are saved.</bx-alert>
<bx-alert tone="error" heading="Payment failed">Check the card number and try again.</bx-alert>

<!-- a message that is urgent although it is not an error -->
<bx-alert tone="warning" live="polite">The session ends in five minutes.</bx-alert>`;
  protected readonly loadingCode = `<bx-skeleton shape="text" [lines]="3" />
<bx-skeleton shape="block" />
<bx-spinner label="Loading messages" />
<bx-progress label="Upload" [value]="65" />
<bx-progress label="Upload" />`;
  protected readonly stateCode = `<bx-empty-state heading="No messages yet" icon="inbox">
  Messages that you receive appear here.
  <bx-button actions>Write a message</bx-button>
</bx-empty-state>

<!-- problem: the body of an application/problem+json response (RFC 9457) -->
<bx-error-state [problem]="problem">
  <bx-button actions variant="secondary" (click)="load()">Try again</bx-button>
</bx-error-state>

<!-- retryAfter: seconds from the Retry-After header of a 429 response -->
<bx-rate-limit-notice [retryAfter]="150" />

<!-- shown by the page shell after the backend refused a form for its address (origin_refused) -->
<bx-origin-refusal-notice />`;

  private readonly texts = injectScopedTexts('feedback.states.problem', ['title', 'detail']);

  protected add(tone: AlertTone): void {
    this.added.update(list => [...list, tone]);
  }

  protected clear(): void {
    this.added.set([]);
  }

  protected advance(): void {
    this.progress.update(value => Math.min(100, value + 20));
  }

  protected restart(): void {
    this.progress.set(0);
  }
}
