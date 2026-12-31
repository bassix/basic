import { InjectionToken, type Type } from '@angular/core';

/** A build-out's block next to the contact form, for example its direct contacts. */
export interface ContactSidebar {
  /** The standalone component shown beside the form. */
  readonly component: Type<unknown>;
  /** Transloco key of the name of the block; it labels the complementary landmark. */
  readonly labelKey: string;
}

/**
 * The optional sidebar of the contact page. The starter has none and its page does not change; a build-out provides
 * one on the contact route (`docs/extension-points.md`). The block follows the form in the DOM, sits beside it from
 * the large breakpoint and falls below it on narrow screens, so that reading and Tab order are the same everywhere.
 */
export const CONTACT_SIDEBAR = new InjectionToken<ContactSidebar | null>('CONTACT_SIDEBAR', {
  providedIn: 'root',
  factory: () => null,
});
