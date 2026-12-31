import { DOCUMENT, NgTemplateOutlet, ViewportScroller } from '@angular/common';
import {
  ApplicationRef,
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  injectLocale,
  keepInView,
  PageAnchor,
  type SectionSpy,
  spySections,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { type StyleguidePageEntry } from '../styleguide-pages';

/** The width from which the list is a sidebar (`lg`, 64rem); below it a bar opens the list as a panel. */
const SIDEBAR_QUERY = '(min-width: 64rem)';

/**
 * The navigation of the style guide (R-22-23), the pattern of documentation sites: the pages of the layers, the
 * component groups below Components, and below the current page (`aria-current="page"`) its sections. From `lg` on the
 * list is a sticky sidebar on the left with its own scrolling; below `lg` a slim sticky bar under the header holds the
 * button "Contents", which opens the same list as a panel (one `nav`, so there is one set of links). The panel closes
 * on Escape, on a chosen section and when the focus or a click leaves it, returns the focus to the button and locks
 * the scroll of the page while it is open; a link to another page renders a new page with its own navigation. The
 * section in view is marked with `aria-current="location"` by a scroll spy (`spySections`) and kept in view inside the
 * list. The section links are the current path plus the fragment, so they work without JavaScript. The host has no box
 * (`display: contents`), so the bar sticks within the page layout.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.admin]': 'admin()',
    '(document:click)': 'closeOutside($event)',
    '(document:keydown.escape)': 'close()',
    '(focusout)': 'leave($event)',
  },
  imports: [NgTemplateOutlet, RouterLink, TranslocoPipe],
  selector: 'bx-styleguide-toc',
  styleUrl: './styleguide-toc.scss',
  templateUrl: './styleguide-toc.html',
})
export class StyleguideToc {
  /** All pages of the style guide, in the order of the navigation. */
  public readonly pages = input.required<readonly StyleguidePageEntry[]>();
  /** The key of the page that shows this navigation. */
  public readonly current = input.required<string>();

  /** A documentation area can supply its own labels and absolute router links. */
  public readonly admin = input(false);
  public readonly contentsLabel = input<string>();
  public readonly destination = input<(key: string) => string[]>();
  public readonly pageTitle = input<(key: string) => string>();

  protected readonly anchors = inject(PageAnchor);
  protected readonly locale = injectLocale();
  /** The pages of the first level; the component groups are listed below their parent. */
  protected readonly top = computed(() => this.pages().filter(page => page.parent === undefined));
  protected readonly section = signal<string | null>(null);
  protected readonly open = signal(false);

  private readonly doc = inject(DOCUMENT);
  private readonly scroller = inject(ViewportScroller);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private spy: SectionSpy | null = null;
  private readonly sidebar = signal(false);

  constructor() {
    const app = inject(ApplicationRef);
    const destroyRef = inject(DestroyRef);
    const root = this.doc.documentElement;
    const unlock = (): void => {
      root.style.removeProperty('overflow');
    };

    afterNextRender(() => {
      const win = this.doc.defaultView;

      if (win === null) {
        return;
      }

      const elements = this.pages()
        .filter(page => page.key === this.current())
        .flatMap(page => page.sections)
        .flatMap(({ anchor }) => this.doc.getElementById(anchor) ?? []);
      const sidebar = win.matchMedia?.(SIDEBAR_QUERY);
      // the panel has no meaning in the sidebar layout: a resize across `lg` closes it and gives the scroll back
      const onSidebar = (event: MediaQueryListEvent): void => {
        this.sidebar.set(event.matches);
        if (event.matches) {
          this.open.set(false);
        }
      };

      this.spy = spySections(win, elements, id => this.section.set(id));
      // a page that the router opened with a fragment (an address of the former one-page style guide, a demo link)
      // can render after the router scrolled: the section of the fragment comes into view once the page is there
      const target = elements.find(element => element.id === win.location.hash.slice(1));

      if (target !== undefined) {
        // Hydration can still remove server-rendered views above the fragment after the first render.
        void app.whenStable().then(() => {
          if (!destroyRef.destroyed && win.location.hash.slice(1) === target.id) {
            this.scroller.scrollToAnchor(target.id);
          }
        });
      }
      this.sidebar.set(sidebar?.matches ?? false);
      sidebar?.addEventListener('change', onSidebar);
      destroyRef.onDestroy(() => {
        this.spy?.stop();
        sidebar?.removeEventListener('change', onSidebar);
      });
    });

    // the page behind the open panel does not scroll; runs in the browser only
    afterRenderEffect(() =>
      this.open() ? root.style.setProperty('overflow', 'hidden') : unlock(),
    );
    destroyRef.onDestroy(unlock);

    // the current entry stays in view inside the list, the sidebar or the opened panel (not `scrollIntoView`, which
    // would scroll the page as well)
    afterRenderEffect(() => {
      this.current();
      this.section();
      this.open();
      this.sidebar();
      this.keepCurrentInView();
    });
  }

  /** The router address of a page of the style guide. */
  protected link(page: StyleguidePageEntry): string[] {
    const destination = this.destination();
    if (destination) return destination(page.key);
    return ['/', this.locale(), 'styleguide', ...page.path.split('/').filter(Boolean)];
  }

  /** The component groups below a page. */
  protected children(page: StyleguidePageEntry): StyleguidePageEntry[] {
    return this.pages().filter(item => item.parent === page.key);
  }

  protected toggle(): void {
    this.open.update(open => !open);
  }

  /** Closes the panel and gives the focus back to its button; a page link closes it too (the current page stays). */
  protected close(): void {
    if (this.open()) {
      this.open.set(false);
      this.focusButton();
    }
  }

  /**
   * A section was chosen: the browser jumps to the fragment, the list closes and the button gets the focus back. The
   * jump drops the focus, so the button takes it after the jump.
   */
  protected choose(anchor: string): void {
    this.spy?.pin(anchor);
    this.section.set(anchor);

    if (this.open()) {
      this.open.set(false);
      setTimeout(() => this.focusButton());
    }
  }

  protected closeOutside(event: Event): void {
    if (this.open() && !this.host.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  protected leave(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;

    if (this.open() && next !== null && !this.host.contains(next)) {
      this.open.set(false);
    }
  }

  private focusButton(): void {
    this.trigger().nativeElement.focus({ preventScroll: true });
  }

  private keepCurrentInView(): void {
    const list = this.panel().nativeElement;
    keepInView(
      list,
      list.querySelector('a[aria-current="location"]') ??
        list.querySelector('a[aria-current="page"]'),
    );
  }
}
