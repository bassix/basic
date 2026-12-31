import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  Alert,
  Button,
  ButtonGroup,
  Checkbox,
  FormFieldWrapper,
  Input,
  PageAnchor,
  Select,
  type SelectOption,
  Textarea,
  injectLocale,
} from '@basic/components';
import { LEGAL_SLUGS } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { injectScopedTexts } from '../scoped-texts';
import { StyleguideSection } from '../section/styleguide-section';

import {
  CHOICES,
  type Choices,
  EXAMPLE_FORMS,
  EXAMPLE_STATES,
  type ExampleField,
  type ExampleForm,
  type ExampleState,
} from './form-examples';

const options = (labels: Readonly<Record<string, string>>): SelectOption[] =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** What a field shows in a state: the keys of its value (a checkbox: checked) and of its error. */
interface Shown {
  readonly value: string | null;
  readonly error: string | null;
}

/**
 * Forms: the contact, sign-in and operator forms in a chosen state, built from the form components; inert, made-up
 * values.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    Button,
    ButtonGroup,
    Checkbox,
    FormFieldWrapper,
    Input,
    NgTemplateOutlet,
    RouterLink,
    Select,
    StyleguideNotes,
    StyleguideSection,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-form-examples',
  styleUrl: './styleguide-form-examples.scss',
  templateUrl: './styleguide-form-examples.html',
})
export class StyleguideFormExamples {
  protected readonly forms = EXAMPLE_FORMS;
  protected readonly stateList = EXAMPLE_STATES;
  protected readonly anchors = inject(PageAnchor);
  protected readonly locale = injectLocale();
  protected readonly slugs = LEGAL_SLUGS;
  protected readonly notes = ['inert', 'real', 'states'].map(
    key => `styleguide.forms.examples.notes.${key}`,
  );
  private readonly legalForms = injectScopedTexts(
    'forms.examples.operator.legalForm',
    CHOICES.legalForm,
  );
  private readonly offerings = injectScopedTexts(
    'forms.examples.operator.offering',
    CHOICES.offering,
  );
  /** The options of each select of the examples, labelled in the active language. */
  private readonly choices = computed(
    (): Record<Choices, SelectOption[]> => ({
      legalForm: options(this.legalForms()),
      offering: options(this.offerings()),
    }),
  );

  /** The state of each example; an example starts empty, as a visitor finds the form. */
  protected readonly states = signal<Partial<Record<ExampleForm['id'], ExampleState>>>({});

  protected optionsOf(field: ExampleField): SelectOption[] {
    return this.choices()[field.choices ?? 'legalForm'];
  }

  protected notesOf(form: ExampleForm): readonly string[] {
    return form.note === undefined ? this.notes : [...this.notes, form.note, form.note + 'More'];
  }

  protected choose(form: ExampleForm['id'], state: ExampleState): void {
    this.states.update(states => ({ ...states, [form]: state }));
  }

  /** Empty shows nothing; field errors show the wrong value and the error where a field has one; else it is filled. */
  protected shown(field: ExampleField, state: ExampleState): Shown {
    const invalid = state === 'invalid' ? field.invalid : undefined;

    if (invalid) {
      return { value: invalid.value ?? null, error: invalid.error };
    }

    return { value: state === 'empty' ? null : (field.value ?? null), error: null };
  }
}
