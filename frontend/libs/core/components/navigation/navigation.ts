import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterNextRender,
  afterRenderEffect,
  booleanAttribute,
  computed,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { UniqueId } from '../form-field/unique-id';
import { Icon } from '../icon/icon';

import { visibleCount } from './navigation-overflow';

/** Pointer intent before a submenu opens on hover, and the grace period before it closes (diagonal moves). */
export const HOVER_OPEN_DELAY = 150;
export const HOVER_CLOSE_DELAY = 300;

export interface NavigationLink {
  readonly group?: boolean;
  readonly label: string;
  /** Router address of the page. */
  readonly href: string;
  readonly fragment?: string;
  /** The link points to the page the visitor is on: sets `aria-current="page"`. */
  readonly current?: boolean;
  readonly external?: boolean;
  readonly newTab?: boolean;
}

export interface NavigationItem extends NavigationLink {
  /** Links of a submenu; the item then becomes a button that opens them. */
  readonly children?: readonly NavigationItem[];
  /** A linked parent with a separate disclosure control (operator navigation). */
  readonly linkParent?: boolean;
  /** Stable key of a Pages entry: its path in the default language without language prefix (`about/team`). */
  readonly key?: string;
}

/**
 * Site navigation (WAI-ARIA disclosure navigation): a `nav` landmark with a name and a plain list of links. An item
 * with children is a button with `aria-expanded` that shows or hides its list of links. Tab moves through the links in
 * reading order, Enter or Space on the button toggles, and Escape closes the open submenu and puts focus back on its
 * button. This is not a `menu`: the links are not menu items, so the arrow keys keep scrolling the page. In the
 * `top` placement a submenu opens below its button and closes when focus or a click leaves the navigation; in the
 * `side` placement it opens in the list and the submenu of the current page starts open.
 *
 * With `overflow` (top placement, the header) the row never wraps: the items that do not fit move behind a "More"
 * disclosure button at the end of the row (priority+). The widths are measured in the browser after hydration and on
 * every resize; the server renders one scrollable row. The moved items stay in the row as invisible, absolutely placed
 * boxes so that their width stays measurable; `visibility: hidden` keeps them out of the tab order and the
 * accessibility tree, so each link exists once for assistive technology.
 *
 * On pointer devices that can hover (`@media (hover: hover)`, mouse or pen) a top-level submenu also opens when the
 * pointer rests on its item for about 150 ms and closes 300 ms after the pointer has left the item and its submenu,
 * so a diagonal move across the gap into the submenu does not close it. A click or key press on the button pins the
 * submenu open. A linked parent (`linkParent`) is a link to its own page with a separate chevron button; touch
 * devices navigate with the link and toggle with the chevron.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-orientation]': 'orientation()',
    '[attr.data-priority]': "priority() ? '' : null",
    '(document:click)': 'outside($event)',
    '(focusout)': 'leave($event)',
    '(document:keydown.escape)': 'escape($event)',
  },
  imports: [Icon, NgTemplateOutlet, RouterLink],
  selector: 'bx-navigation',
  styleUrls: ['./navigation.scss', './navigation-menu.scss'],
  templateUrl: './navigation.html',
})
export class Navigation {
  /** Accessible name of the landmark, such as "Main". */
  public readonly label = input.required<string>();
  public readonly items = input.required<readonly NavigationItem[]>();
  public readonly orientation = input<'top' | 'side'>('top');
  /** Keeps the query string of the current URL on every link (links to the current page, such as in-page anchors). */
  public readonly preserveQuery = input(false, { transform: booleanAttribute });
  /** A cross-application preview follows website URLs through normal document navigation. */
  public readonly nativeLinks = input(false, { transform: booleanAttribute });
  /** Priority+ row: items that do not fit move behind a "More" button instead of wrapping (top placement only). */
  public readonly overflow = input(false, { transform: booleanAttribute });
  /**
   * Measures the room of the parent row instead of the host. For a navigation that does not fill its row (centred in
   * the second header row): the host shrinks to its entries, so its own width never shows the room.
   */
  public readonly measureRow = input(false, { transform: booleanAttribute });
  /**
   * Priority+ row: the px that even its shortest form, the "More" button alone, is wider than its room; 0 while it
   * fits. The owner of the row then shows the links in another way (the header: behind its menu button).
   */
  public readonly shortage = output<number>();
  /** Text of the "More" button (translated by the caller). */
  public readonly moreLabel = input('More');
  /** Accessible name of the chevron button next to a linked parent (translated by the caller). */
  public readonly submenuLabel = input('Open submenu');

  protected readonly opened = linkedSignal<ReadonlySet<string>>(() => {
    const keys = new Set<string>();
    const visit = (items: readonly NavigationItem[], prefix: string): void => {
      items.forEach((item, index) => {
        const key = `${prefix}${index}`;
        if (this.orientation() === 'side' && this.hasCurrent(item.children ?? [])) keys.add(key);
        visit(item.children ?? [], `${key}-`);
      });
    };
    visit(this.items(), '');
    return keys;
  });
  protected readonly uid = inject(UniqueId).next('bx-navigation');
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly toggles = viewChildren<ElementRef<HTMLButtonElement>>('toggleButton');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  private readonly shown = signal<number | null>(null);
  /** The key of the submenu that hover opened (a click or key press on its button pins it and clears this). */
  private hoverKey: string | null = null;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly priority = computed(() => this.overflow() && this.orientation() === 'top');
  protected readonly measured = signal(false);
  /** The number of top-level items kept in the row. */
  protected readonly limit = computed(() =>
    this.priority() ? (this.shown() ?? Infinity) : Infinity,
  );
  /** The items behind the "More" button. */
  protected readonly hidden = computed(() => this.items().slice(this.limit()));

  constructor() {
    this.destroyRef.onDestroy(() => this.clearTimer());
    afterNextRender(() => {
      const host = this.element.nativeElement;
      const measure = (): void => this.measure();
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);

      observer?.observe(host);
      if (this.measureRow() && host.parentElement) {
        observer?.observe(host.parentElement);
      }
      this.destroyRef.onDestroy(() => observer?.disconnect());
      // the label widths change when the web font arrives
      void this.document.fonts?.ready.then(measure);
      measure();
    });
    // a new list of items is measured again
    afterRenderEffect(() => {
      this.items();
      this.priority();
      this.measure();
    });
  }

  /** Measures the boxes of all top-level items and moves the ones that do not fit behind "More". */
  private measure(): void {
    const list = this.list()?.nativeElement;

    if (!this.priority() || list === undefined) {
      return;
    }

    const boxes = Array.from(list.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement,
    );
    const more = boxes.find(box => box.classList.contains('more'));
    const widths = boxes.filter(box => box !== more).map(box => box.offsetWidth);
    const style = this.document.defaultView?.getComputedStyle(list);
    const gap = Number.parseFloat(style?.columnGap ?? '') || 0;
    const host = this.element.nativeElement;
    const available = this.measureRow()
      ? (host.parentElement?.clientWidth ?? host.clientWidth)
      : host.clientWidth;

    // a row that is not displayed has no box; a displayed one squeezed to 0 px is short of room
    if (widths.length === 0 || (available === 0 && host.getClientRects().length === 0)) {
      return;
    }

    const moreWidth = more?.offsetWidth ?? 0;
    const count = visibleCount(widths, available, moreWidth, gap);

    this.shortage.emit(count === 0 ? Math.max(0, moreWidth - available) : 0);
    const next = count >= widths.length ? null : count;

    if (next !== this.shown()) {
      this.shown.set(next);
      this.closeAll();
    }
    this.measured.set(true);
  }
  protected hasCurrent(links: readonly NavigationItem[]): boolean {
    return links.some(link => link.current === true || this.hasCurrent(link.children ?? []));
  }
  /** The button was activated (click, Enter or Space): a submenu opened by hover stays open, otherwise it toggles. */
  protected press(key: string): void {
    this.clearTimer();
    if (this.hoverKey === key && this.opened().has(key)) {
      this.hoverKey = null;
      return;
    }
    this.toggle(key);
  }
  protected toggle(key: string): void {
    if (this.hoverKey === key || key.startsWith(`${this.hoverKey}-`)) this.hoverKey = null;
    this.opened.update(current => {
      const next = new Set(current);
      if (next.has(key)) {
        for (const open of next) if (open === key || open.startsWith(`${key}-`)) next.delete(open);
      } else {
        const parent = key.slice(0, key.lastIndexOf('-') + 1);
        for (const open of next)
          if (open.startsWith(parent) && !key.startsWith(`${open}-`)) next.delete(open);
        next.add(key);
      }
      return next;
    });
  }
  /** Hover opens and closes the submenus of the top row only, never in the side list and never for touch input. */
  private canHover(event: PointerEvent): boolean {
    return (
      this.orientation() === 'top' &&
      event.pointerType !== 'touch' &&
      this.document.defaultView?.matchMedia?.('(hover: hover)').matches === true
    );
  }
  private clearTimer(): void {
    if (this.hoverTimer !== null) clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
  }
  private closeAll(): void {
    this.clearTimer();
    this.hoverKey = null;
    this.opened.set(new Set());
  }
  protected hoverEnter(key: string, event: PointerEvent): void {
    if (!this.canHover(event)) return;
    this.clearTimer();
    if (this.opened().has(key)) return;
    // moving from one open submenu to the next one switches at once; the first one waits for the intent
    const delay = this.opened().size > 0 ? 0 : HOVER_OPEN_DELAY;
    this.hoverTimer = setTimeout(() => {
      this.hoverTimer = null;
      this.opened.set(new Set([key]));
      this.hoverKey = key;
    }, delay);
  }
  protected hoverLeave(key: string, event: PointerEvent): void {
    if (!this.canHover(event)) return;
    this.clearTimer();
    // a submenu opened by a click or the keyboard stays until it is closed the same way
    if (this.hoverKey !== key) return;
    this.hoverTimer = setTimeout(() => {
      this.hoverTimer = null;
      if (this.hoverKey === key) this.closeAll();
    }, HOVER_CLOSE_DELAY);
  }
  protected address(item: NavigationLink): ReturnType<Router['parseUrl']> {
    const tree = this.router.parseUrl(item.href);
    if (item.fragment !== undefined) tree.fragment = item.fragment;
    return tree;
  }
  protected escape(event: Event): void {
    const target = event.target as HTMLElement;
    const open = [...this.opened()]
      .filter(key => {
        const panel = this.element.nativeElement.querySelector(`#${this.uid}-submenu-${key}`);
        return panel?.contains(target) === true || target.id === `${this.uid}-toggle-${key}`;
      })
      .sort((a, b) => b.length - a.length)[0];
    if (open === undefined) {
      // WCAG 1.4.13: a submenu opened by hover can be dismissed with Escape wherever the focus is
      if (this.hoverKey !== null && this.opened().size > 0) this.closeAll();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.toggle(open);
    this.toggles()
      .find(toggle => toggle.nativeElement.id === `${this.uid}-toggle-${open}`)
      ?.nativeElement.focus();
  }

  /** Focus moved to another element outside (a click on nothing has no target and is handled by `outside`). */
  protected leave(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;

    if (
      this.orientation() === 'top' &&
      next !== null &&
      !this.element.nativeElement.contains(next)
    ) {
      this.closeAll();
    }
  }

  protected outside(event: Event): void {
    if (
      this.orientation() === 'top' &&
      !this.element.nativeElement.contains(event.target as Node)
    ) {
      this.closeAll();
    }
  }
}
