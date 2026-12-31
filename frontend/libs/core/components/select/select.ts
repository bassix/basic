import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { type FormValueControl } from '@angular/forms/signals';

import { injectFieldBinding } from '../form-field/field-binding';
import { injectHydratedValues } from '../form-field/hydrated-values';
import { Icon } from '../icon/icon';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

/**
 * A drop-down list: the native `select` (so the list, the keyboard and the mobile pickers come from the platform)
 * with the outlined look and a chevron. Put it in a `bx-form-field`; bind it with `[formField]`. `placeholder` adds a
 * first, empty option such as "Choose a topic" that is not a valid choice. Without a placeholder the same empty option
 * appears while the value is empty or unknown, so the native select never shows a choice that the model does not hold.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  selector: 'bx-select',
  styleUrl: './select.scss',
  templateUrl: './select.html',
})
export class Select implements FormValueControl<string> {
  public readonly value = model('');
  public readonly options = input.required<readonly SelectOption[]>();
  public readonly autocomplete = input<string>();
  public readonly name = input('');
  public readonly placeholder = input('');
  public readonly disabled = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  /** Emits when the field loses focus (the signal forms "touched" state). */
  public readonly touch = output<void>();

  protected readonly binding = injectFieldBinding('bx-select', this);
  /** An empty or unknown value shows the empty first option: the select and the model say the same. */
  protected readonly unselected = computed(
    () => !this.options().some(option => option.value === this.value()),
  );

  /** The full text of the chosen option: a narrow select ends its text with an ellipsis, the title shows the rest. */
  protected readonly selectedLabel = computed(
    () => this.options().find(option => option.value === this.value())?.label ?? null,
  );

  private readonly field = viewChild.required<ElementRef<HTMLSelectElement>>('field');

  constructor() {
    injectHydratedValues();
  }

  /** Moves focus to the native select. */
  public focus(options?: FocusOptions): void {
    this.field().nativeElement.focus(options);
  }

  protected update(event: Event): void {
    this.value.set((event.target as HTMLSelectElement).value);
  }
}
