import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';

import { Icon } from '../icon/icon';

import { UniqueId } from './unique-id';

/** Who names the control: the wrapper (`label`), the control with a legend (`legend`) or its own text (`none`). */
export type FieldLabelMode = 'label' | 'legend' | 'none';

/**
 * Wrapper of one form control: label, help text, error message and the required marker, with the ids wired up. The
 * control is projected (`bx-input`, `bx-textarea`, `bx-select`, `bx-search-field`, `bx-radio-group`, `bx-checkbox`,
 * `bx-switch`) and reads its id, `aria-describedby`, `aria-invalid` and `required` from this wrapper, so the label
 * names the control, the help text and the error message are read after it and an error also marks the control as
 * invalid. The error sits in a polite live region, so a message that appears later is announced.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  selector: 'bx-form-field',
  styleUrl: './form-field.scss',
  templateUrl: './form-field.html',
})
export class FormFieldWrapper {
  /** Visible label, or legend of a group; a checkbox and a switch bring their own text and ignore it. */
  public readonly label = input('');
  /** Help text below the control. */
  public readonly hint = input<string>();
  /** Error message below the control; an empty value means the field is valid. */
  public readonly error = input<string>();
  /** Id of text elsewhere on the page that also describes the control, added to `aria-describedby`. */
  public readonly describedById = input<string>();
  /** Shows the required marker and marks the control as required. */
  public readonly required = input(false);

  /** Set by the projected control. */
  public readonly labelMode = signal<FieldLabelMode>('label');

  public readonly controlId: string;
  public readonly hintId: string;
  public readonly errorId: string;
  public readonly invalid = computed(() => !!this.error());
  public readonly describedBy = computed(() => {
    const ids = [
      this.hint() ? this.hintId : '',
      this.error() ? this.errorId : '',
      this.describedById() ?? '',
    ].filter(id => id !== '');

    return ids.length > 0 ? ids.join(' ') : null;
  });

  constructor() {
    const base = inject(UniqueId).next('bx-field');

    this.controlId = `${base}-control`;
    this.hintId = `${base}-hint`;
    this.errorId = `${base}-error`;
  }
}
