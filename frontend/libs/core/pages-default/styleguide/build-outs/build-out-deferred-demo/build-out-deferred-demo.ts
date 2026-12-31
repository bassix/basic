import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Tabs, Tab } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
/** Contained example: data and changes belong only to this preview. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Tabs, Tab],
  host: { '[attr.data-selections]': 'selections()' },
  selector: 'bx-build-out-deferred-demo',
  templateUrl: './build-out-deferred-demo.html',
  styleUrl: './build-out-deferred-demo.scss',
})
export class BuildOutDeferredDemo {
  protected readonly selected = signal(0);
  protected readonly selections = signal(0);
  protected select(value: number): void {
    this.selected.set(value);
    this.selections.update(count => count + 1);
  }
}
