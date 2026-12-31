import { InjectionToken } from '@angular/core';

/** The controls an extra field can render as; every type is validated again by the server (R-31-12). */
export type ContactFieldType = 'text' | 'textarea' | 'tel' | 'email' | 'select' | 'radio';

/** One option of a `select` or `radio` field: the value the server allows and the Transloco key of its label. */
export interface ContactFieldOption {
  readonly value: string;
  readonly labelKey: string;
}

/** A field a build-out adds to the contact form; its value is sent in `extra.<name>` (R-31-12). */
export interface ContactFormField {
  /** Key in `extra`, also the field name of the server-rendered form (`extra[<name>]`). */
  readonly name: string;
  /** Transloco key of the label. */
  readonly labelKey: string;
  /** The control; `text` when omitted. */
  readonly type?: ContactFieldType;
  /** The allowlist of a `select` or `radio` field; the server declares the same values. */
  readonly options?: readonly ContactFieldOption[];
  readonly required?: boolean;
  readonly autocomplete?: string;
  /** Allows `?<name>=<value>` of the page address to prefill the field, when the value is valid for it. */
  readonly prefill?: boolean;
  /** Valid initial choice; a valid URL prefill wins. Ignored for other field types. */
  readonly initial?: string;
  /**
   * The width where there is room: `1` is half a row, so that two neighbouring fields sit side by side; `2` or nothing
   * is the whole row. Presentation only: the order stays the DOM order, the server knows nothing of it.
   */
  readonly span?: 1 | 2;
}

/** The longest value of a free-text type, as the server's defaults allow it. */
const MAX_LENGTH: Readonly<Record<'text' | 'textarea' | 'tel' | 'email', number>> = {
  text: 100,
  textarea: 2000,
  tel: 30,
  email: 254,
};
const TEL = /^\+?[0-9][0-9 ()/.-]{3,29}$/;
const EMAIL = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()"]+$/;
const CONTROL = /\p{Cc}/u;

/** True when the value is acceptable: in the options of a choice, else in the format and length of the type. */
export function isValidContactValue(field: ContactFormField, value: string): boolean {
  const type = field.type ?? 'text';

  if (type === 'select' || type === 'radio') {
    return (field.options ?? []).some(option => option.value === value);
  }

  const text = value.trim();

  if (text === '' || text.length > MAX_LENGTH[type] || CONTROL.test(text)) {
    return false;
  }

  return type === 'tel' ? TEL.test(text) : type === 'email' ? EMAIL.test(text) : true;
}

/**
 * The values `?<name>=<value>` of the page address gives the fields that allow it. Only declared, prefillable fields
 * are read, and only a valid value is taken (never echoed otherwise); anything else is ignored without a trace.
 */
export function prefillContactValues(
  fields: readonly ContactFormField[],
  query: { get(name: string): string | null },
): Record<string, string> {
  const values: Record<string, string> = {};

  for (const field of fields) {
    if (
      (field.type === 'select' || field.type === 'radio') &&
      field.initial !== undefined &&
      isValidContactValue(field, field.initial)
    ) {
      values[field.name] = field.initial;
    }

    const value = field.prefill === true ? query.get(field.name) : null;

    if (value !== null && isValidContactValue(field, value)) {
      values[field.name] = value;
    }
  }

  return values;
}

/**
 * The extra fields of the contact form. The starter has none; a build-out provides its list in the app config
 * (`docs/extension-points.md`) and declares the same fields in its backend extension, which validates and stores them.
 */
export const CONTACT_FORM_FIELDS = new InjectionToken<readonly ContactFormField[]>(
  'CONTACT_FORM_FIELDS',
  { providedIn: 'root', factory: () => [] },
);
