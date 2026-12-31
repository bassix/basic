import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { formatNumber } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { UniqueId } from '../form-field/unique-id';
import { injectLocale } from '../format/locale';

/**
 * A progress bar for a wait of known length: the native `progress` element (role progressbar, value and maximum come
 * from the element) named by a visible label, with the value as text in the language ("65 %") as `aria-valuetext`.
 * Without a `value` the progress is indeterminate (the browser draws the moving bar, with reduced motion it stands
 * still, and the text "In progress" remains).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-indeterminate]': 'indeterminate() ? "" : null' },
  imports: [TranslocoPipe],
  selector: 'bx-progress',
  styleUrl: './progress.scss',
  templateUrl: './progress.html',
})
export class Progress {
  /** What progresses, such as "Upload". */
  public readonly label = input.required<string>();
  /** Current value between 0 and `max`; leave it out while the length of the wait is unknown. */
  public readonly value = input<number>();
  public readonly max = input(100);

  protected readonly id = inject(UniqueId).next('bx-progress');
  protected readonly indeterminate = computed(() => this.value() === undefined);
  protected readonly fraction = computed(() => {
    const value = this.value();

    return value === undefined ? 0 : Math.min(1, Math.max(0, value / this.max()));
  });
  protected readonly text = computed(() =>
    formatNumber(this.fraction(), this.locale(), { style: 'percent', maximumFractionDigits: 0 }),
  );

  private readonly locale = injectLocale();
}
