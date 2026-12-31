import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';

import { UniqueId } from '../form-field/unique-id';

const CONTROL = 'a[href], button, input, select, textarea, [tabindex]';

/** The ids in an `aria-describedby` value, without the empty entries. */
const tokens = (value: string | null): string[] => (value ?? '').split(/\s+/).filter(Boolean);

/**
 * A tooltip for the control inside it. It shows on hover and on keyboard focus, never takes focus, and is linked to the
 * control with `aria-describedby`, so a screen reader reads it as the description after the name. Escape hides it
 * without moving the pointer or the focus. The bubble stays while the pointer is on it. A tooltip adds a hint only: the
 * information a visitor needs must also be in the page, because touch screens show no hover and the text is not
 * reachable by every assistive technology. Not for text that is long or has links.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(mouseenter)': 'hovered.set(true)',
    '(mouseleave)': 'leave("hovered")',
    '(focusin)': 'focused.set(true)',
    '(focusout)': 'leave("focused")',
    '(document:keydown.escape)': 'dismiss($event)',
  },
  selector: 'bx-tooltip',
  styleUrl: './tooltip.scss',
  templateUrl: './tooltip.html',
})
export class Tooltip {
  /** The text of the hint. */
  public readonly text = input.required<string>();

  protected readonly id = inject(UniqueId).next('bx-tooltip');
  protected readonly hovered = signal(false);
  protected readonly focused = signal(false);
  private readonly dismissed = signal(false);
  protected readonly visible = computed(
    () => (this.hovered() || this.focused()) && !this.dismissed(),
  );

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);

    // the control may be a component with a native control inside: describe the first focusable element. The id is
    // added to the ones that are there (the hint and error of a form field), and it is put back when the control
    // rewrites the attribute, which the form field does whenever its hint or error changes.
    afterNextRender(() => {
      const target = element.querySelector(CONTROL);

      if (target === null) {
        return;
      }

      const merge = (): void => {
        const ids = tokens(target.getAttribute('aria-describedby'));

        if (!ids.includes(this.id)) {
          target.setAttribute('aria-describedby', [...ids, this.id].join(' '));
        }
      };
      const watcher = new MutationObserver(merge);

      merge();
      watcher.observe(target, { attributes: true, attributeFilter: ['aria-describedby'] });
      // the control is inside this element and goes away with it: only the observer needs to stop
      destroyRef.onDestroy(() => watcher.disconnect());
    });
  }

  protected leave(source: 'hovered' | 'focused'): void {
    this[source].set(false);

    if (!this.hovered() && !this.focused()) {
      this.dismissed.set(false);
    }
  }

  protected dismiss(event: Event): void {
    if (this.visible()) {
      // the Escape key hides the hint only, not the dialog that may contain it
      event.preventDefault();
      this.dismissed.set(true);
    }
  }
}
