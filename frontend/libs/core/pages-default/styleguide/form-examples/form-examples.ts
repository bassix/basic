import { OPERATOR_LEGAL_FORMS, OPERATOR_OFFERINGS } from '@basic/api';
import { type InputType } from '@basic/components';

/** The states an example form shows, in the order of its state switch. */
export const EXAMPLE_STATES = ['empty', 'filled', 'invalid', 'submitting', 'error'] as const;
export type ExampleState = (typeof EXAMPLE_STATES)[number];

/** A field of an example: name, type and autocomplete as in the real form; texts and made-up values as keys. */
export interface ExampleField {
  readonly name: string;
  readonly label: string;
  readonly hint?: string;
  readonly control?: 'textarea' | 'checkbox' | 'select';
  readonly type?: InputType;
  readonly autocomplete?: string;
  readonly required?: boolean;
  /** The text key of the made-up value when filled (a select: the chosen value). */
  readonly value?: string;
  /** With field errors: the key of the message and of the wrong value (empty without one). */
  readonly invalid?: { readonly error: string; readonly value?: string };
  /** Text key of the privacy link in the label of a checkbox. */
  readonly link?: string;
  /** A select: its choices; the value is the chosen one, its label is the text `<choices>.<value>`. */
  readonly choices?: Choices;
  /** The rows of a text area (6 without). */
  readonly rows?: number;
  /** Spans both columns of a two-column form (a text area). */
  readonly wide?: boolean;
  /** Shown but off, without a name: a copy of another field, as a role "same as owner" shows the owner. */
  readonly disabled?: boolean;
}

/** The selects of the operator form and their values (`OperatorAdminApi.rules()`). */
export const CHOICES = { legalForm: OPERATOR_LEGAL_FORMS, offering: OPERATOR_OFFERINGS } as const;
export type Choices = keyof typeof CHOICES;

/** A group of fields: a fieldset with a legend where the real form has one, in two columns from md. */
export interface ExampleGroup {
  readonly legend?: string;
  /** Text key of the ticked "same as owner" checkbox above the fields. */
  readonly sameAs?: string;
  /** A list of rows (the recipients): no frame, one column, as the real list draws it. */
  readonly list?: boolean;
  readonly fields: readonly ExampleField[];
}

/** A section of a long form: heading, an optional note, its groups. */
export interface ExampleSection {
  readonly id: string;
  readonly heading: string;
  readonly note?: string;
  readonly groups: readonly ExampleGroup[];
}

/** A complete example form: the anchor of its section, its fields, its button and the message of a refusal. */
export interface ExampleForm {
  readonly id: 'contact' | 'sign-in' | 'operator';
  readonly texts: string;
  /** The fields of a short form, or the sections of a long one. */
  readonly fields?: readonly ExampleField[];
  readonly sections?: readonly ExampleSection[];
  /** The width of the real form: a column of reading width, or the two columns of the admin mode "form". */
  readonly wide?: boolean;
  /** Text key of a note of this example besides the common ones. */
  readonly note?: string;
  readonly submit: string;
  readonly icon?: 'send';
  readonly refused: { readonly title: string; readonly text?: string };
  /** Text key of the message above the button when fields are marked. */
  readonly marked?: string;
  readonly disabledWhileSending?: boolean;
  /** Text key of the link below the form; the example's stays on the example. */
  readonly link?: string;
  readonly code: string;
}

const T = 'styleguide.forms.examples';

const field = (name: string, label: string, rest: Partial<ExampleField> = {}): ExampleField => ({
  name,
  label,
  value: `${T}.values.${name}`,
  ...rest,
});
/** A required field; with field errors it shows `error` and holds the wrong value `value` (or nothing). */
const fails = (error: string, value?: string): Partial<ExampleField> => ({
  required: true,
  invalid: { error, value: value && `${T}.values.${value}` },
});
const REQUIRED = fails('contact.error.required');

/** The contact form of the website (libs/core/contexts/contact/public). */
const CONTACT: ExampleForm = {
  id: 'contact',
  texts: `${T}.contact`,
  fields: [
    field('name', 'contact.form.name', { autocomplete: 'name', ...REQUIRED }),
    field('email', 'contact.form.email', {
      type: 'email',
      autocomplete: 'email',
      ...fails('contact.error.email', 'emailWrong'),
    }),
    field('subject', 'contact.form.subject'),
    field('message', 'contact.form.message', { control: 'textarea', ...REQUIRED }),
  ],
  submit: 'contact.form.submit',
  disabledWhileSending: true,
  icon: 'send',
  refused: { title: 'contact.error.failed.title', text: 'contact.error.failed.text' },
  code: `// CONTACT_FORM_OPTIONS (presentation only):
// { fieldGap: 'compact' | 'default' | 'roomy',
//   nameEmailRow: 'sm' | 'md' | 'lg' | 'never' }
<!-- libs/core/contexts/contact/public/contact-page/contact-page.html -->
<bx-contact-form />`,
};

/** The sign-in page of the admin (libs/core/contexts/accounts/admin/auth). */
const SIGN_IN: ExampleForm = {
  id: 'sign-in',
  texts: `${T}.signIn`,
  fields: [
    field('email', `${T}.signIn.email`, {
      type: 'email',
      autocomplete: 'username',
      ...fails(`${T}.signIn.error.email`, 'emailWrong'),
    }),
    field('password', `${T}.signIn.password`, {
      type: 'password',
      autocomplete: 'current-password',
      ...fails(`${T}.signIn.error.password`),
    }),
  ],
  submit: `${T}.signIn.submit`,
  link: `${T}.signIn.forgot`,
  refused: { title: `${T}.signIn.refused.title`, text: `${T}.signIn.refused.text` },
  code: `// apps/admin/src/app/app.routes.ts: the page in the auth shell
{ path: 'login', component: AdminLogin }`,
};

const O = `${T}.operator`;
/** A field of the operator form: label `field.<name>`, made-up value `values.<name>`. */
const op = (name: string, rest: Partial<ExampleField> = {}): ExampleField => ({
  name,
  label: `${O}.field.${name}`,
  value: `${O}.values.${name}`,
  ...rest,
});
const needed = { required: true } as const;
// an optional field the made-up record leaves empty
const empty = { value: undefined } as const;
const mail = { type: 'email' } as const;
const tel = { type: 'tel' } as const;
const markedAs = (error: string, value?: string): Partial<ExampleField> => ({
  required: true,
  invalid: { error: `${O}.error.${error}`, value: value && `${O}.values.${value}` },
});
const person = (prefix: string): ExampleField[] =>
  ['name', 'address', 'email', 'phone'].map(key => ({
    name: `${prefix}.${key}`,
    label: `${O}.person.${key}`,
    value: `${O}.values.owner.${key}`,
    type: key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text',
    ...(prefix === 'owner' && key === 'name' ? needed : {}),
  }));
const fields = (...list: ExampleField[]): ExampleGroup[] => [{ fields: list }];
const section = (id: string, groups: ExampleGroup[], note?: string): ExampleSection => ({
  id,
  heading: `${O}.section.${id}`,
  note: note && `${O}.internalNote`,
  groups,
});
const recipients = (list: string): ExampleGroup => ({
  legend: `${O}.field.${list}`,
  list: true,
  fields: [
    {
      name: `${list}.0`,
      label: `${O}.recipient`,
      type: 'email',
      value: list === 'moderationRecipients' ? undefined : `${O}.values.${list}`,
    },
  ],
});

/**
 * The operator page (libs/core/contexts/website/admin/operator) with a fictional record of a GmbH with a company
 * website, no representative, the contact person "same as owner"; the shown fields and their requirements follow.
 */
const OPERATOR: ExampleForm = {
  id: 'operator',
  texts: O,
  wide: true,
  note: `${O}.note`,
  sections: [
    section(
      'company',
      fields(
        op('legalName', { autocomplete: 'organization', ...markedAs('required') }),
        op('tradeName', { autocomplete: 'off' }),
        op('legalForm', {
          control: 'select',
          choices: 'legalForm',
          value: 'gmbh',
          wide: true,
          ...needed,
        }),
        op('offering', { control: 'select', choices: 'offering', value: 'company', ...needed }),
      ),
    ),
    section('people', [
      { legend: `${O}.role.owner`, fields: person('owner') },
      {
        legend: `${O}.role.contactPerson`,
        sameAs: `${O}.sameAsOwner`,
        fields: person('owner').map(({ label, value }) => ({
          name: '',
          label,
          value,
          disabled: true,
        })),
      },
    ]),
    section(
      'address',
      fields(
        op('street', { autocomplete: 'address-line1', ...needed }),
        op('houseNumber', { autocomplete: 'off', ...needed }),
        op('addressSuffix', { autocomplete: 'address-line2', ...empty }),
        op('postalCode', { autocomplete: 'postal-code', ...needed }),
        op('city', { autocomplete: 'address-level2', ...needed }),
        op('region', { autocomplete: 'address-level1', ...empty }),
        op('countryCode', { autocomplete: 'country', ...needed }),
      ),
    ),
    section(
      'publicContacts',
      fields(
        op('publicEmail', {
          ...mail,
          autocomplete: 'off',
          ...markedAs('email', 'publicEmailWrong'),
        }),
        op('publicPhone', { ...tel, autocomplete: 'off', ...needed }),
        op('mobile', { ...tel, autocomplete: 'off', ...empty }),
        op('whatsapp', { ...tel, autocomplete: 'off', ...empty }),
        op('fax', { ...tel, autocomplete: 'off', ...empty }),
        op('website', {
          type: 'url',
          autocomplete: 'off',
          invalid: { error: `${O}.error.pattern`, value: `${O}.values.websiteWrong` },
        }),
      ),
    ),
    section(
      'internal',
      ['contactRecipients', 'systemRecipients', 'moderationRecipients'].map(recipients),
      'note',
    ),
    section(
      'transport',
      fields(
        ...['fromAddress', 'bounceAddress', 'publicReplyAddress'].map(name =>
          op(name, { ...mail, autocomplete: 'off' }),
        ),
      ),
      'note',
    ),
    section(
      'legal',
      fields(
        op('registerCourt', { autocomplete: 'off', ...needed }),
        op('registerNumber', { autocomplete: 'off', ...needed }),
        op('vatId', { autocomplete: 'off' }),
        ...['economicId', 'supervisoryAuthority'].map(name =>
          op(name, { autocomplete: 'off', ...empty }),
        ),
        op('professionalInfo', { control: 'textarea', rows: 3, wide: true, ...empty }),
        op('dpoName', { autocomplete: 'off', ...empty }),
        op('dpoEmail', { ...mail, autocomplete: 'off', ...empty }),
        op('hostingProvider', { autocomplete: 'off', ...needed }),
        op('hostingCountry', { autocomplete: 'off', ...needed }),
      ),
    ),
    {
      ...section(
        'developer',
        fields(
          op('developerCompany', { autocomplete: 'off', ...empty }),
          op('developerStreet', { autocomplete: 'off', ...empty }),
          op('developerPostalCode', { autocomplete: 'off', ...empty }),
          op('developerCity', { autocomplete: 'off', ...empty }),
          op('developerCountryCode', { autocomplete: 'off', ...empty }),
          op('developerPhone', {
            ...tel,
            autocomplete: 'off',
            ...empty,
            hint: `${O}.hint.developerPhone`,
          }),
          op('developerEmail', { ...mail, autocomplete: 'off', ...empty }),
          op('developerUrl', {
            type: 'url',
            autocomplete: 'off',
            ...empty,
            hint: `${O}.hint.developerUrl`,
          }),
        ),
      ),
      note: `${O}.developerNote`,
    },
  ],
  submit: `${O}.save`,
  marked: `${O}.invalid`,
  refused: { title: `${O}.saveFailed` },
  code: `// apps/admin/src/app/app.routes.ts: the page in the admin frame, mode "form"
{ path: 'operator', loadComponent: () => import('@basic/contexts/website/admin/operator').then(m => m.AdminOperator) }`,
};

export const EXAMPLE_FORMS: readonly ExampleForm[] = [CONTACT, SIGN_IN, OPERATOR];
