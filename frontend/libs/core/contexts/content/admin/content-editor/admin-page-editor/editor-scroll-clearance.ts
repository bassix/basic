import { DOCUMENT } from '@angular/common';
import { afterNextRender, DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/** Keep keyboard-scrolled fields clear of this editor's measured sticky header and save bar. */
@Directive({ selector: '[bxEditorClearance]' })
export class EditorScrollClearance {
  constructor() {
    const document = inject(DOCUMENT);
    const bar = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const view = document.defaultView;
      if (view === null) return;
      const root = document.documentElement;
      const previous = [root.style.scrollPaddingTop, root.style.scrollPaddingBottom];
      const header = document.querySelector('bx-admin-frame header');
      const measure = (): void => {
        const gap = Number.parseFloat(view.getComputedStyle(bar).rowGap) || 0;
        root.style.scrollPaddingBottom = `${Math.ceil(bar.getBoundingClientRect().height + gap)}px`;
        root.style.scrollPaddingTop = `${Math.ceil((header?.getBoundingClientRect().height ?? 0) + gap)}px`;
      };
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
      observer?.observe(bar);
      if (header !== null) observer?.observe(header);
      view.addEventListener('resize', measure, { passive: true });
      measure();
      destroy.onDestroy(() => {
        observer?.disconnect();
        view.removeEventListener('resize', measure);
        root.style.scrollPaddingTop = previous[0] ?? '';
        root.style.scrollPaddingBottom = previous[1] ?? '';
      });
    });
  }
}
