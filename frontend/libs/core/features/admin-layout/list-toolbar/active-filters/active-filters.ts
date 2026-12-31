import {
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';
import { Button, Chip, Skeleton } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/** One filter that is set, as its chip shows it. */
export interface ActiveFilter {
  readonly key: string;
  /** The label of its field, so that the chip says which filter it is. Empty when it has no field: `label` says all. */
  readonly name: string;
  /**
   * What the person chose, in their language. Empty: no chip here, because the value could not be loaded or the chip
   * stands elsewhere in the list. The filter counts and is cleared like every other.
   */
  readonly label: string;
  /** Its name is still on the way. */
  readonly loading?: boolean;
  /** The chip stands above the rows from `md` up as well, for a filter that has no field of its own. */
  readonly wide?: boolean;
}

/**
 * The filters that are set, above the rows of an admin list: a removable chip each and "Clear filters". On a phone
 * every list shows them, because its fields are behind the button of `bx-list-filters`. From `md` up only a list with
 * `wide`. The focus goes from a removed chip to the next one, from the last one to the button of the filters.
 */
@Component({
  selector: 'bx-active-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Chip, Skeleton, TranslocoPipe],
  templateUrl: './active-filters.html',
  styleUrl: './active-filters.scss',
  host: { '[attr.data-shown]': 'shown()' },
})
export class ActiveFilters {
  public readonly filters = input.required<readonly ActiveFilter[]>();
  /** The list shows its chips and "Clear filters" at every width. */
  public readonly wide = input(false, { transform: booleanAttribute });
  /** The key of the filter whose chip was removed. */
  public readonly removed = output<string>();
  public readonly cleared = output<void>();

  protected readonly shown = computed(() => {
    if (this.filters().length === 0) return null;
    return this.wide() || this.filters().some(filter => filter.wide) ? 'all' : 'phone';
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** Place of the chip that was removed, until the list knows the filters without it. */
  private left: number | null = null;

  constructor() {
    afterRenderEffect(() => {
      this.filters();
      const { left } = this;
      this.left = null;
      if (left === null || this.host.ownerDocument.activeElement !== this.host.ownerDocument.body)
        return;
      const chips = this.host.querySelectorAll<HTMLElement>('bx-chip button');
      const next =
        chips[Math.min(left, chips.length - 1)] ??
        this.host.parentElement?.querySelector<HTMLElement>('bx-list-filters .opener button');
      next?.focus();
    });
  }

  protected remove(key: string, index: number): void {
    this.left = index;
    this.removed.emit(key);
  }

  protected clear(): void {
    this.left = 0;
    this.cleared.emit();
  }
}
