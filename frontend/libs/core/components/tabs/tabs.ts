import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  contentChildren,
  effect,
  inject,
  input,
  model,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';

import { followFocus } from '../follow-focus';
import { preventLiveDefault } from '../prevent-live-default';

import { Tab } from './tab';

/**
 * Tabs (WAI-ARIA tabs pattern): a `tablist` of tabs above the panels. Only the selected tab is in the Tab order
 * (roving tabindex); the Left and Right arrow keys move to the previous and next tab, Home and End to the first and
 * last, and a tab is selected as soon as it has focus (automatic activation). Put one `bx-tab` per panel inside.
 * When the panel with the focus gives way to another one, for example on Back, the selected tab takes the focus.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(keydown)': 'move($event)',
    '[attr.data-variant]': "variant() === 'pill' ? 'pill' : null",
  },
  selector: 'bx-tabs',
  styleUrl: './tabs.scss',
  templateUrl: './tabs.html',
})
export class Tabs {
  /** Accessible name of the tab list, such as "Delivery". */
  public readonly label = input.required<string>();
  /** Index of the selected tab. */
  public readonly selected = model(0);
  /** Pills remain in a single horizontally scrolling row, including on narrow screens. */
  public readonly variant = input<'default' | 'pill'>('default');

  protected readonly tabs = contentChildren(Tab);
  protected readonly overflowStart = signal(false);
  protected readonly overflowEnd = signal(false);
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('tab');
  private readonly panels = contentChildren<Tab, ElementRef<HTMLElement>>(Tab, {
    read: ElementRef,
  });
  private readonly document = inject(DOCUMENT);
  /** The panel with the focus. */
  private held: HTMLElement | null = null;

  constructor() {
    const listening = new AbortController();
    inject(DestroyRef).onDestroy(() => listening.abort());
    afterNextRender(() =>
      followFocus(this.document, listening.signal, focused => {
        const panel = this.panels().find(({ nativeElement }) => nativeElement.contains(focused));
        this.held = panel?.nativeElement ?? null;
      }),
    );
    afterRenderEffect(() => {
      const panel = this.panels()[this.selected()]?.nativeElement;
      untracked(() => this.passOn(panel));
    });
    effect(() => {
      const selected = this.selected();

      this.tabs().forEach((tab, index) => tab.selected.set(index === selected));
    });
    afterRenderEffect(onCleanup => {
      this.selected();
      this.variant();
      const buttons = this.buttons();
      const list = this.list()?.nativeElement;
      this.revealSelected();
      if (!list || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => this.revealSelected());
      observer.observe(list);
      for (const button of buttons) observer.observe(button.nativeElement);
      onCleanup(() => observer.disconnect());
    });
  }

  /** A focus that has gone on by itself, to a tab or out of the tabs, stays where it is. */
  private passOn(panel: HTMLElement | undefined): void {
    const { held } = this;
    if (!held || held === panel) return;
    const { activeElement, body } = this.document;
    if (activeElement !== body && !held.contains(activeElement)) return;
    this.buttons()[Math.max(0, this.selected())]?.nativeElement.focus({ preventScroll: true });
  }

  protected measureOverflow(): void {
    const list = this.list()?.nativeElement;
    this.overflowStart.set(Boolean(list && list.scrollLeft > 1));
    this.overflowEnd.set(
      Boolean(list && list.scrollLeft + list.clientWidth < list.scrollWidth - 1),
    );
  }

  private revealSelected(): void {
    const list = this.list()?.nativeElement;
    const button = this.buttons()[this.selected()]?.nativeElement;
    if (!list || !button || this.variant() !== 'pill') return;
    const edge = list.getBoundingClientRect();
    const tab = button.getBoundingClientRect();
    // Scroll only the tab strip; scrollIntoView would also move the page containing it.
    if (tab.left < edge.left) list.scrollLeft += tab.left - edge.left;
    else if (tab.right > edge.right) list.scrollLeft += tab.right - edge.right;
    this.measureOverflow();
  }

  protected move(event: KeyboardEvent): void {
    // keys typed in a panel belong to the panel
    if (!(event.target as Element).matches('[role="tab"]')) {
      return;
    }

    const count = this.tabs().length;

    if (count === 0) {
      return;
    }

    const current = Math.max(0, this.selected());
    const target = {
      ArrowLeft: (current + count - 1) % count,
      ArrowRight: (current + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];

    if (target === undefined) {
      return;
    }

    preventLiveDefault(event);
    this.selected.set(target);
    this.buttons()[target]?.nativeElement.focus();
  }
}
