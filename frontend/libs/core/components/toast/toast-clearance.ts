import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from '@angular/core';

import { ToastService } from './toast-service';

/**
 * The space a bar takes at the bottom of a viewport of the given height: from its top edge down, while that edge lies
 * in the lower half of the viewport (a sticky action bar, or the bar of a short form near the bottom); 0 otherwise, so
 * a bar higher up never pushes the toasts out of the viewport.
 */
export function clearanceOf(top: number, viewportHeight: number): number {
  return top >= viewportHeight / 2 && top < viewportHeight ? viewportHeight - top : 0;
}

/**
 * Put on a form's sticky action bar: the toast region keeps the space of the bar free, so a toast appears above the
 * bar and never covers its primary action (issue 462). Measured in the browser on scroll, resize and when the bar or
 * its form changes its size (an alert, a wrapped row, an error below a field); the space is released when the bar
 * leaves the page.
 */
@Directive({ selector: '[bxToastClearance]' })
export class ToastClearance {
  constructor() {
    const toasts = inject(ToastService);
    const bar = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      const view = bar.ownerDocument.defaultView;

      if (view === null) {
        return;
      }

      let frame = 0;
      const measure = (): void => {
        frame = 0;
        toasts.setClearance(clearanceOf(bar.getBoundingClientRect().top, view.innerHeight));
      };
      const schedule = (): void => {
        frame ||= view.requestAnimationFrame(measure);
      };
      const resized =
        typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
      const options: AddEventListenerOptions = { capture: true, passive: true };

      // the bar of a short form moves when the fields above it grow or shrink (an error below a field)
      resized?.observe(bar);

      if (bar.parentElement !== null) {
        resized?.observe(bar.parentElement);
      }

      view.addEventListener('scroll', schedule, options);
      view.addEventListener('resize', schedule, options);
      measure();
      destroyRef.onDestroy(() => {
        resized?.disconnect();
        view.removeEventListener('scroll', schedule, options);
        view.removeEventListener('resize', schedule, options);
        view.cancelAnimationFrame(frame);
        toasts.setClearance(0);
      });
    });
  }
}
