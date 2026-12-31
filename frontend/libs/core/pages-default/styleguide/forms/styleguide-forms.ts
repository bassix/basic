import { NgComponentOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  Injector,
  inject,
  input,
  signal,
} from '@angular/core';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import {
  Checkbox,
  DateField,
  FormFieldWrapper,
  Input,
  type InputType,
  RadioGroup,
  type RadioOption,
  SearchField,
  Select,
  Switch,
  Textarea,
} from '@basic/components';
import { CONTACT_FORM_OPTIONS, type ContactFormOptions } from '@basic/contexts/contact';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-styleguide-contact-choices',
  imports: [RadioGroup],
  template: `<bx-radio-group [label]="label()" [options]="choices()" value="email"
    [layout]="options.radioLayout ?? 'auto'" [attr.data-density]="options.density" />`,
})
class StyleguideContactChoices {
  public readonly label = input.required<string>();
  public readonly choices = input.required<readonly RadioOption[]>();
  protected readonly options = inject(CONTACT_FORM_OPTIONS);
}

interface FieldState {
  readonly id: string;
  /** Forced state for the style guide: "hover" or "focus". */
  readonly state?: 'hover' | 'focus';
  readonly disabled?: boolean;
  readonly readonly?: boolean;
  readonly required?: boolean;
  readonly hint?: boolean;
  readonly error?: boolean;
  /** Checked state of a checkbox or switch. */
  readonly checked?: boolean;
}

const NORMAL: FieldState = { id: 'normal' };
const HOVER: FieldState = { id: 'hover', state: 'hover' };
const FOCUS: FieldState = { id: 'focus', state: 'focus' };
const DISABLED: FieldState = { id: 'disabled', disabled: true };
const READONLY: FieldState = { id: 'readonly', readonly: true };
const REQUIRED: FieldState = { id: 'required', required: true };
const HINT: FieldState = { id: 'hint', hint: true };
const ERROR: FieldState = { id: 'error', error: true };
const CHECKED: FieldState = { id: 'checked', checked: true };

/** Components: the form field wrapper with input, textarea and select, checkbox, radio, switch and search (R-22-06). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Checkbox,
    DateField,
    FormFieldWrapper,
    Input,
    MatFormField,
    MatInput,
    MatLabel,
    NgComponentOutlet,
    RadioGroup,
    SearchField,
    Select,
    StyleguideNotes,
    StyleguideSection,
    Switch,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-forms',
  styleUrl: './styleguide-forms.scss',
  templateUrl: './styleguide-forms.html',
})
export class StyleguideForms {
  public readonly optionExamples = input(false, { transform: booleanAttribute });
  protected readonly choicesComponent = StyleguideContactChoices;
  protected readonly radioExamples = (
    [
      { density: 'comfortable', radioLayout: 'row' },
      { density: 'compact', radioLayout: 'column' },
      { density: 'comfortable', radioLayout: 'auto' },
      { density: 'compact', radioLayout: 'auto' },
    ] satisfies readonly ContactFormOptions[]
  ).map((options, index) => ({
    index,
    caption: `radioLayout: '${options.radioLayout}', density: '${options.density}'`,
    testId: index < 3 ? `radio-layout-${options.radioLayout}` : 'radio-layout-auto-compact',
    injector: Injector.create({
      parent: inject(Injector),
      providers: [{ provide: CONTACT_FORM_OPTIONS, useValue: options }],
    }),
  }));

  /** The states each control shows; a state that does not apply to a control is left out (select has no read-only). */
  protected readonly states = {
    input: [NORMAL, HOVER, FOCUS, DISABLED, READONLY, REQUIRED, HINT, ERROR],
    textarea: [NORMAL, HOVER, FOCUS, DISABLED, READONLY, REQUIRED, HINT, ERROR],
    select: [NORMAL, HOVER, FOCUS, DISABLED, REQUIRED, HINT, ERROR],
    checkbox: [NORMAL, CHECKED, HOVER, FOCUS, DISABLED, REQUIRED, HINT, ERROR],
    radio: [NORMAL, HOVER, FOCUS, DISABLED, REQUIRED, HINT, ERROR],
    // a switch takes effect at once: it has no required or error state
    switch: [NORMAL, CHECKED, HOVER, FOCUS, DISABLED, HINT],
    search: [NORMAL, HOVER, FOCUS, DISABLED, REQUIRED, HINT, ERROR],
  } as const;
  protected readonly types: readonly { type: InputType; value: string; step?: string }[] = [
    { type: 'text', value: 'Ada Lovelace' },
    { type: 'email', value: 'ada@example.org' },
    { type: 'password', value: 'secret-1234' },
    { type: 'tel', value: '+49 221 4710567' },
    { type: 'url', value: 'https://example.org' },
    { type: 'number', value: '1234.5', step: 'any' },
    { type: 'date', value: '2026-10-26' },
    { type: 'time', value: '14:30' },
  ];

  protected readonly date = signal('2026-10-26');
  protected readonly reply = signal('email');
  protected readonly newsletter = signal(true);
  protected readonly terms = signal(false);
  protected readonly notifications = signal(true);
  protected readonly query = signal('');
  protected readonly searched = signal<string | null>(null);

  protected readonly fieldNotes = ['label', 'description', 'live', 'required', 'placeholder'].map(
    key => `styleguide.forms.notes.field.${key}`,
  );
  protected readonly choiceNotes = ['toggle', 'radio', 'state', 'error'].map(
    key => `styleguide.forms.notes.choice.${key}`,
  );
  protected readonly searchNotes = ['enter', 'clear', 'region'].map(
    key => `styleguide.forms.notes.search.${key}`,
  );
  protected readonly fieldCode =
    `<bx-form-field label="E-mail address" hint="We never share it." [required]="true" [error]="emailError()">
  <bx-input type="email" autocomplete="email" ariaLabel="E-mail address for the newsletter" [(value)]="email" />
</bx-form-field>

<bx-form-field label="Message">
  <bx-textarea [rows]="5" [(value)]="message" />
</bx-form-field>

<bx-form-field label="Topic">
  <bx-select placeholder="Choose a topic" [options]="topics" [(value)]="topic" />
</bx-form-field>

<bx-form-field label="Date"><bx-date-field [(value)]="date" /></bx-form-field>

<!-- with signal forms -->
<bx-input [formField]="contactForm.email" />`;
  protected readonly choiceCode =
    `<bx-checkbox [(checked)]="newsletter">Subscribe to the newsletter</bx-checkbox>

<bx-form-field label="Reply by" [required]="true">
  <bx-radio-group [options]="replies" [(value)]="reply" />
</bx-form-field>

<bx-switch [(checked)]="notifications">E-mail notifications</bx-switch>`;
  protected readonly searchCode =
    `<bx-search-field label="Search the site" placeholder="Search" (submitted)="find($event)" />`;

  protected search(text: string): void {
    this.searched.set(text);
  }
}
