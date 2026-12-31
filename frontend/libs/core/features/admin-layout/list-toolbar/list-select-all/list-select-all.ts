import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Checkbox } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * "Select all on this page" for a list that is not a `bx-table`: the first control of the row directly above its
 * cards. A table has the same control in its head.
 */
@Component({
  selector: 'bx-list-select-all',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Checkbox, TranslocoPipe],
  template: `<bx-checkbox
    [checked]="all()"
    [indeterminate]="selected() > 0 && !all()"
    [disabled]="disabled() || total() === 0"
    (checkedChange)="toggled.emit($event)"
    >{{ 'admin.selection.selectPage' | transloco }}</bx-checkbox
  >`,
  styleUrl: './list-select-all.scss',
  host: { 'data-select-all': '' },
})
export class ListSelectAll {
  /** Selected rows of this page. */
  public readonly selected = input.required<number>();
  /** Rows of this page that can be selected. */
  public readonly total = input.required<number>();
  public readonly disabled = input(false);
  public readonly toggled = output<boolean>();
  protected readonly all = computed(() => this.total() > 0 && this.selected() >= this.total());
}
