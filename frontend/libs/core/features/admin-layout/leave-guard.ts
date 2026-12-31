import { inject } from '@angular/core';
import { type CanDeactivateFn } from '@angular/router';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

/** A page that may hold unsaved changes and asks before the route leaves it. */
export interface LeaveConfirmation {
  /** The route guard supplies its destination; in-page actions omit it. */
  canLeave(nextUrl?: string): boolean | Promise<boolean>;
}

/** Where sign-out, an ended session (401) and a refusal (403) lead: never held up by a question. */
const ACCESS_PAGES = /^\/(?:login|forbidden)(?:[/?#]|$)/;

/**
 * Asks the page before the route leaves it, unless nobody is signed in any more or the way leads to sign-in or the
 * refusal notice: unsaved data must never keep a page with internal details open after access ended (R-32-13).
 */
export const confirmLeave: CanDeactivateFn<LeaveConfirmation> = (page, _route, _state, next) =>
  inject(AdminSession).me() === null || ACCESS_PAGES.test(next.url)
    ? true
    : page.canLeave(next.url);
