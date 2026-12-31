import { type Signal, computed, inject } from '@angular/core';

import { type FieldLabelMode, FormFieldWrapper } from './form-field';
import { UniqueId } from './unique-id';

/** What a control takes over from the surrounding `bx-form-field` (or from itself when it stands alone). */
export interface FieldBinding {
  /** Id of the native control, the target of the label. */
  readonly id: string;
  /** Ids of the help text and the error message, or null. */
  readonly describedBy: Signal<string | null>;
  /**
   * In a `bx-form-field` true while it shows an error message, so the error border never comes without its message:
   * `[formField]` fills the control's own `invalid` input with the raw validity, which is true for an empty required
   * field before anybody typed or left it. A control without a wrapper follows its own `invalid` input.
   */
  readonly invalid: Signal<boolean>;
  readonly required: Signal<boolean>;
  /** Text of the wrapper's label, for a control that renders it as its legend. */
  readonly label: Signal<string>;
  /** True when a `bx-form-field` surrounds the control. */
  readonly wrapped: boolean;
}

/**
 * Call in the constructor or a field initializer of a control. `mode` tells the wrapper who names the control.
 * Without a wrapper the control gets its own id and the values of its own inputs.
 */
export function injectFieldBinding(
  prefix: string,
  own: { invalid: Signal<boolean>; required: Signal<boolean> },
  mode: FieldLabelMode = 'label',
): FieldBinding {
  const field = inject(FormFieldWrapper, { optional: true });
  const id = field?.controlId ?? inject(UniqueId).next(prefix);

  field?.labelMode.set(mode);

  return {
    id,
    describedBy: computed(() => field?.describedBy() ?? null),
    invalid: computed(() => (field === null ? own.invalid() : field.invalid())),
    required: computed(() => own.required() || (field?.required() ?? false)),
    label: computed(() => field?.label() ?? ''),
    wrapped: field !== null,
  };
}
