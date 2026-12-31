import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type FieldState, type FieldTree, FormField } from '@angular/forms/signals';
import { Checkbox, FormFieldWrapper, Input } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { fieldErrorKey } from './field-error';
import { PERSON_DETAILS, type PersonDraft } from './operator-draft';

/**
 * One person role (R-32-21): name, address, e-mail and phone. With `owner` set the role offers "same as owner"; while
 * it is ticked the fields are disabled and show the owner's values, and unticking starts an independent copy of them.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Checkbox, FormField, FormFieldWrapper, Input, TranslocoPipe],
  selector: 'bx-person-fieldset',
  styleUrl: './person-fieldset.scss',
  templateUrl: './person-fieldset.html',
})
export class PersonFieldset {
  public readonly person = input.required<FieldTree<PersonDraft>>();
  public readonly owner = input<FieldTree<PersonDraft>>();
  public readonly legend = input.required<string>();

  protected readonly details = PERSON_DETAILS;
  protected readonly sameAs = computed(
    () => this.owner() !== undefined && this.person().sameAsOwner().value(),
  );

  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);

  protected error(state: FieldState<unknown>): string | undefined {
    const key = fieldErrorKey(state);

    this.lang();

    return key === undefined ? undefined : this.transloco.translate(key);
  }

  protected ownerValue(key: (typeof PERSON_DETAILS)[number]): string {
    return this.owner()?.[key]().value() ?? '';
  }

  protected setSameAs(checked: boolean): void {
    const person = this.person();

    if (!checked) {
      for (const key of PERSON_DETAILS) {
        person[key]().value.set(this.ownerValue(key));
      }
    }

    person.sameAsOwner().value.set(checked);
  }
}
