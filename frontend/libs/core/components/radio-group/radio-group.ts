import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  inject,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { type FormValueControl } from '@angular/forms/signals';

import { injectFieldBinding } from '../form-field/field-binding';
import { injectHydratedValues } from '../form-field/hydrated-values';
import { UniqueId } from '../form-field/unique-id';

export interface RadioOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

/**
 * A group of radio buttons: native radio inputs with one `name` in a `fieldset` with `role="radiogroup"`, so the
 * browser provides the single tab stop and the arrow keys. The legend is the label of the surrounding `bx-form-
 * field`, or the `label` input when the group stands alone. Bind it with `[formField]`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-layout]': 'layout()' },
  selector: 'bx-radio-group',
  styleUrl: './radio-group.scss',
  templateUrl: './radio-group.html',
})
export class RadioGroup implements FormValueControl<string> {
  public readonly value = model('');
  public readonly options = input.required<readonly RadioOption[]>();
  /** Legend when the group is used without `bx-form-field`. */
  public readonly label = input('');
  public readonly name = input('');
  public readonly layout = input<'auto' | 'column' | 'row'>('auto');
  public readonly disabled = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  /** Emits when focus leaves the group (the signal forms "touched" state). */
  public readonly touch = output<void>();

  protected readonly binding = injectFieldBinding('bx-radio-group', this, 'legend');
  protected readonly groupName = inject(UniqueId).next('bx-radio');

  private readonly group = viewChild.required<ElementRef<HTMLFieldSetElement>>('group');

  constructor() {
    injectHydratedValues();
  }

  /** Moves focus to the checked radio, or to the first enabled one when none is checked. */
  public focus(options?: FocusOptions): void {
    const root = this.group().nativeElement;
    const target =
      root.querySelector<HTMLInputElement>('input:checked:not(:disabled)') ??
      root.querySelector<HTMLInputElement>('input:not(:disabled)');

    target?.focus(options);
  }

  protected legend(): string {
    return this.binding.wrapped ? this.binding.label() : this.label();
  }

  protected select(value: string): void {
    this.value.set(value);
  }

  protected leave(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;

    if (next === null || !(event.currentTarget as HTMLElement).contains(next)) {
      this.touch.emit();
    }
  }
}
