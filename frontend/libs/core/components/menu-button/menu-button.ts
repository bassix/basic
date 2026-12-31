import { DOCUMENT } from '@angular/common';
import {
  afterEveryRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  model,
  viewChild,
} from '@angular/core';

import { UniqueId } from '../form-field/unique-id';
import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';
import { preventLiveDefault } from '../prevent-live-default';

import { MenuEntries } from './menu-entries/menu-entries';

const ITEMS = '[role="menuitem"], [role="menuitemradio"]';

/**
 * A compact menu button (WAI-ARIA menu button pattern): an icon with an optional short text opens a menu whose items
 * are projected, normally `bxMenuRadio` links or buttons that choose one value of a group. Keyboard and focus follow
 * `bx-menu`: Down and Up open the menu (also on the closed button) at the first (the chosen item, if there is one) or
 * last item and move between items, Home and End jump to the ends, Enter or Space runs an item, Escape and Tab close
 * it, Escape and a chosen item return focus to the button. A click outside or focus moving outside closes it. Only the
 * focused item is in the Tab order (the items carry `tabindex="-1"`). A disabled item gets its look from the menu; a
 * reason belongs into its `aria-describedby`.
 * Project menu-trigger for custom icon content and menu-label for a custom accessible label; inputs supply defaults.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.compact]': 'compact()',
    '[class.submenu]': 'submenu()',
    '[class.touch]': 'touch()',
    '(click)': 'chosen($event)',
    '(document:click)': 'outside($event)',
    '(focusout)': 'leave($event)',
    '(keydown)': 'menuKey($event)',
  },
  imports: [Icon, MenuEntries],
  selector: 'bx-menu-button',
  styleUrl: './menu-button.scss',
  templateUrl: './menu-button.html',
})
export class MenuButton {
  /** Accessible name of the button ("Language"); it is also the name of the menu. */
  public readonly label = input.required<string>();
  /** Optional description of the trigger, such as the account identity in the admin menu. */
  public readonly describedBy = input<string>();
  public readonly busy = input(false);
  public readonly disabled = input(false);
  public readonly icon = input.required<IconName>();
  /** Short visible text next to the icon, such as the current language code. */
  public readonly text = input<string>();
  /** Which edge of the button the menu lines up with; the menu at the right edge of a page opens to the left. */
  public readonly align = input<'start' | 'end'>('start');
  /** Below by default, above for footers, or in the native top layer with viewport fitting for row menus. */
  public readonly placement = input<'below' | 'above' | 'auto'>('below');
  /** Roving tree rows expose only their active row menu in the Tab order. */
  public readonly triggerTabIndex = input(0);
  /** In a phone toolbar: below `lg` the icon alone, the text stays part of the accessible name. */
  public readonly compact = input(false, { transform: booleanAttribute });
  /** Below `lg` a touch target of 44 px. */
  public readonly touch = input(false, { transform: booleanAttribute });
  /** A nested trigger participates in its parent menu's keyboard navigation. */
  public readonly submenu = input(false, { transform: booleanAttribute });
  /** Stable header action geometry across anonymous, loading and signed-in states. */
  public readonly square = input(false, { transform: booleanAttribute });
  /** Whether the menu is shown. The visitor opens it with the button; bind it to show the menu open (style guide). */
  public readonly open = model(false);

  protected readonly uid = inject(UniqueId).next('bx-menu-button');

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private pendingFocus: 0 | -1 | null = null;
  private readonly destroyRef = inject(DestroyRef);
  private dismiss: (() => void) | null = null;
  private placedAt = 0;
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly list = viewChild.required<unknown, ElementRef<HTMLElement>>('list', {
    read: ElementRef,
  });

  constructor() {
    // Render hooks never run during SSR. Keep externally bound open state and the native layer in sync too.
    afterEveryRender(() => {
      if (this.open() && this.placement() === 'auto') {
        if (!this.dismiss) this.showLayer();
        // The browser hides the layer when the button leaves the page, also when its row only changes its place.
        else if (this.layerGone()) this.close(this.holdsFocus());
        // The button moves, for example with its row when a list loses an entry above.
        else if (this.triggerTop() !== this.placedAt) this.place();
      } else {
        this.hideLayer();
      }
      // Deferred items can arrive several renders after the opening key or click.
      if (!this.open()) this.pendingFocus = null;
      if (this.pendingFocus !== null) this.focusPendingItem(this.pendingFocus);
    });
    this.destroyRef.onDestroy(() => this.hideLayer());
  }

  protected toggle(): void {
    if (this.open()) {
      this.open.set(false);
    } else {
      this.show(0);
    }
  }

  protected triggerKey(event: KeyboardEvent): void {
    if (this.open() && event.key === 'Escape') {
      preventLiveDefault(event);
      this.close(true);
      return;
    }
    if (this.submenu()) {
      if (event.key === 'ArrowRight') {
        preventLiveDefault(event);
        this.show(0);
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      preventLiveDefault(event);
      this.show(event.key === 'ArrowDown' ? 0 : -1);
    }
  }

  protected menuKey(event: KeyboardEvent): void {
    const target = event.target as Element;

    // the keys of the button are handled by `triggerKey`
    if (!target.matches(ITEMS) || target.closest('[role=menu]') !== this.list().nativeElement) {
      return;
    }

    const items = this.items();
    const count = items.length;
    const current = items.findIndex(item => item === this.document.activeElement);
    const next = {
      ArrowDown: (current + 1) % count,
      ArrowUp: (current + count - 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];

    if (event.key === 'Escape' || (this.submenu() && event.key === 'ArrowLeft')) {
      preventLiveDefault(event);
      this.close(true);
    } else if (event.key === 'Tab') {
      // Continue native sequential navigation from the trigger when the top-layer items disappear.
      this.close(this.placement() === 'auto');
    } else if (event.key === ' ' && target instanceof HTMLAnchorElement) {
      // a link runs with Enter only; a menu item also runs with Space
      preventLiveDefault(event);
      target.click();
    } else if (next !== undefined) {
      preventLiveDefault(event);
      items[next]?.focus();
    }
  }

  /** A chosen item closes the menu; the item runs its own action (navigation, cookie) before this listener. */
  protected chosen(event: Event): void {
    if (
      event.target instanceof Element &&
      event.target.closest(ITEMS) !== null &&
      !event.target.closest('[role=menuitem][aria-haspopup=menu]')
    ) {
      // An item action may already have focused a dialog. Never reclaim that focus.
      this.close(this.holdsFocus());
    }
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

  private items(): HTMLElement[] {
    return Array.from(this.list().nativeElement.querySelectorAll<HTMLElement>(ITEMS)).filter(
      item =>
        !item.matches(':disabled') && item.closest('[role=menu]') === this.list().nativeElement,
    );
  }

  /** Opens the menu and focuses an item once it is shown: the chosen one for 0 if any, the last one for -1. */
  private show(index: 0 | -1): void {
    if (this.disabled()) return;
    this.open.set(true);
    this.pendingFocus = index;
  }

  private focusPendingItem(index: 0 | -1): void {
    const items = this.items();
    if (!items.length) return;
    this.pendingFocus = null;
    const checked = items.find(item => item.getAttribute('aria-checked') === 'true');
    const first = items[0];
    const start = first?.getAttribute('role') === 'menuitemradio' ? (checked ?? first) : first;
    (index === 0 ? start : items.at(-1))?.focus();
  }

  private close(restoreFocus: boolean): void {
    this.open.set(false);

    if (restoreFocus) {
      this.trigger().nativeElement.focus();
    }
    this.hideLayer();
  }

  /** Native popovers escape clipping without moving projected content or losing inherited theme variables. */
  private showLayer(): void {
    const view = this.document.defaultView;
    if (!view) return;
    this.list().nativeElement.showPopover?.();
    this.place();
    const dismiss = (): void => this.close(false);
    const scroll = (event: Event): void => {
      const target = event.target as Node | null;
      if (target === this.document || target?.contains(this.element.nativeElement)) dismiss();
    };
    this.document.addEventListener('scroll', scroll, true);
    view.addEventListener('resize', dismiss);
    this.dismiss = () => {
      this.document.removeEventListener('scroll', scroll, true);
      view.removeEventListener('resize', dismiss);
    };
  }

  /** The styles of the menu keep it in sight without its layer, so its visibility does not tell. */
  private layerGone(): boolean {
    const list = this.list().nativeElement;
    return typeof list.showPopover === 'function' && !list.matches(':popover-open');
  }

  /** Whether the focus is in this menu or nowhere. */
  private holdsFocus(): boolean {
    const active = this.document.activeElement;
    return active === this.document.body || this.element.nativeElement.contains(active);
  }

  private triggerTop(): number {
    return this.trigger().nativeElement.getBoundingClientRect().top;
  }

  private place(): void {
    const list = this.list().nativeElement;
    const view = this.document.defaultView;
    if (!view) return;
    // Resolve the existing header/gutter tokens through CSS, including a measured admin header.
    list.style.removeProperty('top');
    list.style.removeProperty('left');
    const style = view.getComputedStyle(list);
    const gutter = Number.parseFloat(style.left) || 0;
    const top = Math.max(gutter, Number.parseFloat(style.top) || 0);
    const width = Math.max(0, view.innerWidth - 2 * gutter);
    const bottom = Math.max(top, view.innerHeight - gutter);
    list.style.maxWidth = `${width}px`;
    list.style.maxHeight = `${bottom - top}px`;
    const trigger = this.trigger().nativeElement.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    const below = Math.max(top, Math.min(trigger.bottom, bottom));
    const above = Math.max(top, Math.min(trigger.top, bottom) - box.height);
    const flipped = below + box.height > bottom;
    list.style.top = `${flipped ? above : below}px`;
    const left = this.align() === 'end' ? trigger.right - box.width : trigger.left;
    list.style.left = `${Math.max(gutter, Math.min(left, view.innerWidth - gutter - box.width))}px`;
    list.style.maxHeight = `${Math.max(0, bottom - (flipped ? above : below))}px`;
    this.placedAt = trigger.top;
  }

  private hideLayer(): void {
    if (!this.dismiss) return;
    this.dismiss();
    this.dismiss = null;
    const list = this.list().nativeElement;
    if (list.hasAttribute('popover')) list.hidePopover?.();
    for (const property of ['top', 'left', 'max-width', 'max-height'])
      list.style.removeProperty(property);
  }
}
