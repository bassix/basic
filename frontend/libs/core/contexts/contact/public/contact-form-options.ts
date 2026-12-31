import { InjectionToken, isDevMode } from '@angular/core';

import { type ContactFormField } from './contact-form-fields';

export type ContactFormSlot =
  | 'name'
  | 'email'
  | 'subject'
  | 'message'
  | 'attachments'
  | `extra.${string}`;

/** Presentation only; validation and the no-JS adapter keep their existing rules. */
export interface ContactFormOptions {
  readonly order?: readonly ContactFormSlot[];
  readonly subject?: boolean;
  readonly surface?: 'filled' | 'outlined';
  readonly density?: 'comfortable' | 'compact';
  /** Vertical token gap; default retains the gap selected by density. */
  readonly fieldGap?: 'compact' | 'default' | 'roomy';
  /** Viewport breakpoint for a shared identity row; unset retains the intrinsic wrapping. */
  readonly nameEmailRow?: 'sm' | 'md' | 'lg' | 'never';
  /** Auto follows density; an explicit layout takes precedence. */
  readonly radioLayout?: 'auto' | 'column' | 'row';
}

export const CONTACT_FORM_OPTIONS = new InjectionToken<ContactFormOptions>('CONTACT_FORM_OPTIONS', {
  providedIn: 'root',
  factory: () => ({}),
});

/** Listed fields come first; omitted fields follow, so an incomplete order never loses a field. */
export function resolveContactFormOrder(
  fields: readonly ContactFormField[],
  options: ContactFormOptions,
  attachments: boolean,
): ContactFormSlot[] {
  const defaults: ContactFormSlot[] = [
    'name',
    'email',
    ...(options.subject === false ? [] : (['subject'] as const)),
    'message',
    ...fields.map(field => `extra.${field.name}` as const),
    ...(attachments ? (['attachments'] as const) : []),
  ];
  const result: ContactFormSlot[] = [];

  for (const slot of options.order ?? []) {
    if (!defaults.includes(slot) || result.includes(slot)) {
      if (isDevMode())
        console.warn(`Contact form order: skipped unavailable or duplicate slot "${slot}".`);
    } else {
      result.push(slot);
    }
  }

  return [...result, ...defaults.filter(slot => !result.includes(slot))];
}
