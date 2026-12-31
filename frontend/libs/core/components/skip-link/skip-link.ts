import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { PageAnchor } from '../page-anchor/page-anchor';
import { preventLiveDefault } from '../prevent-live-default';

/**
 * The skip link: the first focusable element of every page, visible only while it has focus. It moves focus to the
 * main area (`#main` by default), so a keyboard user does not tab through the whole header first. The link target is
 * the current page path plus the fragment (`PageAnchor`): a bare `#main` would be resolved against
 * `<base href="/">` and open the start page when the link is used without JavaScript or before hydration. With
 * JavaScript the click focuses the target itself and keeps the address bar unchanged.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-skip-link',
  styleUrl: './skip-link.scss',
  templateUrl: './skip-link.html',
})
export class SkipLink {
  /** Id of the element that receives focus. */
  public readonly target = input('main');

  private readonly document = inject(DOCUMENT);
  private readonly anchors = inject(PageAnchor);

  protected readonly href = computed(() => this.anchors.href(this.target()));

  protected jump(event: Event): void {
    const element = this.document.getElementById(this.target());

    if (element === null) {
      return;
    }

    preventLiveDefault(event);

    if (!element.hasAttribute('tabindex')) {
      element.setAttribute('tabindex', '-1');
    }

    element.focus();
  }
}
