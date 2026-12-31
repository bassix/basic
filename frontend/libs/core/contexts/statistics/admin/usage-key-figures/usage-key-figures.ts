import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { UsageSummary } from '@basic/api';
import { FormatNumber } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { type FigureKey, rangeChoice, type UsageChange, usageFigures } from '../usage-figures';
import { UsageTexts } from '../usage-texts';

const PAGE: readonly FigureKey[] = ['visitors', 'pageViews', 'perVisitor', 'notFound'];
const TILE: readonly FigureKey[] = ['visitors', 'pageViews', 'perVisitor'];

/**
 * The key figures of a range with their change against the period before: a triangle and words, never colour alone.
 * Without figures it shows their shapes in the same measures.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-layout]': 'layout()' },
  imports: [FormatNumber, TranslocoPipe],
  selector: 'bx-usage-key-figures',
  styleUrl: './usage-key-figures.scss',
  templateUrl: './usage-key-figures.html',
})
export class UsageKeyFigures {
  public readonly summary = input.required<UsageSummary | null>();
  /** `page`: four beside each other. `tile`: three below each other, two beside each other on a phone. */
  public readonly layout = input<'page' | 'tile'>('page');

  private readonly texts = inject(UsageTexts);

  protected readonly keys = computed(() => (this.layout() === 'page' ? PAGE : TILE));
  protected readonly figures = computed(() => {
    const summary = this.summary();

    return summary === null
      ? null
      : usageFigures(summary)
          .filter(figure => this.keys().includes(figure.key))
          .map(figure => ({ ...figure, text: figure.change && this.changeText(figure.change) }));
  });
  /** Keeps the line of the change free as soon as another range, which may have one, can be chosen. */
  protected readonly reserve = computed(() => {
    const summary = this.summary();

    return summary !== null && rangeChoice(summary, '30d').open;
  });

  private changeText({ direction, amount, format }: UsageChange): string {
    // things that are counted are "fewer" in English, a share or an average is "less"
    const key = direction === 'less' && Object.keys(format).length === 0 ? 'fewer' : direction;

    return this.texts.of(key, { value: this.texts.number(amount, format) });
  }
}
