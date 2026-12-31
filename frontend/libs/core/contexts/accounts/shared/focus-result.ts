import { type DestroyRef } from '@angular/core';

/**
 * Runs once an answer is on the page. An action says where the focus goes before it releases its form, so the first
 * turn lets the form open and show its errors, the second one acts on that.
 */
export function afterAnswer(destroy: DestroyRef, run: () => void): void {
  setTimeout(() =>
    setTimeout(() => {
      if (!destroy.destroyed) run();
    }),
  );
}

/** Wait for the field errors or outcome to render before moving focus; never focus a departed form. */
export function focusResult(host: HTMLElement, destroy: DestroyRef, selector: string): void {
  afterAnswer(destroy, () => {
    const target = host.querySelector<HTMLElement>(selector);
    // A field keeps its place in the tab order; only a message or a heading needs one to take the focus.
    if (!target?.matches('input, select, textarea')) target?.setAttribute('tabindex', '-1');
    target?.focus();
  });
}
