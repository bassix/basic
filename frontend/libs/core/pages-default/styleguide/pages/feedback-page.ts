import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideFeedback } from '../feedback/styleguide-feedback';
import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideToast } from '../toast/styleguide-toast';

/**
 * `/:lang/styleguide/components/feedback`: alerts, loading, empty and error states, the rate-limit notice and the
 * toast.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideFeedback, StyleguideLayout, StyleguideToast],
  selector: 'bx-styleguide-feedback-page',
  template: `<bx-styleguide-layout page="feedback">
    <bx-styleguide-feedback />
    <bx-styleguide-toast />
  </bx-styleguide-layout>`,
})
export class FeedbackPage {}
