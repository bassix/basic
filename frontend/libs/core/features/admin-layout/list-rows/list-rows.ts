import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import { Skeleton } from '@basic/components';

import { MovedRows } from './moved-rows';
import { RowFocus } from './row-focus';

/** What the rows need to know of their resource. */
export interface ListSource {
  isLoading(): boolean;
  hasValue(): boolean;
  stale(): boolean;
}

/**
 * Stands around the rows of an admin list and shows its loading. The first load has a skeleton. Later loads leave the
 * rows where they are: `aria-busy` tells a screen reader, a thin line at the upper edge everybody else. Rows of
 * another query are out of reach until the answer is there. A click on a row that has only just moved does nothing.
 */
@Component({
  selector: 'bx-list-rows',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Skeleton],
  templateUrl: './list-rows.html',
  styleUrl: './list-rows.scss',
  host: {
    '[attr.aria-busy]': 'loading()',
    '[attr.inert]': 'whole() && stale() ? "" : null',
  },
})
export class ListRows {
  /** The resources the rows come from; one that loads is enough to show it. */
  public readonly of = input.required<ListSource | readonly ListSource[]>();
  /** Lines of the skeleton. */
  public readonly lines = input(5);
  /** With `false` the page itself takes the rows out of reach while they are stale, because the rest stays usable. */
  public readonly whole = input(true);

  private readonly sources = computed(() => [this.of()].flat() as readonly ListSource[]);
  protected readonly loading = computed(() => this.sources().some(source => source.isLoading()));
  protected readonly first = computed(() =>
    this.sources().some(source => source.isLoading() && !source.hasValue()),
  );
  protected readonly stale = computed(
    () => !this.first() && this.sources().some(source => source.stale()),
  );
  /** Until the rows of the new query are there, or any rows at all, the focus has nowhere to go. */
  private readonly waiting = computed(() => this.first() || this.stale());
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const destroy = inject(DestroyRef);
    let focus: RowFocus | undefined;
    afterNextRender(() => {
      const view = this.document.defaultView;
      if (!view) return;
      const held = (focus = new RowFocus(this.host, view));
      const moved = new MovedRows(this.host, view, () => held.changed(this.waiting()));
      destroy.onDestroy(() => {
        moved.stop();
        held.stop();
      });
    });
    afterRenderEffect(() => {
      if (!this.waiting()) focus?.giveBack();
    });
  }
}
