import { NgTemplateOutlet } from '@angular/common';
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
import { TranslocoPipe } from '@jsverse/transloco';

import { injectFieldBinding } from '../form-field/field-binding';
import { injectHydratedValues } from '../form-field/hydrated-values';
import { Icon } from '../icon/icon';

/**
 * A search field: a `search` landmark with a form, a native text input, a clear button that shows once there is text
 * and the submit button. Enter submits through the native form; `submitted` emits the text. The label is required and
 * visually hidden (the field has no visible label, the button names the job). In a `bx-form-field` the wrapper's
 * label is used.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, NgTemplateOutlet, TranslocoPipe],
  selector: 'bx-search-field',
  styleUrl: './search-field.scss',
  templateUrl: './search-field.html',
})
export class SearchField implements FormValueControl<string> {
  /** Use the owner's form instead of nesting a form. */
  public readonly embedded = input(false);
  public readonly value = model('');
  /** Accessible name of the field, such as "Search the site"; it also names the search landmark. */
  public readonly label = input.required<string>();
  /** Name of the search landmark when it must differ from the label (several search fields on one page). */
  public readonly landmarkLabel = input<string>();
  public readonly name = input('');
  public readonly placeholder = input('');
  /** Longest text the input accepts. */
  public readonly maxlength = input<number>();
  public readonly disabled = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  /** Emits the text when the visitor submits the search. */
  public readonly submitted = output<string>();
  /** Emits when the field loses focus (the signal forms "touched" state). */
  public readonly touch = output<void>();

  protected readonly binding = injectFieldBinding('bx-search', this);

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  constructor() {
    injectHydratedValues();
  }

  /** Moves focus to the native search input. */
  public focus(options?: FocusOptions): void {
    this.field().nativeElement.focus(options);
  }

  protected update(event: Event): void {
    this.value.set((event.target as HTMLInputElement).value);
  }

  public submit(event: Event): void {
    event.preventDefault();
    this.submitted.emit(this.value());
  }

  protected clear(input: HTMLInputElement): void {
    this.value.set('');
    input.focus();
  }
}
