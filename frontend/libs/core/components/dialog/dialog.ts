import { DOCUMENT } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { UniqueId } from '../form-field/unique-id';
import { IconButton } from '../icon-button/icon-button';

// Sibling dialogs can open in any order. DOM order does not describe the browser's top layer.
const modals = new Set<HTMLDialogElement>();

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog on the native `<dialog>` element: `showModal()` makes the page behind it inert, keeps Tab inside the
 * dialog and closes it on Escape. The dialog is named by its heading. Bind `open` (two-way) to show and hide it.
 * When it closes, focus returns to the element that had it when the dialog opened, normally the button that opened
 * it. Focus moves into the dialog on open (the first focusable element, normally the close button); put `autofocus`
 * on another element to start there. The backdrop does not close the dialog, so a click next to a form never loses
 * input.
 *
 * Project the content as it is and the buttons with the attribute `dialog-actions`. The dialog opens only in the
 * browser: nothing is shown in the server-rendered page. An outline above the actions indicates content below
 * the scroll position and disappears at the end.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onKeydown($event)' },
  imports: [IconButton, TranslocoPipe],
  selector: 'bx-dialog',
  styleUrl: './dialog.scss',
  templateUrl: './dialog.html',
})
export class Dialog {
  /** The title; it is the accessible name of the dialog. */
  public readonly initialFocus = input<string>();
  public readonly heading = input.required<string>();
  /** Optional stable accessible name when a visible heading changes during keyboard navigation. */
  public readonly label = input<string>();
  /** Id of the text that describes the dialog: one line, such as the consequence a confirmation names first. */
  public readonly describedBy = input<string>();
  public readonly open = model(false);
  /** Emitted after native close handling and the normal opener focus restoration. */
  public readonly closed = output<void>();
  /** A nested editor may keep its drawer open while asking about unsaved changes. Programmatic closes bypass it. */
  public readonly closeGuard = input<(() => boolean | Promise<boolean>) | null>(null);
  private closePending = false;
  /**
   * While true the user cannot dismiss the dialog: the cross is off, and Escape, also twice in a row, leaves it open.
   * For a confirmation whose request is running; closing by `open` still works.
   */
  public readonly locked = input(false);
  /** Optional larger work area; confirmations keep the default compact size. */
  public readonly size = input<'default' | 'large' | 'content'>('default');
  /**
   * `end` makes a drawer at the right edge (see `bx-drawer`), `start` one at the left edge (the admin navigation),
   * `fullscreen` an overlay over the whole page.
   */
  public readonly placement = input<'center' | 'start' | 'end' | 'fullscreen'>('center');

  protected readonly uid = inject(UniqueId).next('bx-dialog');

  protected readonly contentBelow = signal(false);
  private readonly scrollRegion = viewChild.required<ElementRef<HTMLElement>>('scrollRegion');
  private readonly header = viewChild.required<ElementRef<HTMLElement>>('header');
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly document = inject(DOCUMENT);
  private opener: HTMLElement | null = null;

  constructor() {
    // runs in the browser only, after the view exists
    afterRenderEffect(() => {
      const element = this.dialog().nativeElement;
      const wanted = this.open();

      if (wanted && !element.open) {
        const active = this.document.activeElement;

        this.opener = active instanceof HTMLElement ? active : null;
        element.showModal();

        const initial = this.initialFocus();
        if (initial) element.querySelector<HTMLElement>(initial)?.focus();

        // Chromium may choose the new scroll container before its first control. Preserve an
        // explicitly focused field, but keep the existing close-button-first keyboard order.
        if (
          !element.contains(this.document.activeElement) ||
          this.document.activeElement === element.querySelector('.scroll-region')
        ) {
          (
            element.querySelector<HTMLElement>('header button') ??
            element.querySelector<HTMLElement>(FOCUSABLE) ??
            element
          ).focus();
        }
      } else if (!wanted && element.open) {
        element.close();
      }
    });

    afterRenderEffect(onCleanup => {
      if (!this.open()) return;
      const element = this.dialog().nativeElement;
      modals.add(element);
      const bodyEscape = (event: KeyboardEvent): void => {
        if (event.target === this.document.body) this.onKeydown(event);
      };
      this.document.addEventListener('keydown', bodyEscape);
      onCleanup(() => this.document.removeEventListener('keydown', bodyEscape));
      onCleanup(() => modals.delete(element));
      this.updateScrollCue();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => this.updateScrollCue());
      observer.observe(this.scrollRegion().nativeElement);
      observer.observe(this.header().nativeElement);
      observer.observe(this.body().nativeElement);
      onCleanup(() => observer.disconnect());
    });
  }

  protected updateScrollCue(): void {
    const region = this.scrollRegion().nativeElement;
    // scrollTop can be fractional; a sub-pixel remainder is already the end.
    this.contentBelow.set(region.scrollHeight - region.clientHeight - region.scrollTop > 1);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const element = this.dialog().nativeElement;
    const stack = [...modals].filter(dialog => dialog.open);
    if (stack.at(-1) !== element || !(event.target instanceof Element)) return;
    if (event.target !== this.document.body && event.target.closest('dialog') !== element) return;

    // Holding Escape on a form must not dismiss the question it just opened.
    const held = event.repeat && stack.some(dialog => dialog.getAttribute('closedby') === 'none');
    if (!held && !this.closeGuard() && !this.locked()) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void this.requestClose();
  }

  protected onCancel(event: Event): void {
    if (event.cancelable) {
      event.preventDefault();
      void this.requestClose();
      return;
    }

    if (!this.closeGuard() && !this.locked()) return;

    // Browsers without closedby can force a native close. Restore the modal stack before
    // handling that close, without replacing an answer that is still pending.
    this.dialog().nativeElement.addEventListener('close', () => this.restoreStack(), {
      capture: true,
      once: true,
    });
  }

  private restoreStack(): void {
    if (!this.open()) return;
    const element = this.dialog().nativeElement;
    const focus = this.document.activeElement;
    const stack = [...modals];
    const questions = stack.slice(stack.indexOf(element) + 1).filter(dialog => dialog.open);
    element.showModal();
    for (const above of questions) {
      // Moving an open modal to the top requires a temporary native close.
      above.addEventListener('close', close => close.stopImmediatePropagation(), {
        capture: true,
        once: true,
      });
      above.close();
      above.showModal();
    }
    if (focus instanceof HTMLElement && questions.some(dialog => dialog.contains(focus)))
      focus.focus();
    if (!questions.length) void this.requestClose();
  }

  protected async requestClose(): Promise<void> {
    if (this.closePending || this.locked()) return;
    this.closePending = true;
    try {
      if ((await this.closeGuard()?.()) ?? true) this.open.set(false);
    } finally {
      this.closePending = false;
    }
  }

  /** The dialog has closed, by `open = false` or by the Escape key. */
  protected onClosed(): void {
    const element = this.dialog().nativeElement;
    if (element.open) return;
    if (this.open() && this.locked()) {
      this.restoreStack();
      return;
    }
    this.closePending = false;
    this.open.set(false);

    if (this.opener?.isConnected) {
      this.opener.focus();
    }

    this.opener = null;
    this.closed.emit();
  }
}
