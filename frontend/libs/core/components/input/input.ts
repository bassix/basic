import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { type FormValueControl } from '@angular/forms/signals';

import { injectFieldBinding } from '../form-field/field-binding';
import { injectHydratedValues } from '../form-field/hydrated-values';

/** The native input types the component offers (checkbox, radio, file and the like have their own components). */
export type InputType =
  | 'text'
  | 'email'
  | 'password'
  | 'tel'
  | 'url'
  | 'number'
  | 'date'
  | 'time'
  | 'datetime-local';

/**
 * A single-line text field: a thin wrapper around the native `input`, outlined, with the states normal, hover, focus,
 * disabled, read-only, invalid and required. Put it in a `bx-form-field`, which gives it the label, the help text and
 * the error message. It is a signal forms control (`FormValueControl<string>`): bind it with `[formField]`. The value
 * is always a string, also for `number` and `date`. The `data-state` attribute forces "hover" or "focus" for the
 * style guide; real pages leave it out.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-input',
  styleUrl: './input.scss',
  templateUrl: './input.html',
})
export class Input implements FormValueControl<string> {
  public readonly value = model('');
  public readonly type = input<InputType>('text');
  public readonly name = input('');
  public readonly placeholder = input('');
  public readonly characterLimit = input<number | null>(null);
  /** Step of a `number`, `date` or `time` field; "any" allows decimals such as 1234.5. */
  public readonly step = input<number | string>();
  public readonly autocomplete = input<string>();
  /** Accessible name including the visible label when the field needs extra context. */
  public readonly ariaLabel = input<string>();
  public readonly disabled = input(false);
  public readonly readonly = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  /** Emits when the field loses focus (the signal forms "touched" state). */
  public readonly touch = output<void>();

  protected readonly binding = injectFieldBinding('bx-input', this);

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  constructor() {
    injectHydratedValues();
  }

  /** Moves focus to the native input (signal forms use this to focus a field with an error). */
  public focus(options?: FocusOptions): void {
    this.field().nativeElement.focus(options);
  }

  protected update(event: Event): void {
    this.value.set((event.target as HTMLInputElement).value);
  }
}
