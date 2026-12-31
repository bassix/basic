import { DOCUMENT } from '@angular/common';
import {
  afterEveryRender,
  afterRenderEffect,
  booleanAttribute,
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
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Button, type IconName, MenuButton, readingTime, ToastService } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { AdminListResultPipe, type ChangedLabel } from '../admin-list-result.pipe';
import { type AdminListResult } from '../admin-list-selection';

import { ListReport } from './list-report/list-report';

/** One bulk action of a list. The list decides which ones the account may run in this view; the bar only shows them. */
export interface ListAction<T extends string = string> {
  readonly id: T;
  readonly label: string;
  /** `danger` removes or ends something and comes last; `select` widens the selection and stands beside the number. */
  readonly kind?: 'danger' | 'select';
  readonly icon?: IconName;
  readonly disabled?: boolean;
  /** Id of the text that says why the action is not available. */
  readonly describedBy?: string;
}

/** Into the trash or gone for good: looks the same and stands last in every list. */
export const REMOVES = { kind: 'danger', icon: 'delete' } as const satisfies Partial<ListAction>;

/**
 * How many buttons fit into `room` when the ones that do not fit go into a menu of the width `more`, in reading order.
 * The menu itself needs no room when everything fits.
 */
export function fittingActions(
  widths: readonly number[],
  room: number,
  more: number,
  gap: number,
): number {
  const used = (count: number): number =>
    widths.slice(0, count).reduce((sum, width) => sum + width + gap, 0);

  if (used(widths.length) - gap <= room) return widths.length;

  let count = widths.length - 1;
  while (count > 0 && used(count) + more > room) count -= 1;
  return count;
}

const refused = ({ counts }: AdminListResult): boolean =>
  counts.unchanged + counts.skipped + counts.failed + counts.unknown > 0;

/** Something stayed as it was, or was changed with a remark: the person may need to know which entry and why. */
function needsReport(result: AdminListResult): boolean {
  return refused(result) || result.rows.some(row => row.outcome !== 'changed' || row.detail);
}

/** Results the person has seen: a toolbar that comes back, as after a detail page, does not repeat them. */
const seen = new WeakSet<AdminListResult>();

/** For the page: how far a focused entry has to stay below the header while the bar stands there. */
const BAR_HEIGHT = '--bx-list-bar-height';

/** The control that selects every row of a page: the head of a `bx-table`, or `bx-list-select-all` above cards. */
const SELECT_ALL = 'input[data-select-all]:enabled, [data-select-all] input:enabled';

/**
 * The row above an admin list. It holds the search and the filters; while rows are selected the bulk bar lies over
 * them in the same place, so nothing below moves (issue 2614). The covered filters keep their room, which is what
 * makes the row the same height in both states; the bar never adds to it. On a phone the filters stay and the bar
 * stands at the lower edge. In a long list the bar follows below the header of the page (from `md`); the room it leaves
 * scrolls away with the filters, so nothing moves when it sticks.
 *
 * The result of an action never pushes the list down either: a toast when everything was changed, otherwise a report in
 * the place of the bar with the reason of every entry, until the person closes it or selects again. Whoever is in the
 * filters at that moment goes on there: then the report stands at the lower edge, as on a phone.
 *
 * Project the filters as before (`bx-action-bar`). Give the number of selected rows, the actions of the view, one
 * handler and the result. What does not fit goes into the menu "More", dangerous actions first: they stand last.
 */
@Component({
  selector: 'bx-list-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ListReport, MenuButton, TranslocoPipe],
  providers: [AdminListResultPipe],
  templateUrl: './list-toolbar.html',
  styleUrls: ['./list-toolbar.scss', './list-toolbar-bar.scss'],
  host: {
    '[attr.data-bulk]': 'actions().length > 0 ? "" : null',
    '[attr.data-covered]': 'covered() ? "" : null',
    '[attr.data-embedded]': 'embedded() ? "" : null',
    '[attr.data-measured]': 'rail() === null ? null : ""',
    '[style.--bx-list-rail]': 'rail() === null ? null : rail() + "px"',
    '[style.--bx-list-bar-start]': 'start() + "px"',
    '[style.--bx-list-more]': 'moreWidth() + "px"',
    '[style.--bx-list-count]': 'countWidth() === null ? null : countWidth() + "px"',
    role: 'group',
    tabindex: '-1',
    '[attr.aria-label]': 'label()',
  },
})
export class ListToolbar<T extends string = string> {
  /** Number of selected rows; more than the page holds when the list selects everything that matches. */
  public readonly selected = input.required<number>();
  /**
   * The actions this account may run in this view, also while nothing is selected. Without any there is no bulk bar.
   */
  public readonly actions = input.required<readonly ListAction<T>[]>();
  public readonly busy = input(false);
  /** Name of the row for a screen reader; the name of the list when a page has several. */
  public readonly name = input<string>();
  /** Replaces "12 selected", such as "All 300 matching people are selected". */
  public readonly status = input<string>();
  /** The result of the last action. The toolbar shows it; a new selection or closing it ends it. */
  public readonly result = input<AdminListResult | null>(null);
  /** The word for the changed entries of the result: "2 moved to the trash". */
  public readonly changedLabel = input<ChangedLabel>('changed');
  /** An example inside another page (style guide): the bar never leaves its row for the edge of the screen. */
  public readonly embedded = input(false, { transform: booleanAttribute });
  public readonly acted = output<T>();
  public readonly cleared = output<void>();

  protected readonly selecting = computed(() => this.selected() > 0 && this.actions().length > 0);
  protected readonly report = linkedSignal(() => {
    const result = this.result();
    return result && needsReport(result) && !seen.has(result) ? result : null;
  });
  /** The person was in the filters when the report came: it stands at the lower edge and leaves them the filters. */
  private readonly filtering = signal(false);
  protected readonly aside = computed(() => this.filtering() && !this.selecting());
  protected readonly covered = computed(() => this.selecting() || this.report() !== null);
  /** From the upper edge of the row to the end of the list, and where the bar stands in the row (pixels). */
  protected readonly rail = signal<number | null>(null);
  protected readonly start = signal(0);
  /** Width of the button "More", and what the number has beside it: it wraps before it takes that room. */
  protected readonly moreWidth = signal(0);
  protected readonly countWidth = signal<number | null>(null);
  protected readonly ordered = computed(() => {
    const rank = { select: 0, danger: 2 } as const;
    const order = (action: ListAction<T>): number => (action.kind ? rank[action.kind] : 1);
    return [...this.actions()].sort((a, b) => order(a) - order(b));
  });
  protected readonly label = computed(() => {
    this.lang();
    return this.name() ?? this.text.translate<string>('admin.selection.toolbar');
  });
  protected readonly fitting = signal(Number.POSITIVE_INFINITY);
  protected readonly overflow = computed(() => this.ordered().slice(this.fitting()));
  protected readonly count = computed(() => {
    this.lang();
    const count = this.selected();
    const plural = new Intl.PluralRules(this.text.getActiveLang()).select(count);
    return (
      this.status() ?? this.text.translate<string>(`admin.selection.selected.${plural}`, { count })
    );
  });
  /** The report in one line, to see and to hear: the numbers, or the sentence of the list when nothing was refused. */
  protected readonly summary = computed(() => {
    this.lang();
    const report = this.report();
    if (!report) return '';
    const numbers = this.sentence.transform(report.counts, this.changedLabel());
    return refused(report) ? numbers : (report.message ?? numbers);
  });
  protected readonly announcement = computed(() => this.summary() || this.count());

  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.events$);
  private readonly document = inject(DOCUMENT);
  private readonly toasts = inject(ToastService);
  private readonly sentence = inject(AdminListResultPipe);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly bar = viewChild<unknown, ElementRef<HTMLElement>>('bar', { read: ElementRef });
  private readonly row = viewChild<ElementRef<HTMLElement>>('row');
  private readonly more = viewChild<MenuButton, ElementRef<HTMLElement>>('more', {
    read: ElementRef,
  });
  private readonly buttons = viewChildren<Button, ElementRef<HTMLElement>>('action', {
    read: ElementRef,
  });
  /**
   * From `focusSelection`, or from the end of a selection, until the person acts again: neither a dialog that closes
   * nor a reload may lose the focus. The document is listened to only for that time.
   */
  private held: AbortController | undefined;
  /** The person has gone on during an action. The end of its selection does not call them back. */
  private goneOn = false;

  constructor() {
    afterRenderEffect(onCleanup => {
      const bar = this.bar()?.nativeElement;
      const row = this.row()?.nativeElement;
      const list = this.host.parentElement;
      const buttons = this.buttons().map(button => button.nativeElement);
      const view = this.document.defaultView;
      if (!bar || !list || !view) return;

      const measure = (): void => {
        if (row) {
          const more = this.more()?.nativeElement.getBoundingClientRect().width ?? 0;
          this.moreWidth.set(more);
          this.countWidth.set(this.roomForCount(view, bar, more));
          this.fitting.set(this.fit(view, row, buttons));
        }
        const { top, height } = this.host.getBoundingClientRect();
        const own = bar.getBoundingClientRect().height;
        this.rail.set(list.getBoundingClientRect().bottom - top);
        // In the middle of the row. A bar with more lines than the row grows upwards: the entries stay in reach.
        this.start.set((height - own) / (own > height ? 1 : 2));
        this.document.documentElement.style.setProperty(BAR_HEIGHT, `${String(own)}px`);
        // Only the phone bar stands at the lower edge, where the toasts are.
        const fixed = view.getComputedStyle(bar).position === 'fixed';
        this.toasts.setClearance(fixed ? view.innerHeight - bar.getBoundingClientRect().top : 0);
      };
      measure();
      // The row changes with the page, the buttons with the text size and the language, the list with its rows.
      const observer = view.ResizeObserver ? new view.ResizeObserver(measure) : undefined;
      for (const element of [this.host, list, bar, ...(row ? [row] : []), ...buttons])
        observer?.observe(element);
      onCleanup(() => {
        observer?.disconnect();
        this.document.documentElement.style.removeProperty(BAR_HEIGHT);
        this.toasts.setClearance(0);
      });
    });
    let selecting = false;
    effect(() => {
      // The bar leaves with its buttons, and with it the place the focus came from.
      if (selecting && !this.selecting() && !this.goneOn) this.hold();
      if (!selecting && this.selecting()) {
        this.goneOn = false;
        untracked(() => this.dropReport());
      }
      selecting = this.selecting();
    });
    effect(() => {
      const result = this.result();
      if (!result || seen.has(result)) return;
      if (needsReport(result)) {
        const tools = this.document.activeElement?.closest('.tools');
        this.filtering.set(!this.embedded() && tools?.parentElement === this.host);
        return;
      }
      seen.add(result);
      untracked(() => this.toast(result));
    });
    afterRenderEffect(() => {
      // Whoever has not gone on in the meantime lands on the details of what was refused.
      if (this.report() && this.held) this.focusSelection();
    });
    afterEveryRender(() => this.keepFocus());
    inject(DestroyRef).onDestroy(() => this.release());
  }

  /**
   * Puts the focus on the control that selects the page, before the action that had it goes away, or on the details of
   * a report. The page does not scroll to it: on a phone it can be far above the last card.
   */
  public focusSelection(): void {
    this.hold();
    const details = this.host.querySelector<HTMLElement>('[data-report] button');
    (details ?? this.selectAll() ?? this.host).focus({ preventScroll: true });
  }

  /**
   * From now on the focus comes back here when it gets lost, until the person clicks or presses a key. An action calls
   * it when it begins, unless it has called `focusSelection`.
   */
  public hold(): void {
    if (this.held) return;
    this.goneOn = false;
    this.held = new AbortController();
    const until = { capture: true, signal: this.held.signal };
    // Assistive technology can click without a pointer or a key.
    for (const type of ['click', 'keydown', 'pointerdown'])
      this.document.addEventListener(type, () => this.leave(), until);
    // The control that had the focus may leave the page, or be hidden when the table becomes cards, without a render.
    this.document.addEventListener('focusout', () => queueMicrotask(() => this.keepFocus()), until);
  }

  /**
   * When an action has been answered. Whoever has gone on in the meantime keeps the focus, for example in the search or
   * in the menu of a row. The toolbar has watched for that since the action began, so a list needs no `PersonWatch`.
   */
  public returnToSelection(): void {
    if (this.held || this.focusLost()) this.focusSelection();
  }

  protected act(action: ListAction<T>): void {
    if (this.busy() || action.disabled) return;
    // "Select all 300" has done its work and leaves the bar.
    if (action.kind === 'select') this.focusSelection();
    this.acted.emit(action.id);
  }

  protected clear(): void {
    if (this.busy()) return;
    this.focusSelection();
    this.cleared.emit();
  }

  protected closeReport(): void {
    this.dropReport();
    this.hold();
  }

  private dropReport(): void {
    const report = this.report();
    if (report) seen.add(report);
    this.report.set(null);
  }

  private toast(result: AdminListResult): void {
    const changed = result.counts.changed > 0;
    const text = result.message ?? this.sentence.transform(result.counts, this.changedLabel());
    this.toasts.show(text, { kind: changed ? 'success' : 'info', duration: readingTime(text) });
  }

  private fit(view: Window, row: HTMLElement, buttons: readonly HTMLElement[]): number {
    return fittingActions(
      buttons.map(button => button.getBoundingClientRect().width),
      row.getBoundingClientRect().width,
      this.more()?.nativeElement.getBoundingClientRect().width ?? 0,
      Number.parseFloat(view.getComputedStyle(row).columnGap) || 0,
    );
  }

  private roomForCount(view: Window, bar: HTMLElement, more: number): number {
    const px = (value: string): number => Number.parseFloat(value) || 0;
    const style = view.getComputedStyle(bar);
    const clear = bar.querySelector('.clear')?.getBoundingClientRect().width ?? 0;
    const around = px(style.paddingLeft) + px(style.paddingRight) + 2 * px(style.columnGap);
    return Math.max(0, bar.clientWidth - around - clear - more);
  }

  private leave(): void {
    this.goneOn = true;
    this.release();
  }

  private release(): void {
    this.held?.abort();
    this.held = undefined;
  }

  private keepFocus(): void {
    if (this.held && this.focusLost()) this.focusSelection();
  }

  private focusLost(): boolean {
    const active = this.document.activeElement;
    return (
      active === null ||
      active === this.document.body ||
      active === this.host ||
      active.checkVisibility?.() === false
    );
  }

  /**
   * The nearest visible one: the toolbar stands above the tabs of some lists and inside them in others. Where another
   * list begins the search ends.
   */
  private selectAll(): HTMLElement | undefined {
    for (let scope = this.host.parentElement; scope; scope = scope.parentElement) {
      if (scope.querySelectorAll('bx-list-toolbar').length > 1) return undefined;
      const found = [...scope.querySelectorAll<HTMLElement>(SELECT_ALL)];
      const visible = found.find(control => control.checkVisibility?.() ?? true);
      if (visible) return visible;
    }
    return undefined;
  }
}
