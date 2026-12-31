import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  DestroyRef,
  Injector,
  type ElementRef,
  afterNextRender,
  booleanAttribute,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  type TemplateRef,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationSkipped, Router } from '@angular/router';
import {
  Badge,
  type BadgeTone,
  type BreadcrumbItem,
  Breadcrumbs,
  Dialog,
  Icon,
  SkipLink,
  UniqueId,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter } from 'rxjs';

import { AdminNav } from './admin-nav';
import { type AdminNavHome } from './admin-nav-types';

export type {
  AdminNavBadge,
  AdminNavHome,
  AdminNavLink,
  AdminNavSlot,
  AdminNavTone,
} from './admin-nav-types';

/**
 * How wide a page is (the layout modes of the admin frame): `reading` uses the full column, `form` is at
 * most two columns of fields (`layout.admin.formWidth`), `workspace` is lists and tables over the whole column.
 */
export type AdminLayoutMode = 'reading' | 'form' | 'workspace';

/** Browser storage key of the collapsed sidebar; the state survives a reload. */
export const ADMIN_SIDEBAR_KEY = 'bx_admin_sidebar';

/**
 * The admin layout (R-32-01): at `lg` a rail of 64 px (icons only; the name and count of a home show beside it on hover
 * and keyboard focus, and activating a home opens a flyout with its entries), from `xl` a sticky sidebar of 256 px that
 * the toggle collapses to the rail, below `lg` a menu button that opens the same navigation as a modal drawer (focus
 * trap, Escape, focus return). The app bar shows the page name below lg and parent links above.
 * The frame supplies the account menu in [actions] and the routed page supplies pageActions.
 *
 * `embedded` shows the layout as an example inside another page (the style guide, R-93-22): no skip link, the content
 * in a plain `div` instead of `main` and the heading as `h4`, as the host page has its own; the height of its content
 * instead of the viewport, and the collapsed state is neither read from nor written to the browser storage.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.embedded]': 'embedded()',
  },
  imports: [AdminNav, Badge, Breadcrumbs, Dialog, Icon, NgTemplateOutlet, SkipLink, TranslocoPipe],
  selector: 'bx-admin-layout',
  styleUrls: ['./admin-layout.scss', './admin-layout-header.scss'],
  templateUrl: './admin-layout.html',
})
export class AdminLayout {
  public readonly navigation = input.required<readonly AdminNavHome[]>();
  public readonly breadcrumbs = input.required<readonly BreadcrumbItem[]>();
  /** The page title: the `h1` of the page. */
  public readonly heading = input.required<string>();
  /** The page mode: the width of the content in the column; every page declares its own, there is no default. */
  public readonly mode = input<AdminLayoutMode>();
  public readonly embedded = input(false, { transform: booleanAttribute });
  public readonly status = input<{ readonly tone: BadgeTone; readonly label: string } | null>();
  public readonly meta = input<string | null>();
  public readonly pageActions = input<TemplateRef<unknown> | null>();
  public readonly listPage = input(false);

  protected readonly uid = inject(UniqueId).next('bx-admin-layout');
  protected readonly drawer = signal(false);
  /** The path of the active page, to open the section it belongs to. */
  private readonly path = signal('');
  /** Ids of the homes that are open: the home of the active page by itself, the others by their button; no memory. */
  protected readonly openFolders = signal<ReadonlySet<string>>(new Set());

  private readonly layout = viewChild.required<ElementRef<HTMLElement>>('layout');
  private readonly header = viewChild.required<ElementRef<HTMLElement>>('header');
  private focusHeadingOnClose = false;
  private readonly injector = inject(Injector);
  private readonly window = inject(DOCUMENT).defaultView;
  public readonly accountId = input<string | null>();
  private sidebarKey(id: string): string {
    return `${ADMIN_SIDEBAR_KEY}:${id}`;
  }

  protected readonly collapsed = linkedSignal(() => {
    const id = this.accountId();
    return (
      !!id &&
      !this.embedded() &&
      this.storage(store => {
        if (store.getItem(ADMIN_SIDEBAR_KEY) !== null) store.removeItem(ADMIN_SIDEBAR_KEY);
        return store.getItem(this.sidebarKey(id));
      }) === 'collapsed'
    );
  });
  /** Below the `xl` breakpoint of the tokens, where the sidebar is the rail whether collapsed or not. */
  private readonly narrow = signal(false);
  /** The sidebar is the rail (icons only): below `xl` or collapsed. A home opens a flyout then. */
  protected readonly rail = computed(() => this.collapsed() || this.narrow());

  constructor() {
    const router = inject(Router);

    this.path.set(this.pathOf(router.url));

    // A changed page hands focus to its heading after the drawer restores its opener.
    // Dismissal alone keeps ordinary focus return. Even choosing the current entry targets its heading.
    router.events
      .pipe(
        filter(event => event instanceof NavigationEnd || event instanceof NavigationSkipped),
        takeUntilDestroyed(),
      )
      .subscribe(event => {
        const changed = event instanceof NavigationEnd && this.path() !== this.pathOf(router.url);
        // A list may normalize its query before the asynchronous native close event.
        this.focusHeadingOnClose ||= this.drawer();
        if (changed && !this.focusHeadingOnClose) {
          afterNextRender(() => this.focusHeading(), { injector: this.injector });
        }
        this.drawer.set(false);
        this.path.set(this.pathOf(router.url));
      });

    // the section of the active page opens by itself, whatever was remembered
    effect(() => {
      const active = this.activeFolder();

      if (active !== undefined && !untracked(this.openFolders).has(active)) {
        this.setFolder(active, true);
      }
    });

    const destroyRef = inject(DestroyRef);

    // the drawer is for the width below `lg`: once the sidebar is shown again it closes, and the page heading takes
    // the focus because the button that opened the drawer is hidden then
    const widened = (): void => {
      const sidebar = this.layout().nativeElement.querySelector('.sidebar');

      if (this.drawer() && sidebar !== null && sidebar.getClientRects().length > 0) {
        this.focusHeadingOnClose = true;
        this.drawer.set(false);
      }
    };

    this.window?.addEventListener('resize', widened);
    destroyRef.onDestroy(() => this.window?.removeEventListener('resize', widened));

    afterNextRender(() => {
      if (this.embedded() || typeof ResizeObserver === 'undefined') return;

      const layout = this.layout().nativeElement;
      const header = this.header().nativeElement;
      const view = this.window;
      const markLargeText = (): void => {
        if (!view) return;
        // The default frame scales up to 125% (20px) on wide screens.
        const size = view.getComputedStyle(view.document.documentElement).fontSize;
        layout.classList.toggle('admin-large-text', Number.parseFloat(size) > 20);
      };
      const measure = (): void => {
        layout.style.setProperty(
          '--bx-layout-header-height',
          `${header.getBoundingClientRect().height}px`,
        );
      };
      let frame = 0;
      const observer = new ResizeObserver(() => {
        measure();
        // The mark changes the height of the header, which is observed here: within this callback the browser would
        // report a loop. The next frame sets it, and the observer then measures the new height (issue 3086).
        view?.cancelAnimationFrame(frame);
        frame = view?.requestAnimationFrame(markLargeText) ?? 0;
      });

      markLargeText();
      measure();
      observer.observe(header, { box: 'border-box' });
      destroyRef.onDestroy(() => {
        observer.disconnect();
        view?.cancelAnimationFrame(frame);
        layout.style.removeProperty('--bx-layout-header-height');
      });
    });

    afterNextRender(() => {
      const view = this.window;
      const xl = view
        ?.getComputedStyle(view.document.documentElement)
        .getPropertyValue('--bx-breakpoint-xl')
        .trim();

      if (!view || !xl) {
        return;
      }

      if (this.embedded()) {
        const layout = this.layout().nativeElement;
        // Container queries use root-font units; the embedded navigation must use the same threshold.
        const update = (): void => {
          const rootStyle = view.getComputedStyle(view.document.documentElement);
          const breakpoint = rootStyle.getPropertyValue('--bx-breakpoint-xl').trim();
          const width = Number.parseFloat(breakpoint);
          const unit = breakpoint.endsWith('rem') ? Number.parseFloat(rootStyle.fontSize) : 1;

          this.narrow.set(layout.getBoundingClientRect().width < width * unit);
        };

        update();
        if (typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(update);

          observer.observe(layout, { box: 'border-box' });
          destroyRef.onDestroy(() => observer.disconnect());
        }
        return;
      }

      const query = view.matchMedia(`(width < ${xl})`);
      const update = (): void => this.narrow.set(query.matches);

      update();
      query.addEventListener('change', update);
      destroyRef.onDestroy(() => query.removeEventListener('change', update));
    });
  }

  protected drawerClosed(): void {
    if (!this.focusHeadingOnClose) return;
    this.focusHeadingOnClose = false;
    this.focusHeading();
  }

  /** The home of a closed pop-up is not shown (the sidebar is hidden): the button of the drawer is the next place. */
  protected focusMenu(): void {
    const menu = this.layout().nativeElement.querySelector<HTMLElement>('header .menu');

    if (menu !== null && menu.getClientRects().length > 0) menu.focus();
    else this.focusHeading();
  }

  private focusHeading(): void {
    this.layout().nativeElement.querySelector<HTMLElement>('main h1')?.focus();
  }

  /** The home of the active page (the frame marks it), if it has entries to open. */
  private readonly activeFolder = computed(
    () => this.navigation().find(home => home.active === true && home.links.length > 0)?.id,
  );

  /** The open sections the navigation shows: all of them in an embedded example, else the remembered ones. */
  protected readonly openIds = computed(() =>
    this.embedded()
      ? new Set(this.navigation().flatMap(home => (home.links.length > 0 ? [home.id] : [])))
      : this.openFolders(),
  );

  protected toggleFolder(id: string): void {
    this.setFolder(id, !this.openIds().has(id));
  }

  private setFolder(id: string, open: boolean): void {
    const next = new Set(this.openFolders());

    if (open) {
      next.add(id);
    } else {
      next.delete(id);
    }

    this.openFolders.set(next);
  }

  private pathOf(url: string): string {
    return url.split(/[?#]/)[0] ?? '';
  }

  protected toggle(): void {
    const collapsed = !this.collapsed();

    this.collapsed.set(collapsed);

    const id = this.accountId();
    if (!id || this.embedded()) {
      return;
    }

    const key = this.sidebarKey(id);
    this.storage(store => {
      if (collapsed) store.setItem(key, 'collapsed');
      else store.removeItem(key);
      store.removeItem(ADMIN_SIDEBAR_KEY);
    });
  }

  /** Storage access; blocked storage (privacy setting, sandbox) keeps the state for this visit only. */
  private storage<T>(use: (store: Storage) => T): T | null {
    try {
      return this.window ? use(this.window.localStorage) : null;
    } catch {
      return null;
    }
  }
}
