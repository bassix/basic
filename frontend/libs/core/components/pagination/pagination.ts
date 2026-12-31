import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterEveryRender,
  afterNextRender,
  computed,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatNumber } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectLocale } from '../format/locale';
import { Icon } from '../icon/icon';
import { Select } from '../select/select';

export interface PaginationChange {
  readonly page: number;
  readonly size: number;
}

/** Page numbers to show: the first and last page, the current one with its neighbours, `null` for each gap. */
export function pageItems(current: number, total: number): (number | null)[] {
  const wanted = new Set([1, total, current - 1, current, current + 1]);
  const pages = [...wanted].filter(page => page >= 1 && page <= total).sort((a, b) => a - b);

  return pages.flatMap((page, index) => {
    const before = pages[index - 1];

    return before !== undefined && page - before > 1 ? [null, page] : [page];
  });
}

/**
 * Pagination: a `nav` landmark with links to the previous and next page and to numbered pages. The current page carries
 * `aria-current="page"`. At the first and last page the previous and next link are shown as unavailable (a link without
 * target, `aria-disabled`), not removed, so the layout stays still. Each link points to `?page=n` of the current route
 * and keeps the other query parameters and the fragment; `page` follows the click for pages that do not reload.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, NgTemplateOutlet, RouterLink, Select, TranslocoPipe],
  selector: 'bx-pagination',
  host: { '[attr.data-variant]': "variant() === 'pill' ? 'pill' : null" },
  styleUrl: './pagination.scss',
  templateUrl: './pagination.html',
})
export class Pagination {
  public readonly variant = input<'default' | 'pill'>('default');
  /** Accessible name of the landmark, such as "Pagination". */
  public readonly label = input.required<string>();
  /** The current page, counted from 1. */
  public readonly page = model(1);
  /** Independent lists on one route keep their own page without changing the outer list. */
  public readonly pageParam = input('page');

  /** Number of pages. */
  public readonly pages = input.required<number>();
  /** A size opts into the shared footer. Sized consumers use paginationChange, never pageChange. */
  public readonly size = input<number | null>(null);
  /** Fixed-size lists keep range text and navigation without offering a size choice. */
  public readonly showSizeControl = input(true);
  public readonly sizeChoices = input<readonly number[]>([20, 25, 50, 100]);
  public readonly sizeParam = input('size');
  public readonly total = input<number | null>(null);
  public readonly state = input<'success' | 'loading' | 'error'>('success');
  public readonly mode = input<'routed' | 'local'>('routed');
  /** Navigators always stack size, range and compact navigation, independent of measured width. */
  public readonly layout = input<'measured' | 'stacked'>('measured');
  /** Local paging and size choices emit one transition. Routed page links alone own page navigation. */
  public readonly paginationChange = output<PaginationChange>();

  protected readonly items = computed(() => pageItems(this.page(), this.pages()));
  protected readonly sized = computed(() => this.size() !== null);
  protected readonly available = computed(() => this.state() === 'success');
  protected readonly movement = computed(
    () => !this.sized() || (this.available() && this.total() !== null && this.pages() > 1),
  );
  protected readonly options = computed(() =>
    this.sizeChoices()
      .filter(size => Number.isSafeInteger(size) && size > 0)
      .map(size => ({ value: String(size), label: this.number(size) })),
  );
  protected readonly range = computed(() => {
    const total = this.total();
    const size = this.size();
    if (!this.available() || total === null || size === null) return null;
    return {
      from: this.number(total === 0 ? 0 : Math.min((this.page() - 1) * size + 1, total)),
      to: this.number(Math.min(this.page() * size, total)),
      total: this.number(total),
    };
  });
  protected readonly pageStatus = computed(() => ({
    page: this.number(this.page()),
    pages: this.number(Math.max(1, this.pages())),
  }));
  private readonly measuredCompact = signal(false);
  private readonly measuredStacked = signal(false);
  protected readonly compact = computed(
    () => this.layout() === 'stacked' || this.measuredCompact(),
  );
  protected readonly stacked = computed(
    () => this.layout() === 'stacked' || this.measuredStacked(),
  );
  private readonly locale = injectLocale();
  private readonly document = inject(DOCUMENT);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private initiator: HTMLElement | null = null;

  constructor() {
    afterNextRender(() => {
      const cancelFocus = (event: FocusEvent): void => {
        if (event.target !== this.initiator) this.initiator = null;
      };
      this.document.addEventListener('focusin', cancelFocus);
      const observer =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.measure());
      observer?.observe(this.element.nativeElement);
      this.destroyRef.onDestroy(() => {
        observer?.disconnect();
        this.document.removeEventListener('focusin', cancelFocus);
      });
      void this.document.fonts?.ready.then(() => this.measure());
    });
    afterEveryRender(() => {
      this.measure();
      const control = this.initiator;
      if (!control) return;
      const compact = this.sized() && this.compact();
      if (compact !== (this.element.nativeElement.querySelector('.compact') !== null)) return;
      const active = this.document.activeElement;
      if (active !== control && active !== this.document.body) {
        this.initiator = null;
      } else if (
        !control.isConnected ||
        control.matches(':disabled, [aria-disabled="true"]') ||
        (compact && control.closest('.numbered')) ||
        (!compact && control.matches('.page-status'))
      ) {
        const fallback = this.element.nativeElement.querySelector<HTMLElement>(
          compact ? '.page-status, .fallback' : '[aria-current="page"]',
        );
        // Loading removes navigation and disables the size select. Keep the intent until
        // an eligible control returns, unless the user has focused another control.
        if (fallback) {
          fallback.focus();
          this.initiator = fallback;
        }
      } else if (active === this.document.body) {
        control.focus();
      }
    });
  }

  protected number(value: number): string {
    return formatNumber(value, this.locale());
  }

  protected query(page: number): Record<string, number> {
    const size = this.size();
    return { [this.pageParam()]: page, ...(size === null ? {} : { [this.sizeParam()]: size }) };
  }

  protected resize(value: string): void {
    const size = Number(value);
    if (
      !this.available() ||
      size === this.size() ||
      !this.options().some(option => option.value === value)
    )
      return;
    this.initiator = this.document.activeElement as HTMLElement | null;
    this.paginationChange.emit({ page: 1, size });
  }

  /** Measure the actual controls, including translated labels and enlarged text, inside this pane. */
  private measure(): void {
    if (!this.sized()) return;
    const host = this.element.nativeElement;
    if (host.clientWidth === 0) return;
    const view = this.document.defaultView;
    const footer = host.querySelector<HTMLElement>('.footer');
    if (!footer) return;
    const list = host.querySelector<HTMLElement>('ul');
    const boxes = Array.from(list?.children ?? []).filter(
      box => !box.classList.contains('compact-status'),
    );
    const gap = list ? Number.parseFloat(view?.getComputedStyle(list).columnGap ?? '') || 0 : 0;
    const width =
      boxes.reduce((sum, box) => sum + (box as HTMLElement).offsetWidth, 0) +
      gap * Math.max(0, boxes.length - 1);
    this.measuredCompact.set(width > host.clientWidth);
    // Keep the full numbered row when it fits. Stacking and compact navigation are independent:
    // a pane can fit the numbered navigation on its own but need the context on separate rows.
    const context = Array.from(footer.children).filter(child =>
      child.matches('.page-size, .range'),
    );
    const rowGap = Number.parseFloat(view?.getComputedStyle(footer).columnGap ?? '') || 0;
    const rowWidth = context.reduce(
      (sum, child) => sum + (child as HTMLElement).offsetWidth,
      width,
    );
    const count = context.length + (list ? 1 : 0);
    this.measuredStacked.set(rowWidth + rowGap * Math.max(0, count - 1) > host.clientWidth);
  }

  /** A plain click selects the page; a click with Ctrl, Cmd, Shift or Alt, or of another button, opens a new tab. */
  protected go(event: MouseEvent, page: number): void {
    if (
      event.button === 0 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      if (!this.available() || page < 1 || page > this.pages()) return;
      this.initiator = event.currentTarget as HTMLElement | null;
      if (!this.sized()) this.page.set(page);
      else if (this.mode() === 'local' && page !== this.page()) {
        const size = this.size();
        if (size !== null) this.paginationChange.emit({ page, size });
      }
    }
  }
}
