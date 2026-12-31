import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  type TemplateRef,
} from '@angular/core';
import { type Params, RouterLink } from '@angular/router';
import { formatNumber, formatTimestamp, INTL_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { Badge, type BadgeTone } from '../badge/badge';
import { FormFieldWrapper } from '../form-field/form-field';
import { injectLocale } from '../format/locale';
import { TIMEZONE_READER } from '../format/timezone';
import { Icon } from '../icon/icon';
import { preventLiveDefault } from '../prevent-live-default';
import { SearchField } from '../search-field/search-field';
import { Select, type SelectOption } from '../select/select';

/** `date` is a UTC timestamp (ISO 8601 string), shown with date and time in the time zone of the settings. */
export type TableColumnType = 'text' | 'number' | 'date' | 'badge' | 'address' | 'action';
export type SortDirection = 'ascending' | 'descending';
export interface TableSort {
  readonly key: string;
  readonly direction: SortDirection;
}

export interface TableColumn {
  /** Compact editorial columns; omitted retains the existing table sizing. */
  readonly width?:
    | 'name'
    | 'type'
    | 'usage'
    | 'states'
    | 'publication'
    | 'changed'
    | 'menu'
    | 'restore';
  /** Put this action cell beside the title in cards, wrapping when it needs another line. */
  readonly cardHeading?: boolean;
  /** Key of the value in each row. */
  readonly key: string;
  readonly label: string;
  /** Omit the entire fact on compact cards when the row has no value for it. */
  readonly hideEmptyOnCard?: boolean;
  /** Optional row-specific label for compact cards; the table header keeps `label`. */
  readonly cardLabel?: (row: TableRow) => string;
  /** How values are shown and compared; numbers are right-aligned. */
  readonly type?: TableColumnType;
  /** Takes a share of the remaining width like the first column, for long text in a cards table. */
  readonly wide?: boolean;
  /** For badge cells, the row key holding a BadgeTone; empty labels render no badge. */
  readonly toneKey?: string;
  /** Optional supporting text, on one truncated line below any cell. */
  readonly detailKey?: string;
  /** Row key with the text a screen reader hears instead of the visible detail. */
  readonly detailSpokenKey?: string;
  /** Truthy row values mute this column's text, such as an unassigned placeholder. */
  readonly mutedKey?: string;
  /** Puts a button in the header cell that sorts by this column. */
  readonly sortable?: boolean;
  /** A second value shown under the first, ordered by the server. */
  readonly secondarySort?: TableColumn;
}

/**
 * The values of a row by the key of their column. A row of this kind only shows values. The table knows it by its
 * place, so what is open in it belongs to whichever row stands there next. With a button, a menu or a selection it is
 * a `TableEntryRow`.
 */
export type TableRow = Readonly<Record<string, string | number>>;

/**
 * The row of an entry, for every table with a button, a menu or a selection in its rows. `selectionId` is the id of
 * the entry and stands only once in the table: an open menu and the focus stay with their entry when the list changes.
 */
export type TableEntryRow = TableRow & { readonly selectionId: string };

export interface TableCellContext {
  readonly $implicit: TableRow;
  /** True in compact cards; omitted in ordinary table cells. */
  readonly card?: boolean;
}

/**
 * A data table with optional sorting, filtering and paging of its rows, a header row, an optional footer row and zebra
 * stripes (`striped`). The first column holds the row headers (`th scope="row"`).
 * - Sorting: a sortable column has a real button in its header cell (Tab, Enter, Space) and `aria-sort` on the cell
 *   (`ascending`, `descending`, `none`). The result is announced ("Sorted by Name, ascending") in a polite live region.
 * - Filtering (`filterable`): a search field above the table keeps the rows that contain the text in any column; the
 *   number of rows left is announced.
 * - Paging (`pageSize`): "Previous" and "Next" buttons below the table and "Page 2 of 4". A button at the end of the
 *   range gets `aria-disabled` and keeps focus, instead of the native `disabled`, which would drop focus to the page.
 * - Responsive: the table keeps its columns and scrolls sideways inside a focusable region named by the caption.
 *   Stacked rows would break the table semantics for screen readers; the page itself never scrolls sideways. With
 *   `cards` the table is replaced below `lg` by a list of labelled cards (the list pattern of the admin lists).
 *   A column with `wide` shares the remaining table width with the first column instead of a fixed secondary width.
 * - Links (`link`): the row header becomes a link to the address the row holds under that key, so every row is
 *   reached with Tab and opened with Enter; the whole row is not a click target, so text stays selectable.
 * Dates and numbers follow the active language and the time zone of the settings.
 */
/** The width in rem from which a table is shown; a table whose columns need more keeps its cards. */
const TABLE_FROM_REM = 40;
// The widths of table.scss for a cards table (`th[data-type]`): w-12, w-40, w-52, w-64, in rem.
const SELECTION_REM = 3;
const DEFAULT_REM = 10;
const FLEXIBLE_REM = 5;
const FIXED_REM: Partial<Record<TableColumnType, number>> = { badge: 13, address: 16, action: 16 };

/** The controls of the table that name an entry and do nothing to it: its selection and the link in its first cell. */
const NAMES_ENTRY = '[data-select-row]:enabled, th a[href], .card-title a[href]';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-fill]': 'fill() ? "" : null', '[style.--bx-table-min]': 'minWidth()' },
  imports: [
    Badge,
    FormFieldWrapper,
    NgTemplateOutlet,
    Icon,
    RouterLink,
    SearchField,
    Select,
    TranslocoPipe,
  ],
  selector: 'bx-table',
  styleUrls: ['./table.scss', './table-controls.scss', './table-cards.scss'],
  templateUrl: './table.html',
})
export class Table {
  /** Optional cell presentation with the complete row and a flag identifying compact cards. */
  public readonly cellTemplates = input<Readonly<Record<string, TemplateRef<TableCellContext>>>>(
    {},
  );
  public readonly columns = input.required<readonly TableColumn[]>();
  public readonly rows = input.required<readonly TableRow[]>();
  /** Name of the table; it names the table, its scroll region, the filter and the paging. */
  public readonly caption = input.required<string>();
  /** A wrapping table with compact cards can omit the separate keyboard scroll region. */
  public readonly scrollRegion = input(true);
  /** Let secondary columns wrap before the table needs horizontal scrolling. */
  public readonly wrap = input(false);
  public readonly striped = input(false);
  public readonly filterable = input(false);
  /** Rows per page; 0 shows all rows. */
  public readonly pageSize = input(0);
  /** Optional footer row, such as totals. */
  public readonly footer = input<TableRow>();
  /** Key of the row value with the router address that the row header links to (`/contact/requests/1`). */
  public readonly link = input<string>();
  /** Optional query state forwarded with the current fragment by table and card row links. */
  public readonly linkQueryParams = input<Params>();
  /**
   * Below the width the table needs (its container, so enlarged text counts; at least 40rem) the rows are shown as a
   * list of labelled cards (first column as the title, the others as label and value pairs) instead of the table, so
   * a phone never scrolls sideways. The row above the cards replaces the head of the table: first the control that
   * selects the page, then a sort select. The card list is a second view of the same visible rows and has no side
   * effects of its own.
   */
  public readonly cards = input(false);
  /** Editorial lists keep cards below lg even when their compact columns fit a smaller container. */
  public readonly cardBreakpoint = input<'content' | 'lg'>('content');
  /** The sort select above the cards of a table with sortable columns; a page with its own sort turns it off. */
  public readonly cardSort = input(true);
  /** Size secondary columns to their content; the first and `wide` columns share the remaining space. */
  public readonly columnSizing = input<'default' | 'content'>('default');
  /** Takes the height of its box: the rows scroll inside and the header row stays, as beside a chart of that height. */
  public readonly fill = input(false);
  /** Compact log with room for the subject and card facts on one wrapping line. */
  public readonly compact = input(false);
  /** Truthy row values emphasize only the row header, in the table and compact cards. */
  public readonly emphasisKey = input<string>();
  /** When provided, sorting is controlled by the server-backed page owner. */
  public readonly serverSort = input<TableSort>();
  /** Server ordering that has no displayed column, included in the existing cards sort control. */
  public readonly additionalSorts = input<readonly Pick<TableColumn, 'key' | 'label'>[]>([]);
  public readonly sortChange = output<TableSort>();
  /** Controlled selection of rows on the supplied page; absent keeps the ordinary table unchanged. */
  public readonly selectable = input(false);
  public readonly selectionDisabled = input(false);
  public readonly selectedIds = input<readonly string[]>([]);
  // Clicks can precede the next input binding. A new selection or page always resets the draft.
  private readonly pendingSelection = linkedSignal(() => {
    this.visible();
    return this.selectedIds();
  });
  /** Text of the control that selects the page, in the head of the table and above the cards; has a default. */
  public readonly selectAllLabel = input<string>();
  public readonly selectedIdsChange = output<readonly string[]>();

  /** Rem a cards table needs: selection column, 5rem per flexible column, the fixed widths of table.scss. */
  protected readonly minRem = computed(() => {
    if (!this.cards() || this.columnSizing() !== 'default') return null;
    const columns = this.columns();
    const flexible = columns.filter((column, index) => index === 0 || column.wide === true);
    const others = columns.filter((column, index) => index > 0 && column.wide !== true);

    return (
      (this.selectable() ? SELECTION_REM : 0) +
      flexible.length *
        (columns[0]?.width === 'name'
          ? 12.5
          : columns.some(column => column.width)
            ? 10
            : FLEXIBLE_REM) +
      others.reduce(
        (sum, column) =>
          sum +
          (column.width
            ? {
                name: 12.5,
                type: 6.5,
                usage: 12,
                states: 14,
                publication: 11,
                changed: 7,
                menu: 5.5,
                restore: 13.5,
              }[column.width]
            : (FIXED_REM[column.type ?? 'text'] ?? DEFAULT_REM)),
        0,
      )
    );
  });
  /** The width of the table in rem (the root font size), measured by a ResizeObserver once the page is drawn. */
  private readonly widthRem = signal(Number.POSITIVE_INFINITY);
  /** False until the width is measured: server render and first paint keep the viewport rule of table.scss. */
  protected readonly measured = signal(false);
  /** A table whose columns need more than the switch width keeps its cards until it has the room its columns need. */
  protected readonly stacked = computed(() => {
    const rem = this.minRem();

    // a table whose columns are sized by their content has no minimum to measure: it keeps the viewport rule
    return this.measured() && rem !== null && this.widthRem() < Math.max(TABLE_FROM_REM, rem);
  });
  protected readonly minWidth = computed(() => {
    const rem = this.minRem();

    return rem === null ? null : `${String(rem)}rem`;
  });
  protected readonly hasCardSort = computed(
    () => this.cards() && this.cardSort() && this.columns().some(column => column.sortable),
  );
  protected readonly sortOptions = computed<readonly SelectOption[]>(() => {
    this.locale();

    return [...this.columns().filter(column => column.sortable), ...this.additionalSorts()].flatMap(
      column =>
        (['ascending', 'descending'] as const).map(direction => ({
          value: `${column.key}|${direction}`,
          label: `${column.label}, ${this.transloco.translate<string>(`table.${direction}`)}`,
        })),
    );
  });
  protected readonly sortValue = computed(() => {
    const current = this.serverSort() ?? this.sorting();

    return current === undefined ? '' : `${current.key}|${current.direction}`;
  });

  protected readonly query = signal('');
  protected readonly sorting = signal<{ key: string; direction: SortDirection } | undefined>(
    undefined,
  );
  /** What the live region says after the last action (sort, filter, page). */
  protected readonly announcement = signal('');

  private readonly locale = injectLocale();
  private readonly timeZone = inject(TIMEZONE_READER);
  private readonly transloco = inject(TranslocoService);
  private readonly requestedPage = signal(1);

  private readonly filtered = computed(() => {
    const query = this.query().trim().toLocaleLowerCase(INTL_LOCALES[this.locale()]);
    const columns = this.columns();

    return query === ''
      ? this.rows()
      : this.rows().filter(row =>
          columns.some(column =>
            this.text(column, row).toLocaleLowerCase(INTL_LOCALES[this.locale()]).includes(query),
          ),
        );
  });

  private readonly sorted = computed(() => {
    if (undefined !== this.serverSort()) return this.rows();
    const sorting = this.sorting();
    const column = this.columns().find(item => item.key === sorting?.key);

    if (sorting === undefined || column === undefined) {
      return this.filtered();
    }

    const collator = new Intl.Collator(INTL_LOCALES[this.locale()]);
    const sign = sorting.direction === 'ascending' ? 1 : -1;

    return [...this.filtered()].sort(
      (a, b) => sign * this.compare(column, a[column.key], b[column.key], collator),
    );
  });

  protected readonly pageCount = computed(() =>
    this.pageSize() > 0 ? Math.max(1, Math.ceil(this.sorted().length / this.pageSize())) : 1,
  );
  protected readonly page = computed(() => Math.min(this.requestedPage(), this.pageCount()));
  protected readonly visible = computed(() => {
    const size = this.pageSize();

    return size > 0
      ? this.sorted().slice((this.page() - 1) * size, this.page() * size)
      : this.sorted();
  });

  /** The text of a cell as the visitor reads it: numbers and timestamps in the language. */
  protected spoken(column: TableColumn, row: TableRow): string {
    return column.detailSpokenKey ? String(row[column.detailSpokenKey] ?? '') : '';
  }

  protected text(column: TableColumn, row: TableRow): string {
    const value = row[column.key];

    if (value === undefined) {
      return '';
    }

    if (column.type === 'number' && typeof value === 'number') {
      return formatNumber(value, this.locale());
    }

    if (column.type === 'date') {
      return formatTimestamp(String(value), this.locale(), 'datetime', this.timeZone());
    }

    return String(value);
  }

  protected addressParts(value: string): readonly string[] {
    return value.split(/(?<=[@.-])/u);
  }

  protected emphasized(row: TableRow): boolean {
    const key = this.emphasisKey();
    return key !== undefined && Boolean(row[key]);
  }

  protected tone(column: TableColumn, row: TableRow): BadgeTone {
    const tone = column.toneKey ? row[column.toneKey] : undefined;
    return tone === 'info' || tone === 'success' || tone === 'warning' || tone === 'error'
      ? tone
      : 'neutral';
  }

  /** The address the row header links to, or null when the table has no links or the row none. */
  protected href(row: TableRow): string | null {
    const key = this.link();
    const value = key === undefined ? undefined : row[key];

    return value === undefined ? null : String(value);
  }

  /** What a row is on the page: its entry, or its place when it names none. */
  protected key(row: TableRow, index: number): string | number {
    return this.rowId(row) || index;
  }

  protected rowId(row: TableRow): string {
    return String(row['selectionId'] ?? '');
  }

  protected selected(row: TableRow): boolean {
    return this.selectedIds().includes(this.rowId(row));
  }

  protected allVisibleSelected(): boolean {
    return this.visible().length > 0 && this.visible().every(row => this.selected(row));
  }

  protected someVisibleSelected(): boolean {
    return this.visible().some(row => this.selected(row)) && !this.allVisibleSelected();
  }

  private publishSelection(next: Set<string>): void {
    const ids = [...next].filter(Boolean);
    this.pendingSelection.set(ids);
    this.selectedIdsChange.emit(ids);
  }

  protected toggleRow(row: TableRow, checked: boolean): void {
    if (this.selectionDisabled()) return;
    const id = this.rowId(row);
    const next = new Set(this.pendingSelection());
    if (checked) next.add(id);
    else next.delete(id);
    this.publishSelection(next);
  }

  /** The control of the page keeps the focus while an action runs, so it is held back instead of being disabled. */
  protected holdSelection(event: Event): void {
    if (this.selectionDisabled()) preventLiveDefault(event);
  }

  protected toggleVisible(checked: boolean): void {
    if (this.selectionDisabled()) return;
    const next = new Set(this.pendingSelection());
    for (const row of this.visible()) {
      const id = this.rowId(row);
      if (checked) next.add(id);
      else next.delete(id);
    }
    this.publishSelection(next);
  }

  protected headerSort(column: TableColumn): SortDirection | 'none' | null {
    if (column.secondarySort && this.serverSort()?.key === column.secondarySort.key)
      return this.ariaSort(column.secondarySort);
    return this.ariaSort(column) ?? (column.secondarySort ? 'none' : null);
  }

  protected ariaSort(column: TableColumn): SortDirection | 'none' | null {
    if (column.sortable !== true) {
      return null;
    }

    const sorting = this.serverSort() ?? this.sorting();

    return sorting?.key === column.key ? sorting.direction : 'none';
  }

  protected sortIcon(column: TableColumn): 'unfold_more' | 'keyboard_arrow_down' {
    return this.ariaSort(column) === 'none' ? 'unfold_more' : 'keyboard_arrow_down';
  }

  constructor() {
    const document = inject(DOCUMENT);
    const view = document.defaultView;
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    const destroyRef = inject(DestroyRef);
    let focused: {
      element: HTMLElement;
      row: Element;
      siblings: HTMLCollection;
      index: number;
    } | null = null;

    effect(() => {
      this.visible();
      // This runs before the rows are drawn again, so the focus is still where the person has it.
      const element = document.activeElement as HTMLElement | null;
      const row = element?.closest('tbody > tr, .cards > li');
      const siblings = row?.parentElement?.children;
      focused =
        element && row && siblings && host.nativeElement.contains(row)
          ? { element, row, siblings, index: Array.from(siblings).indexOf(row) }
          : null;
    });
    afterRenderEffect(() => {
      this.visible();
      if (focused && document.activeElement === document.body) {
        const { element, row, siblings, index } = focused;
        // A row that changes its place leaves the page for a moment and takes the focus with it.
        if (element.isConnected) element.focus({ preventScroll: true });
        else if (!row.isConnected)
          siblings[Math.min(index, siblings.length - 1)]
            ?.querySelector<HTMLElement>(NAMES_ENTRY)
            ?.focus({ preventScroll: true });
      }
      focused = null;
    });
    afterNextRender(() => {
      if (!view || typeof view.ResizeObserver !== 'function') return;
      const observer = new view.ResizeObserver(entries => {
        const rem = Number.parseFloat(
          view.getComputedStyle(view.document.documentElement).fontSize,
        );
        const width = entries.at(-1)?.contentRect.width ?? 0;

        this.widthRem.set(rem > 0 ? width / rem : Number.POSITIVE_INFINITY);
        this.measured.set(rem > 0);
      });

      observer.observe(host.nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected chooseSort(value: string): void {
    const [key = '', direction] = value.split('|');
    const column = [...this.columns(), ...this.additionalSorts()].find(item => item.key === key);

    if (column === undefined || (direction !== 'ascending' && direction !== 'descending')) return;
    if (undefined !== this.serverSort()) this.sortChange.emit({ key, direction });
    else this.sorting.set({ key, direction });
    this.requestedPage.set(1);
    this.announcement.set(
      this.transloco.translate<string>('table.sorted', {
        column: column.label,
        direction: this.transloco.translate<string>(`table.${direction}`),
      }),
    );
  }

  protected sortBy(column: TableColumn): void {
    const current = this.serverSort() ?? this.sorting();
    const direction: SortDirection =
      current?.key === column.key && current.direction === 'ascending' ? 'descending' : 'ascending';

    if (undefined !== this.serverSort()) this.sortChange.emit({ key: column.key, direction });
    else this.sorting.set({ key: column.key, direction });
    this.requestedPage.set(1);
    this.announcement.set(
      this.transloco.translate<string>('table.sorted', {
        column: column.label,
        direction: this.transloco.translate<string>(`table.${direction}`),
      }),
    );
  }

  protected filter(value: string): void {
    this.query.set(value);
    this.requestedPage.set(1);
    this.announcement.set(
      this.transloco.translate<string>('table.shown', {
        count: formatNumber(this.filtered().length, this.locale()),
        total: formatNumber(this.rows().length, this.locale()),
      }),
    );
  }

  protected go(step: -1 | 1): void {
    const target = this.page() + step;

    // the buttons at the end of the range are only aria-disabled, so they must ignore the press themselves
    if (target < 1 || target > this.pageCount()) {
      return;
    }

    this.requestedPage.set(target);
    this.announcement.set(
      this.transloco.translate<string>('table.position', {
        page: formatNumber(target, this.locale()),
        pages: formatNumber(this.pageCount(), this.locale()),
      }),
    );
  }

  private compare(
    column: TableColumn,
    a: string | number | undefined,
    b: string | number | undefined,
    collator: Intl.Collator,
  ): number {
    if (column.type === 'number') {
      return Number(a) - Number(b);
    }

    if (column.type === 'date') {
      return Date.parse(String(a)) - Date.parse(String(b));
    }

    return collator.compare(String(a ?? ''), String(b ?? ''));
  }
}
