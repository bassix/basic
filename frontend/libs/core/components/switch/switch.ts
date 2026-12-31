import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { type FormCheckboxControl } from '@angular/forms/signals';

import { injectFieldBinding } from '../form-field/field-binding';

/**
 * A switch for a setting that takes effect at once: a native checkbox with `role="switch"` (a screen reader says "on"
 * or "off" instead of "checked"), drawn as a track with a thumb. The label text is the projected content. Space
 * toggles it. Bind it with `[formField]` (signal forms `FormCheckboxControl`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-switch',
  styleUrl: './switch.scss',
  templateUrl: './switch.html',
})
export class Switch implements FormCheckboxControl {
  /** Request confirmation without changing the native checkbox or its model. */
  public readonly confirm = input(false);
  public readonly requested = output<void>();
  public readonly label = input<string>();
  protected request(event: Event): void {
    if (!this.confirm()) return;
    event.preventDefault();
    this.requested.emit();
  }
  public readonly checked = model(false);
  public readonly name = input('');
  public readonly disabled = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  /** Emits when the switch loses focus (the signal forms "touched" state). */
  public readonly touch = output<void>();

  protected readonly binding = injectFieldBinding('bx-switch', this, 'none');

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  /** Moves focus to the native switch. */
  public focus(options?: FocusOptions): void {
    this.field().nativeElement.focus(options);
  }

  protected update(event: Event): void {
    this.checked.set((event.target as HTMLInputElement).checked);
  }
}
