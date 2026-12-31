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

/**
 * A multi-line text field: a thin wrapper around the native `textarea` with the same states as `bx-input`. It grows
 * vertically only (the user can drag it taller). Put it in a `bx-form-field`; bind it with `[formField]`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-textarea',
  styleUrl: './textarea.scss',
  templateUrl: './textarea.html',
})
export class Textarea implements FormValueControl<string> {
  public readonly value = model('');
  public readonly name = input('');
  public readonly placeholder = input('');
  public readonly rows = input(4);
  public readonly characterLimit = input<number | null>(null);
  public readonly disabled = input(false);
  public readonly readonly = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  /** Emits when the field loses focus (the signal forms "touched" state). */
  public readonly touch = output<void>();

  protected readonly binding = injectFieldBinding('bx-textarea', this);

  private readonly field = viewChild.required<ElementRef<HTMLTextAreaElement>>('field');

  constructor() {
    injectHydratedValues();
  }

  /** Moves focus to the native textarea. */
  public focus(options?: FocusOptions): void {
    this.field().nativeElement.focus(options);
  }

  protected update(event: Event): void {
    this.value.set((event.target as HTMLTextAreaElement).value);
  }
}
