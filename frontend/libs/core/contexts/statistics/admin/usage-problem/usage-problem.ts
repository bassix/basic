import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Button } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { UsageFeed } from '../usage-feed';

/**
 * Says that the figures could not be loaded, with the HTTP status for the support and another try. Every failure is
 * announced, also the second one with the same words: during a try the sentence leaves the live region and comes back.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, NgTemplateOutlet, TranslocoPipe],
  selector: 'bx-usage-problem',
  styleUrl: './usage-problem.scss',
  templateUrl: './usage-problem.html',
})
export class UsageProblem {
  /** Shows the heading "Not loaded", for an owner whose own heading says something else. */
  public readonly titled = input(false);

  protected readonly feed = inject(UsageFeed);
}
