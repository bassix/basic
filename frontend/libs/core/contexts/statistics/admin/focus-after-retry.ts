import { afterNextRender, effect, ElementRef, inject, Injector } from '@angular/core';

import type { UsageFeed } from './usage-feed';

/**
 * After **Try again** the button is gone and the focus with it. It goes to the heading of the figures, unless the
 * person is somewhere else by then. Call it in the constructor of the component that shows them.
 */
export function focusAfterRetry(feed: UsageFeed): void {
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const injector = inject(Injector);

  effect(() => {
    if (!feed.recovered()) return;
    feed.settle();
    afterNextRender(
      () => {
        const { activeElement, body } = host.ownerDocument;
        const heading = host.querySelector<HTMLElement>('[role="heading"]');

        if (activeElement !== null && activeElement !== body) return;
        heading?.setAttribute('tabindex', '-1');
        heading?.focus();
      },
      { injector },
    );
  });
}
