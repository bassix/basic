import { DOCUMENT } from '@angular/common';
import { ApplicationRef, afterNextRender, inject } from '@angular/core';

import { injectHydratedValues } from './hydrated-values';

/** Restore server controls before releasing the entry page's pending submission, once per app. */
export function injectHydratedSubmit(): void {
  const document = inject(DOCUMENT);
  const app = inject(ApplicationRef);
  injectHydratedValues();
  afterNextRender({
    read: () => {
      // Initial navigation may still be loading a routed form after the root's first render.
      void app.whenStable().then(() => document.dispatchEvent(new Event('bx-forms-ready')));
    },
  });
}
