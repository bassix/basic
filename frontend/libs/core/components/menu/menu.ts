import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  model,
  output,
  viewChild,
  viewChildren,
} from '@angular/core';

import { UniqueId } from '../form-field/unique-id';
import { Icon } from '../icon/icon';
import { preventLiveDefault } from '../prevent-live-default';

export interface MenuItem {
  readonly id: string;
  readonly label: string;
}

/**
 * A menu button (WAI-ARIA menu button pattern) for a short list of actions, such as "Rename" or "Delete". It is not for
 * navigation: use `bx-navigation` for links. The button opens a `menu`; focus moves into it and stays inside until it
 * closes. Down and Up arrows (also on the closed button) open it at the first or last item and move between items,
 * Home and End jump to the ends, Enter or Space runs the item, Escape and Tab close it, and Escape returns focus to the
 * button. Only the focused item is in the Tab order (roving tabindex).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:click)': 'outside($event)',
    '(focusout)': 'leave($event)',
    '(keydown)': 'menuKey($event)',
  },
  imports: [Icon],
  selector: 'bx-menu',
  styleUrl: './menu.scss',
  templateUrl: './menu.html',
})
export class Menu {
  /** Text of the button that opens the menu. */
  public readonly label = input.required<string>();
  public readonly items = input.required<readonly MenuItem[]>();
  /** Emits the id of the item that was chosen. */
  public readonly chosen = output<string>();

  /** Whether the menu is shown. The visitor opens it with the button; bind it to show the menu open (style guide). */
  public readonly open = model(false);
  protected readonly uid = inject(UniqueId).next('bx-menu');

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly entries = viewChildren<ElementRef<HTMLButtonElement>>('entry');

  protected toggle(): void {
    if (this.open()) {
      this.open.set(false);
    } else {
      this.show(0);
    }
  }

  protected triggerKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      preventLiveDefault(event);
      this.show(event.key === 'ArrowDown' ? 0 : -1);
    }
  }

  protected menuKey(event: KeyboardEvent): void {
    // the keys of the button are handled by `triggerKey`
    if (!(event.target as Element).matches('[role="menuitem"]')) {
      return;
    }

    const count = this.entries().length;
    const current = this.entries().findIndex(
      entry => entry.nativeElement === this.document.activeElement,
    );
    const target = {
      ArrowDown: (current + 1) % count,
      ArrowUp: (current + count - 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];

    if (event.key === 'Escape') {
      preventLiveDefault(event);
      this.close(true);
    } else if (event.key === 'Tab') {
      this.close(false);
    } else if (target !== undefined) {
      preventLiveDefault(event);
      this.entries()[target]?.nativeElement.focus();
    }
  }

  protected choose(id: string): void {
    this.chosen.emit(id);
    this.close(true);
  }

  protected outside(event: Event): void {
    if (!this.element.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  /** Focus moved to another element outside (a click on nothing has no target and is handled by `outside`). */
  protected leave(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;

    if (next !== null && !this.element.nativeElement.contains(next)) {
      this.open.set(false);
    }
  }

  /** Opens the menu and focuses the item at `index` once it is shown (-1 is the last item). */
  private show(index: number): void {
    this.open.set(true);
    afterNextRender(
      () => {
        const entries = this.entries();

        entries.at(index)?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  private close(restoreFocus: boolean): void {
    this.open.set(false);

    if (restoreFocus) {
      this.trigger().nativeElement.focus();
    }
  }
}
