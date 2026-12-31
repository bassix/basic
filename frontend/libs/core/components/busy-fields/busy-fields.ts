import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  inject,
  input,
} from '@angular/core';

/**
 * The fields of a form while its request runs: locked, so nothing is typed or chosen that the request does not carry
 * and its answer would throw away. It wraps the fields and takes no place in the layout. A locked field loses the
 * focus in the browser; it gets it back once the request has ended, unless the focus went somewhere else meanwhile.
 * The submit button stays outside and says "Loading".
 */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector -- the native fieldset does the locking
  selector: 'fieldset[bxBusyFields]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<ng-content />',
  styles: ':host { display: contents; }',
  host: {
    '[disabled]': 'bxBusyFields()',
    '[attr.aria-busy]': "bxBusyFields() ? 'true' : null",
    '(focusin)': 'held = $event.target',
    '(focusout)': 'left($event)',
  },
})
export class BusyFields {
  public readonly bxBusyFields = input.required<boolean>();
  protected held: EventTarget | null = null;
  private readonly document = inject(DOCUMENT);
  private wasBusy = false;

  constructor() {
    afterRenderEffect(() => {
      const busy = this.bxBusyFields();
      if (this.wasBusy && !busy) this.giveBack();
      this.wasBusy = busy;
    });
  }

  /** The person moved to another element; a field that is locked away names no other one. */
  protected left(event: FocusEvent): void {
    if (event.relatedTarget) this.held = null;
  }

  private giveBack(): void {
    const active = this.document.activeElement;
    // A dialog takes the focus of a locked field to itself.
    const nowhere = !active || active === this.document.body || active.tagName === 'DIALOG';
    if (nowhere && this.held instanceof HTMLElement && this.held.isConnected) this.held.focus();
  }
}
