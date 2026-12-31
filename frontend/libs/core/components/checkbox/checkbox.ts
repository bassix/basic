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
import { injectHydratedValues } from '../form-field/hydrated-values';

/**
 * A checkbox with its label: the native `input type="checkbox"` inside a `label`, so the whole row is the click
 * target and the text is the accessible name. The label text is the projected content. In a `bx-form-field` the
 * wrapper adds the help text and the error message but not a second label. Bind it with `[formField]` (signal forms
 * `FormCheckboxControl`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-checkbox',
  styleUrl: './checkbox.scss',
  templateUrl: './checkbox.html',
})
export class Checkbox implements FormCheckboxControl {
  public readonly checked = model(false);
  /** Some of what the checkbox stands for is chosen: the third state, shown by the browser and announced as "mixed". */
  public readonly indeterminate = input(false);
  public readonly name = input('');
  public readonly disabled = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  /** Aligns a wrapping label to its first line and keeps the required marker with the text. */
  public readonly multiline = input(false);
  /** Emits when the checkbox loses focus (the signal forms "touched" state). */
  public readonly touch = output<void>();

  protected readonly binding = injectFieldBinding('bx-checkbox', this, 'none');

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  constructor() {
    injectHydratedValues();
  }

  /** Moves focus to the native checkbox. */
  public focus(options?: FocusOptions): void {
    this.field().nativeElement.focus(options);
  }

  protected update(event: Event): void {
    this.checked.set((event.target as HTMLInputElement).checked);
  }
}
